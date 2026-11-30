"""Typed local and explicitly enabled cloud decision routing."""

from concurrent.futures import ThreadPoolExecutor, TimeoutError
import math
import os
from pathlib import Path
import threading
import time

from core.privacy.redactor import PrivacyRedactor
from .contracts import (
    ProviderUnavailable,
    checkpoint_info,
    names,
    number,
    parse_question,
    post_json,
    tokens,
)
from .fitting import DecisionArtifacts, calibrate, dataset, distribution


def system_one(question):
    kind = question["kind"]
    primitive = {
        "type": "noul" if kind == "bool" else kind,
        "instructions": question["instructions"],
    }
    labels = question["options"]
    descriptions = question["descriptions"]
    if kind == "choice":
        primitive["criteria"] = {
            label: descriptions.get(label, label) for label in labels
        }
    elif kind == "score":
        primitive["criteria"] = [descriptions.get(label, label) for label in labels]
    state = (
        {"text": question["text"], "context": question["state"]}
        if question["state"]
        else question["text"]
    )
    return state, {"decision": primitive}


def cloud_input(question):
    redact = PrivacyRedactor().redact_text
    if any(redact(option) != option for option in question["options"]):
        raise ProviderUnavailable("cloud labels contain private identifiers")
    public_scalars = {
        "temperature",
        "humidity",
        "hour",
        "occupancy",
        "members_home",
        "budget_minutes",
        "battery",
        "candidate_count",
        "quiet_hours",
        "online",
    }
    state = {
        k: v
        for k, v in question["state"].items()
        if k in public_scalars and type(v) in (bool, int, float)
    }
    return {
        **question,
        "state": state,
        "text": redact(question["text"]),
        "purpose": redact(question["purpose"]),
        "instructions": redact(question["instructions"]),
        "descriptions": {k: redact(v) for k, v in question["descriptions"].items()},
    }


def decode_system_one(response, question, fallback_model):
    try:
        answer = response["answers"]["decision"]
        labels = question["options"]
        kind = question["kind"]
        if answer["type"] != ("noul" if kind == "bool" else kind):
            raise ValueError("unexpected primitive")
        if kind == "bool":
            yes = number(answer["noul"], 0, 1, "yes probability")
            probabilities = {"yes": yes, "no": 1 - yes}
        elif kind == "score":
            probabilities = {
                label: answer["probabilities"][str(i)] for i, label in enumerate(labels)
            }
        else:
            probabilities = answer["probabilities"]
        result = {
            "model": response.get("model") or fallback_model,
            "probabilities": probabilities,
            "evidence": [
                {"type": "provider_distribution", "usage": response.get("usage", {})}
            ],
        }
        if "confidence" in answer:
            result["confidence"] = number(answer["confidence"], 0, 1, "confidence")
        if kind == "score":
            result["score"] = number(
                answer["score"], 0, len(labels) - 1, "ordinal score"
            )
        if answer.get("abstain"):
            result["confidence"] = 0
        return result
    except (ValueError, KeyError, IndexError, TypeError) as exc:
        raise ProviderUnavailable("malformed typed decision response") from exc


class JevProvider:
    name = "typesafe-jev"

    def __init__(self, api_key, model="jev-latest", *, cost_usd, latency_ms=200):
        self.key, self.model = api_key, model
        self.cost_usd = number(cost_usd, 0.00000001, 100, "per-request cost ceiling")
        self.latency_ms = number(latency_ms, 1, 60000, "cloud latency estimate")

    def predict(self, question, timeout):
        state, questions = system_one(question)
        response = post_json(
            "https://api.typesafe.ai/v1/systemone",
            {"state": state, "model": self.model, "questions": questions},
            {"Authorization": "Bearer " + self.key},
            timeout,
        )
        return decode_system_one(response, question, self.model)


class LayaProvider:
    name = "laya"

    def __init__(
        self,
        checkpoint,
        *,
        device="cpu",
        backend="eager",
        calibration=None,
        revision=None,
    ):
        self.path = Path(checkpoint)
        self.provenance = checkpoint_info("laya", checkpoint, revision)
        self.device, self.backend, self.calibration = device, backend, calibration
        self.agent = None
        self.lock = threading.Lock()

    def predict(self, question, timeout):
        if not self.path.is_dir():
            raise ProviderUnavailable("Laya requires a local checkpoint directory")
        state, questions = system_one(question)
        try:
            with self.lock:
                if self.agent is None:
                    import laya

                    self.agent = laya.load(
                        str(self.path.resolve()),
                        device=self.device,
                        backend=self.backend,
                        calibration=self.calibration,
                    )
                response = self.agent.predict(state, questions)
        except Exception as exc:
            raise ProviderUnavailable(
                f"Laya inference failed ({type(exc).__name__})"
            ) from exc
        result = decode_system_one(response, question, self.path.name)
        result["provenance"] = self.provenance
        result["model"] = f"{self.path.name}@{self.provenance['revision'] or 'local'}"
        return result


