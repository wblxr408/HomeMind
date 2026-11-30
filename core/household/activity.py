"""Supervised categorical sensor fusion with time-decayed evidence."""

from collections import Counter, defaultdict
from datetime import datetime
import math
from .common import array, integer, moment, name, number, revision


def _reading(sensor, value):
    sensor = name(sensor, "sensor")
    if not isinstance(value, (str, int, float, bool)) or len(str(value)) > 160:
        raise ValueError("sensor value must be a categorical scalar")
    return sensor, str(value)


def train(service, scope, p):
    key = name(p.get("model", "home"), "model")
    old = service.store.get(scope, "activity_models", key)
    source = name(p.get("source"), "source")
    counts = defaultdict(lambda: defaultdict(Counter))
    label_counts = Counter()

    def observe(label, sensor, value):
        label = name(label, "label")
        sensor, value = _reading(sensor, value)
        counts[label][sensor][value] += 1
        label_counts[label] += 1

    if "casas_lines" in p:
        for line in array(p["casas_lines"], "casas_lines", 2, 50000):
            fields = line.split() if isinstance(line, str) else []
            if len(fields) != 6:
                raise ValueError("CASAS records require date time sensor sensor value label")
            date, time, sensor, _, value, label = fields
            datetime.fromisoformat(f"{date}T{time}")
            observe(label, sensor, value)
    else:
        for row in array(p.get("samples"), "samples", 2, 50000):
            observe(row["label"], row["sensor"], row["value"])
    if len(counts) < 2:
        raise ValueError("training needs at least two activity labels")
    model = dict(
        counts=counts,
        label_counts=label_counts,
        source=source,
        labels=sorted(counts),
        rows=sum(label_counts.values()),
    )
    saved = service.store.put(
        scope, "activity_models", key, model, p.get("expected_revision", revision(old))
    )
    return dict(
        labels=model["labels"],
        rows=model["rows"],
        source=source,
        model=key,
        revision=saved["revision"],
        backend="categorical-bayes",
    )


def infer(service, scope, p):
    key = name(p.get("model", "home"), "model")
    row = service.store.get(scope, "activity_models", key)
    ttl = integer(p.get("ttl_seconds", 300), "ttl_seconds", 1, 86400)
    threshold = number(p.get("threshold", 0.6), "threshold", 0.5, 1)
    now = service.clock()
    observations = array(p.get("observations"), "observations", 0, 4096)
    latest = {}
    for obs in observations:
        sensor, value = _reading(obs["sensor"], obs["value"])
        when = moment(obs["at"])
        age = (now - when).total_seconds()
        if age < 0:
            raise ValueError("sensor observation is in the future")
        if age < ttl and (sensor not in latest or when > latest[sensor][0]):
            latest[sensor] = when, value, age

    result = dict(
        state="insufficient_evidence",
        activity=None,
        confidence=0.0,
        evidence=[],
        probabilities={},
        model=key,
        backend="categorical-bayes",
    )
    if not row:
        return {**result, "state": "untrained"}
    model = row["value"]
    result.update(model_revision=row["revision"], source=model["source"])
    labels = model["labels"]
    # Equal priors prevent a long annotated burst from becoming an activity prior.
    scores = {label: 0.0 for label in labels}
    alphabet = {
        (sensor, value)
        for sensors in model["counts"].values()
        for sensor, vals in sensors.items()
        for value in vals
    }
    for sensor, (when, value, age) in latest.items():
        if (sensor, value) not in alphabet:
            continue
        weight = 1 - age / ttl
        result["evidence"].append(
            dict(sensor=sensor, value=value, at=when.isoformat(), weight=weight)
        )
        for label in labels:
            n = model["counts"][label].get(sensor, {}).get(value, 0)
            scores[label] += weight * math.log(
                (1 + n) / (len(alphabet) + model["label_counts"][label])
            )
    if result["evidence"]:
        peak = max(scores.values())
        masses = {k: math.exp(v - peak) for k, v in scores.items()}
        total = sum(masses.values())
        probs = {k: v / total for k, v in masses.items()}
        label = max(probs, key=probs.get)
        confident = probs[label] >= threshold and list(probs.values()).count(probs[label]) == 1
        result.update(
            probabilities=probs,
            confidence=probs[label],
            activity=label if confident else None,
            state="inferred" if confident else "ambiguous",
        )
    return result
