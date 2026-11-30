from core.evolution import Evolution
from core.platform.store import Store


def test_new_experience_can_train_release_on_independent_task_groups(tmp_path):
    ev = Evolution(Store(tmp_path / "h.db"))
    for i in range(6):
        room = "desk" if i % 2 else "bed"
        action = "chime" if room == "desk" else "quiet"
        d = ev.recommend("h", "mei", {"room": room, "period": str(i)}, [action])
        ev.feedback("h", "mei", d["id"], "accepted")
    def unseen(group):
        return [{"id": group + room, "group": group,
                 "context": {"room": room, "period": group}, "expected": action}
                for room, action in [("desk", "chime"), ("bed", "quiet")]]
    report = ev.improve_from_feedback("h", "mei", unseen("week2"), unseen("week3"))
    assert report.get("heldout", {}).get("candidate") == 1
    assert len(report["training_exposure_ids"]) == 6
    release = ev.publish("h", "reminder-policy", report["id"], 0)
    next_exposure = ev.recommend("h", "mei", {"room": "bed", "period":"week4"}, ["quiet","chime"])
    assert next_exposure["scores"]["quiet"] > next_exposure["scores"]["chime"]
    assert ev.feedback("h", "mei", next_exposure["id"], "accepted")["policy_version"] == release["candidate_id"]


def test_ace_lessons_generalize_shared_feedback_across_rooms(tmp_path):
    ev = Evolution(Store(tmp_path / "h.db"))
    for room in ("desk", "lounge", "dining"):
        d = ev.recommend("h", "mei", {"room":room,"period":"night"}, ["quiet"])
        ev.feedback("h", "mei", d["id"], "accepted")
    decision = ev.recommend("h", "mei", {"room":"bed","period":"night"}, ["chime","quiet"])
    assert decision["scores"]["quiet"] > decision["scores"]["chime"]
    assert any(l["condition"] == {"period":"night"} and len(l["bullet_ids"]) == 3
               for l in ev.playbook("h", "mei")["lessons"])

