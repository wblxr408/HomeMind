import random

import pytest

from core.evolution import Evolution
from core.platform.store import ConflictError, Store


@pytest.fixture
def household(tmp_path):
    return Evolution(Store(tmp_path / "home.sqlite"), rng=random.Random(6))


def test_valid_time_history_correction_and_member_boundary(household):
    ev = household
    args = ("home", "mei", "night.light")
    first = ev.remember(*args, 30, "decision:one", valid_from="2026-01-01T00:00:00Z")
    assert first.get("value") == 30
    later = ev.remember(*args, 20, "manual:two", valid_from="2026-03-01T00:00:00Z",
                        valid_until="2026-04-01T00:00:00Z", expected_revision=first["revision"], mode="supersede")
    assert ev.recall(*args, "2026-02-01T00:00:00Z")["value"] == 30
    assert ev.recall(*args, "2026-03-15T00:00:00Z")["source"] == "manual:two"
    assert ev.recall(*args, "2026-04-01T00:00:00Z") is None
    assert ev.recall("home", "lee", "night.light", "2026-02-01T00:00:00Z") is None
    assert ev.recall("other", "mei", "night.light", "2026-02-01T00:00:00Z") is None
    with pytest.raises(ConflictError):
        ev.undo(*args, first["revision"])
    ev.undo(*args, later["revision"])
    assert ev.recall(*args, "2026-05-15T00:00:00Z")["value"] == 30


def test_feedback_idempotency_drift_and_consolidated_playbook(household):
    ev = household
    args = ("home", "mei")
    ctx = {"period": "night"}
    def show(outcome):
        d = ev.recommend(*args, ctx, ["chime"])
        assert d.get("action") == "chime"
        assert d["probability"] == 1
        f = ev.feedback(*args, d["id"], outcome)
        assert f == ev.feedback(*args, d["id"], outcome)
        return f
    show("ignored")
    show("interrupted")
    assert ev.playbook(*args)["bullets"] == []
    for _ in range(10):
        show("accepted")
    prior = ev.recommend(*args, ctx, ["chime", "quiet"])
    assert prior["scores"]["chime"] > prior["scores"]["quiet"]
    with pytest.raises(KeyError):
        ev.feedback("home", "lee", prior["id"], "rejected")
    for _ in range(12):
        show("rejected")
    again = Evolution(Store(ev.store.path)).recommend(*args, ctx, ["chime", "quiet"])
    assert again["scores"]["chime"] < again["scores"]["quiet"]
    assert again["drift_count"] >= 1
    bullets = ev.playbook(*args)["bullets"]
    assert [(b["helpful"], b["harmful"]) for b in bullets] == [(10, 12)]
    assert len(ev.training_rows(*args)) == 22
    assert ev.training_rows("home", "lee") == []


def sample_sets():
    def rows(group):
        return [{"id": group + str(i), "group": group + str(i),
                 "context": {"period": period, "room": room, "sequence": group + str(i)},
                 "expected": expected}
                for i, (period, room, expected) in enumerate([
                    ("day", "bed", "quiet"), ("night", "bed", "quiet"),
                    ("day", "desk", "chime"), ("night", "desk", "chime"),
                    ("day", "kitchen", "voice"), ("night", "kitchen", "voice")])]
    return [rows(s) for s in ("fieldA", "fieldB", "fieldC")]


def test_candidate_search_measured_generations_release_real_feedback_and_rollback(household):
    ev = household
    train, val, holdout = sample_sets()
    report = ev.optimize_reminders("home", train, val, holdout, generations=2, budget=2)
    assert report.get("heldout", {}).get("candidate", 0) > 1 / 3
    assert report["eligible"]
    generations = report["generations"]
    assert len(generations) == 2
    assert generations[1]["parent"] == generations[0]["winner"]
    assert len({trial["evaluations"] for g in generations for trial in g["trials"]}) == 1
    assert ev.active("home", "reminder-policy") is None
    release = ev.publish("home", "reminder-policy", report["id"], 0)
    assert ev.active("other", "reminder-policy") is None
    with pytest.raises(ConflictError):
        ev.publish("home", "reminder-policy", report["id"], 0)
    d = ev.recommend("home", "mei", {"room": "desk", "period": "night"}, ["quiet", "chime"])
    assert d["scores"]["chime"] > d["scores"]["quiet"]
    assert ev.feedback("home", "mei", d["id"], "accepted")["policy_version"] == report["id"]
    ev.rollback("home", "reminder-policy", release["revision"])
    assert ev.active("home", "reminder-policy")["candidate_id"] is None
    with pytest.raises(ValueError):
        ev.optimize_reminders("home", train, val, val)

