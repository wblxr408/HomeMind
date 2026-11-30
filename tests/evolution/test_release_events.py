import pytest

from core.evolution import Evolution
from core.evolution.code_lab import CodeLab, DockerRunner, ExpressionRunner
from core.evolution.gepa_lab import PromptLab
from core.platform.runtime import Runtime
from core.platform.store import ConflictError, Store


def labeled(group):
    return [{"id": group+room, "group":group,"context":{"room":room,"session":group},"expected":action}
            for room,action in [("bed","quiet"),("desk","chime")]]


@pytest.mark.parametrize("engine", ["code", "prompt"])
def test_feedback_credits_exact_action_served_by_explicit_engine(tmp_path, engine):
    runtime = Runtime(Store(tmp_path / "home.db"))
    principal = runtime.local_principal()
    ev = runtime.evolution
    scope = principal.scope
    if engine == "code":
        report = CodeLab(ev.registry).evaluate(
            scope, '"quiet" if ctx["room"] == "bed" else "chime"', '"quiet"', labeled("valid"), labeled("heldout"))
    else:
        report = PromptLab.local(ev.registry).optimize(
            scope, "quiet", labeled("train"), labeled("valid"), labeled("heldout"), budget=20)
    ev.publish(scope, "reminder-" + engine, report["id"], 0)

    class ExploreFirst:
        def random(self):
            return 0

        def choice(self, actions):
            return actions[0]

    ev.reminders.rng = ExploreFirst()
    request = {"engine": engine, "context": {"room": "desk"}, "actions": ["quiet", "chime"]}
    decision = runtime.reminder(principal, request)
    assert decision["action"] == "chime"
    assert decision["probability"] == 1
    assert decision["selection_method"] == engine
    ev.feedback(scope, principal.member, decision["id"], "accepted")
    observed, = ev.training_rows(scope, principal.member)
    assert (observed["action"], observed["policy_version"], observed["reward"]) == ("chime", report["id"], 1)
    bandit = runtime.reminder(principal, {**request, "engine": "bandit"})
    assert bandit["action"] == "quiet" and bandit["probability"] == 0.05


def test_time_line_tracks_committed_edit_undo_acceptance_and_reversal_once(tmp_path):
    ev = Evolution(Store(tmp_path / "home.db"))
    args = ("h","m","light")
    v = ev.remember(*args,25,"voice")
    ev.undo(*args,v["revision"])
    with pytest.raises(ConflictError):
        ev.remember(*args,100,"stale editor",expected_revision=v["revision"])
    d = ev.recommend("h","m",{"room":"desk"},["chime"])
    ev.feedback("h","m",d["id"],"accepted")
    ev.feedback("h","m",d["id"],"accepted")
    ev.feedback("h","m",d["id"],"undone")
    events = ev.store.events("h")
    assert [e["kind"] for e in events] == ["memory.corrected","memory.undone","reminder.feedback","reminder.feedback"]
    assert events[1]["payload"]["undone"] == v["id"]
    assert [r["payload"]["outcome"] for r in events[2:]] == ["accepted","undone"]
    assert ev.store.events("other") == []


def test_prediction_keeps_immutable_release_identity_if_rollback_occurs_during_inference(tmp_path,monkeypatch):
    ev = Evolution(Store(tmp_path / "home.db"))
    lab = CodeLab(ev.registry)
    report = lab.evaluate("h", '"quiet" if ctx["room"] == "bed" else "chime"', '"quiet"', labeled("v"),labeled("t"))
    release = ev.publish("h","reminder-code",report["id"],0)
    original = ExpressionRunner.run
    def roll_back_and_run(runner,source,contexts):
        ev.rollback("h","reminder-code",release["revision"])
        return original(runner,source,contexts)
    monkeypatch.setattr(ExpressionRunner,"run",roll_back_and_run)
    decision = ev.choose_candidate("h","reminder-code",{"room":"desk"},["quiet","chime"])
    assert decision == {"kind":"reminder-code","action":"chime","candidate_id":report["id"]}
    assert ev.active("h","reminder-code")["candidate_id"] is None


def test_docker_bound_candidate_uses_registered_runner_and_rejects_changed_image(tmp_path, monkeypatch):
    ev = Evolution(Store(tmp_path / "home.db"))
    # A controlled Docker transport evaluates actual domain expressions to exercise routing without a daemon.
    monkeypatch.setattr(DockerRunner, "run", lambda self,s,c: ExpressionRunner().run(s,c))
    monkeypatch.setenv("HOMEMIND_SANDBOX_IMAGE","home/reminder:test")
    lab = CodeLab(ev.registry, DockerRunner("home/reminder:test"))
    report = lab.evaluate("h", '"quiet" if ctx["room"] == "bed" else "chime"', '"quiet"', labeled("v"),labeled("t"))
    ev.publish("h","reminder-code",report["id"],0)
    try:
        choice = ev.choose_candidate("h","reminder-code",{"room":"desk"},["chime"])
    except ValueError:
        choice = {}
    assert choice.get("action") == "chime"
    monkeypatch.setenv("HOMEMIND_SANDBOX_IMAGE","home/reminder:other")
    with pytest.raises(ValueError):
        ev.choose_candidate("h","reminder-code",{"room":"desk"},["chime"])

