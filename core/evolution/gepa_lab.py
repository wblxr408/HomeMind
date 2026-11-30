"""GEPA optimizes one instruction; the application retains a separate release test."""
from copy import deepcopy
from importlib.metadata import version
import json

from .common import ProviderUnavailable, context_data, encode, name
from .search import partitions


def _instruction(text):
    if not text.startswith("{"):
        return {"default": name(text, "default reminder"), "rules": []}
    program = json.loads(text)
    if not isinstance(program, dict) or not isinstance(program.get("rules"), list) or len(program["rules"]) > 32:
        raise ValueError("The local reminder instruction permits at most 32 rules")
    name(program.get("default"), "default reminder")
    for r in program["rules"]:
        if not isinstance(r, dict) or len(context_data(r.get("when"))) != 1:
            raise ValueError("Each instruction rule requires one context condition")
        name(r.get("action"), "reminder")
    return program


def _apply(program, context):
    for rule in program["rules"]:
        if rule["when"].items() <= context.items():
            return rule["action"]
    return program["default"]


def _reflect(candidate, dataset, components):
    rows = dataset["instruction"]
    program = _instruction(candidate["instruction"])
    choices = []
    for row in rows:
        if row["result"] == row["expected"]:
            continue
        for field, value in row["context"].items():
            rule = {"when": {field: value}, "action": row["expected"]}
            rules = [rule] + [r for r in program["rules"] if r["when"] != rule["when"]]
            proposal = {"default": program["default"], "rules": rules[:32]}
            accuracy = sum(_apply(proposal, r["context"]) == r["expected"] for r in rows)
            choices.append((accuracy, proposal))
    return {"instruction": encode(max(choices, key=lambda pair: pair[0])[1])} if choices else candidate


class PromptLab:
    def __init__(self, registry, answer, provider, propose=None, reflection_lm=None):
        self.registry = registry
        self.answer = answer
        self.provider = name(provider, "model/runtime version")
        self.propose = propose
        self.reflection_lm = reflection_lm

    @classmethod
    def local(cls, registry):
        return cls(registry, lambda text, ctx: _apply(_instruction(text), ctx),
                   "local:reminder-instruction-v1", propose=_reflect)

    def optimize(self, scope, seed, train, validation, holdout, budget=48):
        if not isinstance(seed, str) or not 1 <= len(seed) <= 8192:
            raise ValueError("Invalid initial instruction")
        train, validation, holdout = partitions(train, validation, holdout)
        if type(budget) is not int or not len(validation) + 2 <= budget <= 1024:
            raise ValueError("GEPA budget must cover validation and reflection")
        if self.propose is None and self.reflection_lm is None:
            raise ProviderUnavailable("Configure a GEPA reflection model or proposal function")
        try:
            import gepa
        except ImportError as exc:
            raise ProviderUnavailable("Install the GEPA optimizer") from exc
        active = self.registry.active(scope, "reminder-prompt") or {}
        parent = active.get("candidate_id")
        if parent:
            incumbent = self.registry.candidate(scope, parent)
            if incumbent["runtime"] != self.provider:
                raise ValueError("Evaluation requires the incumbent model/runtime")
            seed = incumbent["artifact"]

        answer = self.answer
        class Adapter(gepa.GEPAAdapter):
            def evaluate(self, batch, candidate, capture_traces=False):
                instruction = candidate["instruction"]
                if not isinstance(instruction, str) or not 1 <= len(instruction) <= 8192:
                    raise ValueError("GEPA proposed an invalid instruction")
                outputs = [answer(instruction, deepcopy(r["context"])) for r in batch]
                scores = [float(a == r["expected"]) for a, r in zip(outputs, batch)]
                traces = [{"context": deepcopy(r["context"]), "result": a, "expected": r["expected"]}
                          for a, r in zip(outputs, batch)] if capture_traces else None
                return gepa.EvaluationBatch(outputs=outputs, scores=scores, trajectories=traces)

            def make_reflective_dataset(self, candidate, eval_batch, components_to_update):
                return {c: eval_batch.trajectories for c in components_to_update}

        # Reserve room for a complete final iteration. GEPA checks stopping between iterations.
        mini = min(2, len(train), max(1, (budget - len(validation)) // 2))
        max_iter = len(validation) + 2 * mini
        calls = max(len(validation), budget - max_iter + 1)
        result = gepa.optimize(seed_candidate={"instruction": seed}, trainset=train, valset=validation,
                               adapter=Adapter(), reflection_lm=self.reflection_lm,
                               custom_candidate_proposer=self.propose, reflection_minibatch_size=mini,
                               max_metric_calls=calls, stop_callbacks=gepa.TimeoutStopCondition(120),
                               skip_perfect_score=False, display_progress_bar=False, seed=11)
        instruction = result.best_candidate["instruction"]
        return self.registry.record(scope, "reminder-prompt", instruction, parent, holdout,
                                    lambda ctx: answer(seed, ctx), lambda ctx: answer(instruction, ctx),
                                    provider="gepa:" + version("gepa"), runtime=self.provider,
                                    search_evaluations=result.total_metric_calls, metric_budget=budget,
                                    search_candidates=len(result.candidates))

    def decide(self, scope, context, actions):
        return self.decide_report(self.registry.active_candidate(scope, "reminder-prompt"), context, actions)

    def decide_report(self, report, context, actions):
        if report["runtime"] != self.provider:
            raise ValueError("Runtime differs from the evaluated version")
        answer = self.answer(report["artifact"], context_data(context))
        if answer not in actions:
            raise ValueError("Prompt selected an unavailable action")
        return answer

