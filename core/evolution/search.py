"""Offline labeled reminder experiments. Only final evaluation can read held-out labels."""
from collections import Counter, defaultdict
from copy import deepcopy
from uuid import uuid4

from core.platform.store import ConflictError
from .common import context_data, encode, name, revision, timestamp


def partitions(*sets):
    """Reject shared example IDs, source groups and identical observations between splits."""
    seen = [set(), set(), set()]
    frozen = []
    for rows in sets:
        if not isinstance(rows, (list, tuple)) or not 1 <= len(rows) <= 512:
            raise ValueError("Each independent partition needs 1 to 512 labeled examples")
        keys = [set(), set(), set()]
        items = []
        for row in rows:
            if not isinstance(row, dict):
                raise ValueError("Invalid labeled example")
            example = {"id": name(row.get("id")), "group": name(row.get("group")),
                       "context": context_data(row.get("context")), "expected": name(row.get("expected"))}
            if example["id"] in keys[0]:
                raise ValueError("Example ID repeated within partition")
            values = (example["id"], example["group"], encode(example["context"]))
            for column, value in enumerate(values):
                if value in seen[column]:
                    raise ValueError("Overlapping example, source group or input across evaluation partitions")
                keys[column].add(value)
            items.append(example)
        for old, new in zip(seen, keys):
            old.update(new)
        frozen.append(items)
    return frozen


def majority(labels):
    return sorted(Counter(labels).items(), key=lambda pair: (-pair[1], pair[0]))[0][0]


def fit(rows, fields, support, fallback):
    votes = defaultdict(list)
    for row in rows:
        if all(f in row["context"] for f in fields):
            votes[encode([row["context"][f] for f in fields])].append(row["expected"])
    return {"fields": list(fields), "cases": {v: majority(labels) for v, labels in votes.items()
                                              if len(labels) >= support}, "fallback": fallback}


def predict(policy, context):
    key = encode([context.get(f) for f in policy["fields"]])
    return policy["cases"].get(key, policy["fallback"])


def measure(predictor, rows):
    correct = 0
    groups = defaultdict(list)
    for row in rows:
        hit = predictor(deepcopy(row["context"])) == row["expected"]
        correct += hit
        groups[row["group"]].append(int(hit))
    return {"accuracy": correct / len(rows), "correct": correct, "count": len(rows),
            "by_group": {k: sum(v) / len(v) for k, v in groups.items()}}