def lexical(question):
    words = set(tokens(question["text"]))
    aliases = {"yes": {"yes", "true", "是", "对"}, "no": {"no", "false", "否", "不"}}
    scores = {}
    for label in question["options"]:
        features = set(tokens(question["descriptions"].get(label, label))) | set(
            tokens(label)
        )
        if question["kind"] == "bool":
            features |= aliases[label]
        scores[label] = len(words & features) / max(1, len(set(tokens(label))))
    total = sum(scores.values())
    return {
        "model": "label-token-overlap/v1",
        "probabilities": {
            k: v / total if total else 1 / len(scores) for k, v in scores.items()
        },
        "confidence": max(scores.values()) / total if total else 0,
        "evidence": [
            {
                "type": "lexical_overlap",
                "matched_options": [k for k, v in scores.items() if v],
            }
        ],
    }


def typed_result(question, raw, provider, threshold):
    labels = question["options"]
    try:
        values = raw["probabilities"]
        if set(values) != set(labels):
            raise ValueError("provider changed the label space")
        probs = {k: number(values[k], 0, 1, "probability") for k in labels}
        total = sum(probs.values())
        if abs(total - 1) > 0.015:
            raise ValueError("invalid probability mass")
        probs = {k: v / total for k, v in probs.items()}
        order = sorted(probs, key=probs.get, reverse=True)
        best = order[0]
        confidence = number(raw.get("confidence", probs[best]), 0, 1, "confidence")
        accept = (
            confidence > 0
            and confidence >= threshold
            and probs[best] - probs[order[1]] > 1e-8
        )
        value = best
        if question["kind"] == "bool":
            value = best == "yes"
        elif question["kind"] == "score":
            value = raw.get("score", sum(i * probs[k] for i, k in enumerate(labels)))
        return {
            "value": value if accept else None,
            "abstained": not accept,
            "confidence": confidence,
            "provider": provider,
            "model": raw["model"],
            "alternatives": probs,
            "provenance": raw.get(
                "provenance", {"provider": provider, "model": raw["model"]}
            ),
            "evidence": raw.get("evidence", [{"type": "provider_distribution"}]),
        }
    except (KeyError, TypeError, ValueError) as exc:
        raise ProviderUnavailable("invalid provider probability distribution") from exc


