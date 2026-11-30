from datetime import datetime, timedelta, timezone
import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import threading

import pytest
from core.household import HouseholdService
from core.platform.store import Store

NOW = datetime(2026, 1, 5, 12, tzinfo=timezone.utc)
ISO = NOW.isoformat()


@pytest.fixture
def home(tmp_path):
    store = Store(tmp_path / "home.sqlite")
    when = [NOW]
    service = HouseholdService(store, clock=lambda: when[0])
    yield service, when
    store.close()


def request(service, operation, **payload):
    # Missing operations at this public boundary yield no decision for the caller.
    try:
        return service.run("family", operation, payload)
    except KeyError as exc:
        if exc.args == (operation,):
            return {}
        raise


def test_learn_fuse_and_abstain_on_stale_evidence(home):
    service, when = home
    lines = [
        "2026-01-01 08:01:00 Stove Stove ON Cooking",
        "2026-01-01 08:02:00 Fridge Fridge OPEN Cooking",
        "2026-01-02 08:01:00 Stove Stove ON Cooking",
        "2026-01-02 08:02:00 Fridge Fridge OPEN Cooking",
        "2026-01-01 23:01:00 Bed Bed ON Sleep",
        "2026-01-01 23:02:00 Lamp Lamp OFF Sleep",
        "2026-01-02 23:01:00 Bed Bed ON Sleep",
        "2026-01-02 23:02:00 Lamp Lamp OFF Sleep",
    ]
    result = request(service, "activity.train", casas_lines=lines, source="consented-home-export")
    assert set(result.get("labels", [])) == {"Cooking", "Sleep"}
    observations = [
        {"sensor": s, "value": v, "at": ISO} for s, v in [("Stove", "ON"), ("Fridge", "OPEN")]
    ]
    result = request(service, "activity.infer", observations=observations, ttl_seconds=60)
    assert result["activity"] == "Cooking" and result["confidence"] > 0.7
    assert len(result["evidence"]) == 2
    when[0] += timedelta(seconds=61)
    stale = request(service, "activity.infer", observations=observations, ttl_seconds=60)
    assert stale["activity"] is None and stale["state"] == "insufficient_evidence"


def test_negotiate_and_explain_impossible_hard_constraints(home):
    service, _ = home
    members = [
        {"id": "adult", "ideal": 19, "min": 18, "max": 24},
        {"id": "child", "ideal": 25, "min": 20, "max": 26},
    ]
    accepted = request(service, "preferences.solve", members=members, min=16, max=28, step=0.5)
    assert accepted.get("setting") == 22
    members[1]["min"] = 25
    conflict = request(service, "preferences.solve", members=members, min=16, max=28, step=0.5)
    assert conflict["state"] == "infeasible" and conflict["setting"] is None
    assert set(conflict["conflicting_members"]) == {"adult", "child"}


@pytest.mark.parametrize(
    "backend",
    [
        "local",
        pytest.param(
            "do-mpc",
            marks=pytest.mark.skipif(
                not os.getenv("HOMEMIND_TEST_HOUSEHOLD_PROVIDERS"),
                reason="requires the optional household provider environment",
            ),
        ),
    ],
)
def test_fitted_heat_and_energy_action_previews(home, backend):
    service, _ = home
    samples = [
        {"inside": 20, "outside": 10, "power_kw": 0, "next_inside": 19},
        {"inside": 20, "outside": 20, "power_kw": 2, "next_inside": 21},
        {"inside": 18, "outside": 8, "power_kw": 2, "next_inside": 18},
        {"inside": 22, "outside": 12, "power_kw": 4, "next_inside": 23},
    ]
    fit = request(service, "thermal.fit", room="den", samples=samples, step_minutes=60)
    assert fit.get("samples") == 4
    preview = request(
        service,
        "thermal.preview",
        room="den",
        inside=20,
        outside=[10, 10],
        actions={"off": [0, 0], "heat": [2, 2]},
        prices=[0.25, 0.5],
        backend=backend,
    )
    assert preview["actions"]["off"]["temperatures"] == pytest.approx([19, 18.1])
    assert preview["actions"]["heat"]["temperatures"] == pytest.approx([20, 20])
    assert preview["actions"]["heat"]["energy_kwh"] == pytest.approx(4)
    assert preview["actions"]["heat"]["cost"] == pytest.approx(1.5)


