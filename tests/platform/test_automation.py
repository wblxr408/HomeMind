from datetime import datetime, timezone
from threading import Event

import pytest

from core.platform.access import AccessDenied
from core.platform.automation import Automation, AutomationRunner
from core.platform.runtime import Runtime
from core.platform.store import ConflictError, Store


def moment(day, hour=0):
    return datetime(2026, 6, day, hour, tzinfo=timezone.utc)


def step(entity, power):
    return {"device": entity, "desired": {"status": power}}


@pytest.fixture
def setup(tmp_path):
    store = Store(tmp_path / "home.db")
    rt = Runtime(store)
    p = rt.access.issue("h", "mei", "owner", ["*"])["principal"]
    yield rt, p, Automation(rt)
    store.close()


def test_local_clock_once_recurrence_and_persistent_task_effect(setup):
    rt, p, auto = setup
    for key, entity, frequency in [("week", "light.desk", "recurring"), ("once", "light.bed", "once")]:
        auto.put(
            p,
            {
                "id": key,
                "trigger": {"type": "time", "at": "08:00"},
                "conditions": [{"type": "day_of_week", "days": [0, 1]}],
                "steps": [step(entity, "开")],
                "frequency": frequency,
            },
        )
    assert len(auto.tick(p, {}, moment(1))["fired"]) == 2
    assert rt.backend(p).read("light.bed")["state"]["status"] == "开"
    restarted = Automation(rt)
    assert restarted.tick(p, {}, moment(1))["fired"] == []
    result = restarted.tick(p, {}, moment(2))
    assert [x["rule_id"] for x in result["fired"]] == ["week"]
    assert len(rt.store.list(p.scope, "tasks")) == 3


def test_threshold_rearms_only_on_known_false_and_multistep_conflict_is_persisted(setup):
    rt, p, auto = setup
    threshold = {"type": "temperature", "op": "<", "value": 18}
    auto.put(p, {"id": "low", "trigger": threshold, "priority": 1, "steps": [step("light.bed", "关")]})
    auto.put(
        p,
        {
            "id": "high",
            "trigger": threshold,
            "priority": 80,
            "steps": [step("light.desk", "开"), step("light.bed", "开")],
        },
    )
    assert auto.tick(p, {}, moment(1))["fired"] == []
    first = auto.tick(p, {"temperature": 12}, moment(1))
    assert [x["rule_id"] for x in first["fired"]] == ["high"]
    assert first["suppressed"] == ["low"]
    assert rt.backend(p).read("light.bed")["state"]["status"] == "开"
    assert Automation(rt).tick(p, {}, moment(2))["fired"] == []
    assert auto.tick(p, {"temperature": 14}, moment(2))["fired"] == []
    auto.tick(p, {"temperature": 25}, moment(2))
    assert len(auto.tick(p, {"temperature": 11}, moment(2))["fired"]) == 1


def test_frozen_skill_and_revoked_member_never_gain_another_device(setup):
    rt, p, auto = setup
    svc = rt.skills(p)
    skill = svc.teach(p, {"id": "lights", "steps": [step("light.desk", "开")]})
    doc = auto.put(
        p,
        {
            "id": "holiday",
            "trigger": {"type": "holiday", "month": 6, "day": 1},
            "skill_id": "lights",
            "skill_revision": skill["revision"],
        },
    )
    svc.teach(p, {"id": "lights", "steps": [step("light.bed", "开")], "expected_revision": skill["revision"]})
    assert len(auto.tick(p, {}, moment(1))["fired"]) == 1
    assert rt.backend(p).read("light.desk")["state"]["status"] == "开"
    assert rt.backend(p).read("light.bed")["state"]["status"] == "关"
    with pytest.raises(ConflictError):
        auto.put(p, {"id": "holiday", "enabled": False, "expected_revision": 0})
    other = rt.access.issue("h", "li", "member", ["light.bed"])["principal"]
    assert auto.list(other) == []
    with pytest.raises(AccessDenied):
        auto.put(
            other, {"id": "forbidden", "trigger": {"type": "time", "at": "08:00"}, "steps": [step("light.desk", "开")]}
        )
    rt.access.revoke(p)
    with pytest.raises(AccessDenied):
        auto.tick(p, {}, moment(2))


