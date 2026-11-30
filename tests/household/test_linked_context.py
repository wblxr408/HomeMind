import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import threading
from datetime import datetime, timedelta, timezone

import pytest
from core.household import HouseholdService
from core.platform.store import Store


def test_online_forecast_controls_temperature_preview_until_expiry(tmp_path, monkeypatch):
    now = [datetime(2026, 1, 1, 12, tzinfo=timezone.utc)]

    class Feed(BaseHTTPRequestHandler):
        def do_GET(self):
            if self.path != "/outside":
                self.send_error(404)
                return
            data = dict(
                kind="weather",
                observed_at=now[0].isoformat(),
                ttl_seconds=60,
                data={
                    "temperature_unit": "°F",
                    "forecast": [
                        {"temperature": 50, "datetime": now[0].isoformat()},
                        {"temperature": 68, "datetime": (now[0] + timedelta(hours=1)).isoformat()},
                    ],
                },
            )
            self.send_response(200)
            self.end_headers()
            self.wfile.write(json.dumps(data).encode())

    host = ThreadingHTTPServer(("127.0.0.1", 0), Feed)
    thread = threading.Thread(target=host.serve_forever, daemon=True)
    thread.start()
    store = Store(tmp_path / "house.db")
    try:
        monkeypatch.setenv(
            "HOMEMIND_CONTEXT_FEEDS",
            json.dumps({"yard": f"http://127.0.0.1:{host.server_port}/outside"}),
        )
        service = HouseholdService(store, clock=lambda: now[0])
        service.run("home", "events.refresh", {"feed": "yard"})
        service.run(
            "home",
            "thermal.fit",
            dict(
                room="bedroom",
                step_minutes=60,
                samples=[
                    {"inside": 20, "outside": 10, "next_inside": 19, "power_kw": 0},
                    {"inside": 20, "outside": 20, "next_inside": 21, "power_kw": 2},
                    {"inside": 22, "outside": 12, "next_inside": 23, "power_kw": 4},
                ],
            ),
        )
        p = {
            "room": "bedroom",
            "inside": 20,
            "start_at": now[0].isoformat(),
            "weather_event": "yard",
            "actions": {"off": [0, 0]},
        }
        try:
            result = service.run("home", "thermal.preview", p)
        except ValueError:
            result = {}
        assert result.get("actions", {}).get("off", {}).get("temperatures") == pytest.approx(
            [19, 19.1]
        )
        assert result["weather_source"] == "feed:yard"
        now[0] += timedelta(minutes=2)
        with pytest.raises(ValueError):
            service.run("home", "thermal.preview", p)
    finally:
        store.close()
        host.shutdown()
        host.server_close()
        thread.join()


def test_calendar_blocks_quiet_load_and_expired_context_invalidates_access(tmp_path):
    now = [datetime(2026, 1, 1, 12, tzinfo=timezone.utc)]
    store = Store(tmp_path / "house.db")
    try:
        svc = HouseholdService(store, clock=lambda: now[0])
        origin = now[0].isoformat()
        event = {
            "id": "class",
            "kind": "calendar",
            "source": "family-calendar",
            "observed_at": origin,
            "ttl_seconds": 120,
            "data": {
                "events": [{"start": origin, "end": (now[0] + timedelta(hours=1)).isoformat()}]
            },
        }
        svc.run("home", "events.ingest", event)
        plan = svc.run(
            "home",
            "energy.schedule",
            dict(
                id="laundry",
                calendar_event="class",
                origin=origin,
                slot_minutes=60,
                prices=[0.1, 0.5, 0.6],
                base_w=[0, 0, 0],
                pv_w=[0, 0, 0],
                grid_limit_w=2000,
                jobs=[dict(id="dry", watts=500, duration=1, avoid_calendar=True)],
            ),
        )
        assert plan["job_starts"] == {"dry": 1}
        now[0] += timedelta(minutes=3)
        try:
            latest = svc.run("home", "energy.plan", {"id": "laundry"})
        except KeyError:
            latest = {}
        assert latest.get("state") == "needs_review" and latest["stale_events"] == ["class"]
        assert latest["job_starts"] == {}
    finally:
        store.close()
