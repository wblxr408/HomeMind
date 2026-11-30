from core.evolution import Evolution
from core.platform.store import Store


def test_member_review_lists_only_current_memories_and_prior_values(tmp_path):
    ev = Evolution(Store(tmp_path / "house.db"))
    ev.remember("h", "mei", "lamp", 10, "night command", valid_from="2025-01-01T12:00:00Z")
    ev.remember("h", "mei", "lamp", 20, "second command", valid_from="2026-01-01T12:00:00Z", expected_revision=1)
    ev.remember("h", "li", "private", 100, "other member")
    ev.remember("h", "mei", "old", True, "trip", valid_from="2025-04-01T12:00:00Z", valid_until="2025-04-08T00:00:00Z")
    rows = ev.memories("h", "mei", at="2026-05-01T00:00:00Z")
    assert [(r["key"], r["value"], [v["value"] for v in r["history"]]) for r in rows] == [("lamp", 20, [10, 20])]


def test_later_generation_earns_improvement_in_sealed_household_tasks(tmp_path):
    ev = Evolution(Store(tmp_path / "house.db"))
    def rows(split):
        return [{"id": split + str(i), "group": split + str(i % 2),
                 "context":{"a": "variable" if i == 1 else "flat", "b":0, "c": i % 2,
                            "visit": split + str(i)},
                 "expected": ["quiet","chime"][i % 2]} for i in range(8)]
    report = ev.optimize_reminders("h", rows("train"), rows("validate"), rows("sealed"), budget=1, generations=2)
    first, second = report["generations"]
    assert first.get("sealed_accuracy", 0) > 0.5
    assert second["sealed_accuracy"] > first["sealed_accuracy"]
    assert second["parent"] == first["winner"]
    assert len(ev.candidates("h", "reminder-policy")) == 1
    assert ev.candidates("other") == []


def test_member_undoes_an_accepted_reminder(tmp_path):
    ev = Evolution(Store(tmp_path / "house.db"))
    d = ev.recommend("h", "mei", {"room":"bed"}, ["chime"])
    ev.feedback("h", "mei", d["id"], "accepted")
    corrected = ev.feedback("h", "mei", d["id"], "undone")
    assert corrected["outcome"] == "undone" and corrected["previous_outcome"] == "accepted"
    assert ev.feedback("h", "mei", d["id"], "undone") == corrected
    assert ev.training_rows("h", "mei")[0]["reward"] == 0


def test_temporary_override_restores_underlying_preference_after_trip(tmp_path):
    ev = Evolution(Store(tmp_path / "house.db"))
    args = ("h", "mei", "light")
    ev.remember(*args, 40, "usual", valid_from="2026-01-01T00:00:00Z")
    ev.remember(*args, 10, "trip", valid_from="2026-02-01T00:00:00Z",
                valid_until="2026-03-01T00:00:00Z", expected_revision=1)
    restored = ev.recall(*args, "2026-03-01T00:00:00Z")
    assert restored and (restored["value"], restored["valid_until"]) == (40, None)