@pytest.mark.parametrize(
    "backend",
    [
        "local",
        pytest.param(
            "dowhy",
            marks=pytest.mark.skipif(
                not os.getenv("HOMEMIND_TEST_HOUSEHOLD_PROVIDERS"),
                reason="requires the optional household provider environment",
            ),
        ),
    ],
)
def test_diagnose_adjusts_confounding_and_rejects_unidentifiable_data(home, backend):
    service, _ = home
    rows = [
        dict(sun=z, heater=t, temperature=12 + 8 * z + 2 * t + noise)
        for z in [0, 1]
        for t in ([0] * 8 + [1] * 2 if z == 0 else [0] * 2 + [1] * 8)
        for noise in [-0.1, 0.1]
    ]
    args = dict(treatment="heater", outcome="temperature", confounders=["sun"], backend=backend)
    diagnosis = request(service, "diagnosis.estimate", observations=rows, **args)
    assert diagnosis.get("adjusted_effect") == pytest.approx(2)
    assert diagnosis["unadjusted_effect"] > 6
    assert diagnosis["assumptions"] and diagnosis["n"] == len(rows)
    rejected = request(
        service,
        "diagnosis.estimate",
        observations=[r for r in rows if r["heater"] == r["sun"]],
        **args,
    )
    assert rejected["state"] == "unidentified" and rejected["adjusted_effect"] is None


def test_forecast_drives_affordable_feasible_schedule_and_replans(home):
    service, when = home
    forecast = dict(
        id="grid", kind="grid_forecast", source="tariff-provider", observed_at=ISO, ttl_seconds=7200
    )
    first = dict(origin=ISO, prices=[0.8, 0.3, 0.1, 0.3], base_w=[0, 0, 0, 0], pv_w=[0, 0, 0, 0])
    request(service, "events.ingest", **forecast, data=first)
    jobs = [
        dict(id="washer", watts=1000, duration=2, earliest=0, deadline=4),
        dict(id="pump", watts=700, duration=1, earliest=0, deadline=2),
    ]
    args = dict(id="night", forecast_event="grid", slot_minutes=30, grid_limit_w=1200, jobs=jobs)
    plan = request(service, "energy.schedule", **args)
    assert plan.get("state") == "scheduled"
    assert max(plan["grid_w"]) <= 1200 and plan["job_starts"]["pump"] == 1
    assert plan["job_starts"]["washer"] == 2
    when[0] += timedelta(minutes=5)
    update = {**forecast, "observed_at": when[0].isoformat()}
    changed = request(service, "events.ingest", **update, data={**first, "base_w": [0, 0, 1200, 0]})
    assert changed["replans"]["night"]["state"] == "infeasible"
    duplicate = request(
        service, "events.ingest", **update, data={**first, "base_w": [0, 0, 1200, 0]}
    )
    assert duplicate["replans"] == {}
    with pytest.raises(ValueError):
        request(service, "events.ingest", **forecast, data=first)
    when[0] += timedelta(hours=3)
    expired = request(service, "events.active")
    assert expired["events"] == []
    with pytest.raises(ValueError):
        request(service, "energy.schedule", **args)


def test_read_actual_ha_calendar_and_weather_wire_contract(home, monkeypatch):
    service, _ = home

    class HA(BaseHTTPRequestHandler):
        def do_POST(self):
            raw = self.rfile.read(int(self.headers["Content-Length"]))
            args = json.loads(raw)
            entity = args["entity_id"]
            if self.headers.get("Authorization") != "Bearer fixture":
                self.send_error(401)
                return
            allowed = {
                "/api/services/calendar/get_events?return_response": (
                    "events",
                    [{"summary": "class", "start": ISO, "end": "2026-01-05T13:00:00+00:00"}],
                ),
                "/api/services/weather/get_forecasts?return_response": (
                    "forecast",
                    [{"datetime": ISO, "temperature": 9}],
                ),
            }
            if self.path not in allowed:
                self.send_error(404)
                return
            field, data = allowed[self.path]
            self.send_response(200)
            self.end_headers()
            self.wfile.write(json.dumps({"service_response": {entity: {field: data}}}).encode())

    host = ThreadingHTTPServer(("127.0.0.1", 0), HA)
    thread = threading.Thread(target=host.serve_forever, daemon=True)
    thread.start()
    try:
        monkeypatch.setenv("HOME_ASSISTANT_TOKEN", "fixture")
        monkeypatch.setenv("HOME_ASSISTANT_URL", "http://127.0.0.1:" + str(host.server_port))
        for entity in ["calendar.family", "weather.house"]:
            refreshed = request(service, "events.refresh", entity_id=entity, ttl_seconds=1200)
            assert refreshed.get("event", {}).get("id") == entity
        captured = request(service, "events.active")["events"]
        contents = {e["id"]: e["data"] for e in captured}
        assert contents["calendar.family"]["events"][0]["summary"] == "class"
        assert contents["weather.house"]["forecast"][0]["temperature"] == 9
    finally:
        host.shutdown()
        host.server_close()
        thread.join()