class DecisionRouter(DecisionArtifacts):
    def __init__(self, store, local=None, cloud=None):
        super().__init__(store)
        self.local = local
        self.cloud = cloud
        self.pool = ThreadPoolExecutor(
            max_workers=2, thread_name_prefix="typed-decision"
        )
        self.slots = threading.BoundedSemaphore(2)

    def _call(self, provider, question, deadline):
        remaining = deadline - time.monotonic()
        if remaining <= 0 or not self.slots.acquire(blocking=False):
            raise ProviderUnavailable("provider budget exhausted")
        future = self.pool.submit(provider.predict, question, remaining)
        future.add_done_callback(lambda _: self.slots.release())
        try:
            return future.result(timeout=remaining)
        except TimeoutError as exc:
            raise ProviderUnavailable("decision latency budget exhausted") from exc

    def fit(self, scope, request):
        method = request.get("method", "supervised")
        if method == "supervised":
            return super().fit(scope, request)
        if method not in ("calibrate_local", "distill_local"):
            raise ValueError("unknown fitting method")
        if self.local is None:
            raise ProviderUnavailable(
                "local model fitting requires a configured teacher"
            )
        labels = names(request.get("labels"), "labels", maximum=32)
        schema = {
            k: request[k]
            for k in ("kind", "purpose", "instructions", "descriptions")
            if k in request
        }
        schema.setdefault("kind", "choice")
        schema["options"] = labels
        validation = request.get("validation")
        dataset(validation, labels)
        rows = validation if method == "calibrate_local" else request.get("unlabeled")
        if not isinstance(rows, list) or not 2 <= len(rows) <= 256:
            raise ValueError("teacher accepts 2 to 256 examples")
        cutoff = number(
            request.get("teacher_threshold", 0.7), 0, 1, "teacher threshold"
        )
        deadline = time.monotonic() + number(
            request.get("training_timeout_s", 120), 1, 600, "training timeout"
        )
        scores, training, model_name = [], [], None
        for row in rows:
            if not isinstance(row, dict):
                raise ValueError("invalid teacher example")
            question = parse_question(
                {**schema, "text": row.get("text"), "state": row.get("state", {})}
            )
            raw = self._call(self.local, question, deadline)
            outcome = typed_result(question, raw, self.local.name, cutoff)
            if model_name is not None and model_name != raw["model"]:
                raise ProviderUnavailable("teacher model changed during fitting")
            model_name = raw["model"]
            probs = outcome["alternatives"]
            if method == "calibrate_local":
                scores.append(
                    (
                        [math.log(max(probs[k], 1e-12)) for k in labels],
                        labels.index(row["label"]),
                    )
                )
            elif not outcome["abstained"]:
                training.append({**row, "label": max(probs, key=probs.get)})
        teacher = {"provider": self.local.name, "model": model_name}
        if method == "distill_local":
            teacher.update(examined=len(rows), accepted=len(training), threshold=cutoff)
            return super().fit(scope, {**request, "train": training}, teacher=teacher)
        rubric = {
            k: question[k] for k in ("kind", "options", "instructions", "descriptions")
        }
        return self.save(
            scope,
            {
                "algorithm": "temperature-scaling/v1",
                "teacher": teacher,
                "purpose": question["purpose"],
                "labels": labels,
                "rubric": rubric,
                "calibration": calibrate(scores),
            },
        )

    def decide(self, scope, request):
        question = parse_question(request)
        policy = request.get("policy", {})
        if not isinstance(policy, dict) or policy.get("privacy", "private") not in (
            "public",
            "private",
        ):
            raise ValueError("invalid decision policy")
        for flag in ("allow_cloud", "network"):
            if flag in policy and type(policy[flag]) is not bool:
                raise ValueError(f"invalid {flag}")
        threshold = number(policy.get("threshold", 0.7), 0, 1, "threshold")
        budget = number(policy.get("budget_usd", 0), 0, 100, "budget")
        latency = number(policy.get("latency_ms", 1000), 1, 120000, "latency")
        started = time.monotonic()
        deadline = started + latency / 1000
        active = self.active(scope, question)
        fitted = self.predict(active, question)
        result = typed_result(
            question,
            fitted or lexical(question),
            "fitted-naive-bayes" if fitted else "local-lexical",
            threshold,
        )
        attempts = []
        # A configured semantic model is authoritative over lexical matching. Its
        # abstention must survive; a string overlap cannot overrule that judgment.
        if self.local is not None and fitted is None:
            try:
                raw = self._call(self.local, question, deadline)
                result = typed_result(question, raw, self.local.name, threshold)
                if active and active["algorithm"] == "temperature-scaling/v1":
                    rubric_match = all(
                        question[k] == v for k, v in active["rubric"].items()
                    )
                    if rubric_match and active["teacher"] == {
                        "provider": self.local.name,
                        "model": raw["model"],
                    }:
                        labels = question["options"]
                        logits = [
                            math.log(max(result["alternatives"][k], 1e-12))
                            for k in labels
                        ]
                        probs = distribution(
                            logits, active["calibration"]["temperature"]
                        )
                        raw = {
                            **raw,
                            "probabilities": dict(zip(labels, probs)),
                            "confidence": max(probs) if result["confidence"] > 0 else 0,
                        }
                        raw.pop("score", None)
                        result = typed_result(question, raw, self.local.name, threshold)
                        result["calibration_version"] = active["version"]
            except ProviderUnavailable as exc:
                attempts.append({"provider": self.local.name, "error": str(exc)})
        if result["abstained"] and self.cloud is not None:
            allowed = (
                policy.get("allow_cloud") is True
                and policy.get("network") is True
                and policy.get("privacy") == "public"
                and budget >= self.cloud.cost_usd
                and (deadline - time.monotonic()) * 1000 >= self.cloud.latency_ms
            )
            if allowed:
                try:
                    result = typed_result(
                        question,
                        self._call(self.cloud, cloud_input(question), deadline),
                        self.cloud.name,
                        threshold,
                    )
                except ProviderUnavailable as exc:
                    attempts.append({"provider": self.cloud.name, "error": str(exc)})
            else:
                attempts.append(
                    {"provider": self.cloud.name, "reason": "egress_policy_or_budget"}
                )
        if time.monotonic() > deadline:
            result.update(value=None, abstained=True)
            attempts.append({"reason": "deadline"})
        result.update(
            kind=question["kind"],
            purpose=question["purpose"],
            route="clarify"
            if result["abstained"]
            else (
                "cloud"
                if self.cloud and result["provider"] == self.cloud.name
                else "local"
            ),
            elapsed_ms=round((time.monotonic() - started) * 1000, 2),
            attempts=attempts,
        )
        result["event_id"] = self.store.append_event(scope, "decision.made", result)[
            "id"
        ]
        return result


def default_decision_providers():
    local = None
    if os.getenv("HOMEMIND_LAYA_MODEL"):
        local = LayaProvider(
            os.environ["HOMEMIND_LAYA_MODEL"],
            device=os.getenv("HOMEMIND_LAYA_DEVICE", "cpu"),
            backend=os.getenv("HOMEMIND_LAYA_BACKEND", "eager"),
            calibration=os.getenv("HOMEMIND_LAYA_CALIBRATION"),
            revision=os.getenv("HOMEMIND_LAYA_REVISION"),
        )
    cloud = None
    if os.getenv("TYPESAFE_API_KEY") and os.getenv("HOMEMIND_JEV_COST_CEILING_USD"):
        cloud = JevProvider(
            os.environ["TYPESAFE_API_KEY"],
            os.getenv("HOMEMIND_JEV_MODEL", "jev-latest"),
            cost_usd=float(os.environ["HOMEMIND_JEV_COST_CEILING_USD"]),
        )
    return local, cloud
