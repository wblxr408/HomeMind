import json

import pytest

from core.evolution import Evolution
from core.evolution.providers import CodeLab, Lightning, PromptLab
from core.platform.store import Store


def examples(group):
    return [{"id": group + room, "group": group, "context": {"room": room, "day": group},
             "expected": "quiet" if room == "bed" else "chime"} for room in ("bed", "desk")]


def test_gepa_optimizer_reflects_without_heldout_answers_and_serves_release(tmp_path):
    ev = Evolution(Store(tmp_path / "h.db"))
    seen = []
    def propose(candidate, traces, components):
        seen.extend(traces["instruction"])
        return {"instruction": "select by room"}
    def answer(instruction, context):
        return "chime" if instruction == "select by room" and context["room"] == "desk" else "quiet"
    lab = PromptLab(ev.registry, answer, "fixture:room-v1", propose=propose)
    report = lab.optimize("h", "constant", examples("a"), examples("b"), examples("secret"), budget=16)
    assert report.get("heldout", {}).get("candidate") == 1
    assert report["heldout"]["baseline"] == 0.5 and seen
    assert all(row["context"]["day"] == "a" for row in seen)
    ev.publish("h", "reminder-prompt", report["id"], 0)
    assert lab.decide("h", {"room": "desk"}, ["quiet", "chime"]) == "chime"


def test_code_trial_cannot_read_labels_or_host_then_serves_candidate_and_rolls_back(tmp_path):
    ev = Evolution(Store(tmp_path / "h.db"))
    lab = CodeLab(ev.registry)
    expr = '"quiet" if ctx["room"] == "bed" else "chime"'
    report = lab.evaluate("h", expr, '"quiet"', examples("a"), examples("b"))
    assert report.get("heldout", {}).get("candidate") == 1
    assert report["heldout"]["baseline"] == 0.5
    active = ev.publish("h", "reminder-code", report["id"], 0)
    assert lab.decide("h", {"room": "desk"}, ["quiet", "chime"]) == "chime"
    with pytest.raises(ValueError):
        lab.decide("h", {"room": "desk"}, ["quiet"])
    with pytest.raises(ValueError):
        lab.evaluate("h", 'open("labels")', expr, examples("c"), examples("d"))
    ev.rollback("h", "reminder-code", active["revision"])
    with pytest.raises(KeyError):
        lab.decide("h", {"room": "desk"}, ["chime"])


def test_lightning_training_examples_only_include_observed_member_feedback(tmp_path):
    ev = Evolution(Store(tmp_path / "h.db"))
    for member, outcome in [("mei","accepted"), ("li","accepted"), ("mei","rejected"), ("mei","ignored")]:
        exposure = ev.recommend("h", member, {"period": "evening"}, ["chime"])
        ev.feedback("h", member, exposure["id"], outcome)
    examples = Lightning.export(ev, "h", "mei")
    assert sorted(r["label"] for r in examples) == ["accepted", "rejected"]
    assert all(json.loads(r["observation"]) == {"context":{"period":"evening"}, "action":"chime"}
               for r in examples)
    with pytest.raises(ValueError):
        Lightning.train({}, examples, examples)


def test_offline_gepa_instruction_learns_a_room_rule_from_experiences(tmp_path):
    ev = Evolution(Store(tmp_path / "h.db"))
    lab = PromptLab.local(ev.registry)
    report = lab.optimize("h", "quiet", examples("a"), examples("b"), examples("secret"), budget=20)
    assert report["heldout"]["candidate"] > report["heldout"]["baseline"]
    ev.publish("h", "reminder-prompt", report["id"], 0)
    assert lab.decide("h", {"room": "desk"}, ["quiet", "chime"]) == "chime"

