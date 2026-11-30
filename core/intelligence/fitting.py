"""Multinomial naive Bayes with temperature fitted on a disjoint calibration split."""

from collections import Counter
import math
import uuid

from .contracts import names, string, tokens


def distribution(logits, temperature=1):
    peak = max(logits)
    mass = [math.exp((x - peak) / temperature) for x in logits]
    total = sum(mass)
    return [x / total for x in mass]


def logits_for(model, text):
    words = Counter(tokens(text))
    labels = model["labels"]
    scores = [math.log(model["documents"][label]) for label in labels]
    used = []
    for word, count in words.items():
        occurrences = model["terms"].get(word)
        if occurrences is None:
            continue
        used.append(word)
        for i, label in enumerate(labels):
            scores[i] += count * math.log((1 + occurrences.get(label, 0)) / model["denominators"][label])
    return scores, used


def dataset(rows, labels):
    if not isinstance(rows, list) or not 2 <= len(rows) <= 3000:
        raise ValueError("supply 2 to 3000 labeled rows per split")
    seen, sources, result = set(), set(), []
    for row in rows:
        if not isinstance(row, dict) or row.get("label") not in labels:
            raise ValueError("unknown training label")
        text = string(row.get("text"), "training example", 1024)
        canonical = tuple(tokens(text))
        if not canonical or canonical in seen:
            raise ValueError("empty or duplicate training example")
        seen.add(canonical)
        if "source_id" in row:
            sources.add(string(row["source_id"], "source_id", 256))
        result.append((text, row["label"]))
    if {label for _, label in result} != set(labels):
        raise ValueError("each split must cover every label")
    return result, seen, sources


def calibrate(validation_scores):
    def nll(t):
        return -sum(math.log(max(1e-15, distribution(s, t)[i])) for s, i in validation_scores) / len(validation_scores)

    temperatures = [2 ** (i / 8) for i in range(-24, 33)]
    temperature = min(temperatures, key=lambda t: (nll(t), abs(math.log(t))))
    return {
        "temperature": temperature,
        "nll_before": nll(1),
        "nll_after": nll(temperature),
        "calibration_examples": len(validation_scores),
        "accuracy": sum(s.index(max(s)) == i for s, i in validation_scores) / len(validation_scores),
    }


class DecisionArtifacts:
    def __init__(self, store):
        self.store = store

    def fit(self, scope, request, *, teacher=None):
        labels = names(request.get("labels"), "labels", maximum=32)
        train, train_text, train_sources = dataset(request.get("train"), labels)
        validation, val_text, val_sources = dataset(request.get("validation"), labels)
        if train_text & val_text or train_sources & val_sources:
            raise ValueError("training and calibration splits overlap")
        terms, documents, totals = {}, Counter(), Counter()
        for text, label in train:
            documents[label] += 1
            for word in tokens(text):
                terms.setdefault(word, Counter())[label] += 1
                totals[label] += 1
        if len(terms) > 50000:
            raise ValueError("vocabulary exceeds 50000 terms")
        purpose = string(request.get("purpose", "decision"), "purpose", 128)
        model = {
            "algorithm": "multinomial-naive-bayes/v1",
            "labels": labels,
            "terms": terms,
            "documents": documents,
            "purpose": purpose,
            "denominators": {label: totals[label] + len(terms) for label in labels},
        }
        validation_scores = [(logits_for(model, text)[0], labels.index(label)) for text, label in validation]
        model["calibration"] = {
            **calibrate(validation_scores),
            "train_examples": len(train),
        }
        if teacher:
            model["teacher"] = teacher
        return self.save(scope, model)

    def save(self, scope, model):
        version = uuid.uuid4().hex
        model["version"] = version
        summary = {k: model[k] for k in ("version", "purpose", "algorithm", "calibration", "teacher") if k in model}
        self.store.put(
            scope, "decision_artifacts", version, model, expected_revision=0, event=("decision.fit", summary)
        )
        return summary

    def activate(self, scope, version, expected_revision=0):
        artifact = self.store.get(scope, "decision_artifacts", version)
        if artifact is None:
            raise KeyError("unknown decision model version")
        purpose = artifact["value"]["purpose"]
        if type(expected_revision) is not int or expected_revision < 0:
            raise ValueError("activation requires a non-negative expected_revision")
        return self.store.put(
            scope,
            "decision_active",
            purpose,
            {"version": version},
            expected_revision,
            event=("decision.activate", {"version": version, "revision": expected_revision + 1, "purpose": purpose}),
        )

    def active(self, scope, question):
        active = self.store.get(scope, "decision_active", question["purpose"])
        if not active:
            return None
        model = self.store.get(scope, "decision_artifacts", active["value"]["version"])["value"]
        return model if set(question["options"]) == set(model["labels"]) else None

    def predict(self, model, question):
        if not model or model["algorithm"] != "multinomial-naive-bayes/v1":
            return None
        logits, words = logits_for(model, question["text"])
        if not words:
            return None
        probabilities = distribution(logits, model["calibration"]["temperature"])
        return {
            "model": model["version"],
            "probabilities": dict(zip(model["labels"], probabilities)),
            "evidence": [{"feature_count": len(words), "calibration": model["calibration"]}],
        }