def test_claim_survives_termination_before_task_completes(setup, monkeypatch):
    rt, p, auto = setup
    auto.put(p, {"id": "wake", "trigger": {"type": "time", "at": "08:00"}, "steps": [step("light.desk", "开")]})

    def interrupted(*args, **kwargs):
        raise SystemExit("process stopped")

    with monkeypatch.context() as patch:
        patch.setattr(rt, "run_task", interrupted)
        with pytest.raises(SystemExit):
            auto.tick(p, {}, moment(1))
    recovered = Automation(rt).tick(p, {}, moment(1, 1))
    assert [x["status"] for x in recovered["fired"]] == ["succeeded"]
    assert len(rt.store.list(p.scope, "tasks")) == 1
    assert len([e for e in rt.store.events(p.scope) if e["kind"] == "device.completed"]) == 1


def test_worker_reads_ha_raw_sensor_and_stops(setup, monkeypatch):
    rt, p, auto = setup
    fired = Event()
    rt_backend = rt.backend(p)
    original_apply = rt_backend.apply

    def apply(entity, desired):
        result = original_apply(entity, desired)
        fired.set()
        return result

    monkeypatch.setattr(rt_backend, "apply", apply)
    rt._backend = rt_backend
    native = rt_backend.devices
    monkeypatch.setattr(
        rt_backend,
        "devices",
        lambda: (
            native()
            + [
                {
                    "id": "sensor.humidity",
                    "available": True,
                    "raw_state": "75.2",
                    "state": {},
                    "attributes": {"device_class": "humidity", "unit_of_measurement": "%"},
                }
            ]
        ),
    )
    auto.put(
        p,
        {
            "id": "humid",
            "trigger": {"type": "humidity", "op": ">", "value": 70, "entity": "sensor.humidity"},
            "steps": [step("light.desk", "开")],
        },
    )
    runner = AutomationRunner(Automation(rt), interval=1)
    runner.start()
    try:
        assert fired.wait(3)
    finally:
        assert runner.stop(timeout=4)


def test_two_members_share_physical_priority_without_sharing_rule_details(setup):
    rt, mei, auto = setup
    li = rt.access.issue("h", "li", "member", ["light.desk", "light.bed"])["principal"]
    trigger = {"type": "time", "at": "08:00"}
    auto.put(mei, {"id": "quiet", "priority": 5, "trigger": trigger, "steps": [step("light.bed", "关")]})
    auto.put(
        li,
        {
            "id": "study",
            "priority": 25,
            "trigger": trigger,
            "steps": [step("light.desk", "开"), step("light.bed", "开")],
        },
    )
    lower = auto.tick(mei, {}, moment(1))
    assert lower == {"fired": [], "suppressed": ["quiet"], "errors": []}
    assert [r["rule_id"] for r in auto.tick(li, {}, moment(1))["fired"]] == ["study"]
    assert len(rt.store.list(mei.scope, "tasks")) == 0


def test_chinese_weekday_time_runs_only_on_specified_day_and_scene_uses_reviewed_skill(setup):
    rt, p, auto = setup
    rt.skills(p).teach(p, {"id": "home", "name": "回家模式", "steps": [step("light.desk", "开")]})
    rule = auto.put(p, {"id": "arrive", "text": "每周二早上8点切换回家模式"})
    assert rule["value"]["snapshot"]["source"]["skill_id"] == "home"
    assert auto.tick(p, {}, moment(1))["fired"] == []
    assert len(auto.tick(p, {}, moment(2))["fired"]) == 1


def test_numeric_guard_in_spoken_schedule_and_old_grant_after_reissue(setup):
    rt, p, auto = setup
    auto.put(p, {"id": "humid", "text": "每周二8点湿度高于70时打开灯", "entity_id": "light.desk"})
    assert auto.tick(p, {"humidity": 20}, moment(2))["fired"] == []
    assert len(auto.tick(p, {"humidity": 80}, moment(2))["fired"]) == 1
    rt.access.revoke(p)
    p = rt.access.issue("h", "mei", "owner", ["*"])["principal"]
    assert auto.tick(p, {"humidity": 80}, moment(9))["fired"] == []