def search(rows, validation, generations, budget, incumbent):
    """Evolve feature proposal order and minimum support, holding the downstream search budget fixed."""
    if type(generations) is not int or not 1 <= generations <= 6 or type(budget) is not int or not 1 <= budget <= 8:
        raise ValueError("Search needs 1–6 generations and 1–8 model fits per improver")
    fields = sorted({f for row in rows for f in row["context"]})
    if not fields:
        raise ValueError("Search needs a contextual feature")
    fallback = majority([r["expected"] for r in rows])
    # A policy specifies which partitions to try first and how many observations a rule needs.
    parent = {"order": fields, "support": 1, "pair": False}
    parent_id = "initial-improver"
    trace = []
    best = incumbent
    best_score = measure(lambda ctx: predict(best, ctx), validation)["accuracy"]
    for gen in range(generations):
        order = parent["order"]
        shift = 1 + gen % len(order)
        child = {"order": order[shift:] + order[:shift],
                 "support": 2 if parent["support"] == 1 else 1, "pair": not parent["pair"]}
        trials = []
        for strategy in [parent, child]:
            ideas = [(f,) for f in strategy["order"]]
            if strategy["pair"] and len(order) > 1:
                ideas.extend((f, strategy["order"][0]) for f in strategy["order"][1:])
            runs = []
            for i in range(budget):
                candidate = fit(rows, ideas[i % len(ideas)], strategy["support"] + i // len(ideas), fallback)
                metric = measure(lambda ctx: predict(candidate, ctx), validation)
                runs.append((metric["accuracy"], candidate))
            score, fitted = max(runs, key=lambda r: r[0])
            trial = {"id": uuid4().hex, "strategy": deepcopy(strategy), "evaluations": budget * len(validation),
                     "fits": budget, "validation": score, "model": fitted}
            trials.append(trial)
        winner = max(trials, key=lambda t: t["validation"])
        trace.append({"generation": gen + 1, "parent": parent_id, "winner": winner["id"], "trials": trials})
        parent_id = winner["id"]
        parent = winner["strategy"]
        # Feedback from the measured best inner fit influences the next proposal order.
        selected = winner["model"]["fields"]
        parent = dict(parent, order=selected + [f for f in parent["order"] if f not in selected])
        if winner["validation"] > best_score:
            best_score, best = winner["validation"], winner["model"]
    return best, trace


class Registry:
    def __init__(self, store):
        self.store = store

    def active(self, scope, kind):
        doc = self.store.get(name(scope), "evolution-active", name(kind))
        return None if doc is None else dict(doc["value"], revision=doc["revision"])

    def candidate(self, scope, candidate_id):
        doc = self.store.get(name(scope), "evolution-candidate", name(candidate_id))
        if doc is None:
            raise KeyError("Unknown candidate")
        return doc["value"]

    def active_candidate(self, scope, kind):
        release = self.active(scope, kind) or {}
        if not release.get("candidate_id"):
            raise KeyError("No active candidate")
        report = self.candidate(scope, release["candidate_id"])
        if report["kind"] != kind or not report["eligible"]:
            raise ValueError("Release does not identify an eligible candidate of this kind")
        return report

    def run(self, scope, train, validation, holdout, generations=2, budget=4, *, training_member=None):
        train, validation, holdout = partitions(train, validation, holdout)
        kind = "reminder-policy"
        release = self.active(scope, kind) or {}
        parent_id = release.get("candidate_id")
        incumbent = (self.candidate(scope, parent_id)["artifact"] if parent_id
                     else {"fields": [], "cases": {}, "fallback": majority([r["expected"] for r in train])})
        model, generations = search(train, validation, generations, budget, incumbent)
        # Freeze every generation before unsealing. Held-out scores never feed search or parent selection.
        for g in generations:
            winner = next(t for t in g["trials"] if t["id"] == g["winner"])
            g["sealed_report"] = measure(lambda ctx: predict(winner["model"], ctx), holdout)
            g["sealed_accuracy"] = g["sealed_report"]["accuracy"]
        return self.record(scope, kind, model, parent_id, holdout, lambda ctx: predict(incumbent, ctx),
                           lambda ctx: predict(model, ctx), generations=generations, training_member=training_member,
                           training_exposure_ids=[r["id"] for r in train] if training_member else [],
                           provider="local:categorical-improver-v1")

    def record(self, scope, kind, artifact, parent_id, holdout, old, new, **metadata):
        baseline = measure(old, holdout)
        candidate = measure(new, holdout)
        report = {"id": uuid4().hex, "kind": kind, "parent_id": parent_id, "artifact": artifact,
                  "created_at": timestamp(), "eligible": candidate["accuracy"] > baseline["accuracy"],
                  "heldout": {"candidate": candidate["accuracy"], "baseline": baseline["accuracy"],
                              "candidate_detail": candidate, "baseline_detail": baseline}, **metadata}
        self.store.put(scope, "evolution-candidate", report["id"], report, 0)
        return report

    def publish(self, scope, kind, candidate_id, expected_revision):
        candidate = self.candidate(scope, candidate_id)
        current = self.active(scope, kind) or {}
        if current.get("revision", 0) != revision(expected_revision):
            raise ConflictError("Release revision changed")
        if candidate["parent_id"] != current.get("candidate_id"):
            raise ConflictError("Candidate measured against a different active version")
        if candidate["kind"] != kind or not candidate["eligible"]:
            raise ValueError("Candidate is ineligible for this scope and capability")
        history = current.get("history", []) + [current.get("candidate_id")]
        data = {"candidate_id": candidate_id, "kind": kind, "history": history, "changed_at": timestamp()}
        return dict(data, revision=self.store.put(scope, "evolution-active", kind, data, expected_revision)["revision"])

    def rollback(self, scope, kind, expected_revision):
        current = self.active(scope, kind)
        if current is None or not current["history"]:
            raise KeyError("No release to roll back")
        history = current["history"]
        data = {"candidate_id": history[-1], "kind": kind, "history": history[:-1], "changed_at": timestamp()}
        return dict(data, revision=self.store.put(scope, "evolution-active", kind, data, revision(expected_revision))["revision"])

