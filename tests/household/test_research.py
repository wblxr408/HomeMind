import os
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import threading

import pytest
from core.household import HouseholdService
from core.platform.store import Store


def invoke(service, operation, **payload):
    try:
        return service.run("test-house", operation, payload)
    except KeyError as error:
        if error.args == (operation,):
            return {}
        raise


def test_battery_control_changes_metered_citylearn_import(tmp_path):
    schema = os.environ.get("HOMEMIND_TEST_CITYLEARN_SCHEMA")
    if not schema:
        pytest.skip("requires a local one-building battery schema")
    store = Store(tmp_path / "house.db")
    service = HouseholdService(store, citylearn_schemas={"benchmark": schema})
    try:
        idle = invoke(service, "energy.citylearn", dataset="benchmark", actions=[[[0.0]], [[0.0]]])
        charge = invoke(
            service, "energy.citylearn", dataset="benchmark", actions=[[[0.5]], [[0.5]]]
        )
        assert charge.get("import_kwh", 0) > idle.get("import_kwh", 0) + 0.1
        assert len(charge["rewards"]) == 2
    finally:
        store.close()


def test_emhass_comparison_exposes_remote_infeasibility(tmp_path, monkeypatch):
    class EMS(BaseHTTPRequestHandler):
        def do_POST(self):
            data = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            if (
                self.path != "/api/v1/dry-run/naive-mpc-optim"
                or self.headers.get("Authorization") != "Bearer fixture"
            ):
                self.send_error(404)
                return
            infeasible = max(data["maximum_power_from_grid"]) < min(data["load_power_forecast"])
            self.send_response(200)
            self.end_headers()
            self.wfile.write(
                json.dumps(
                    dict(
                        dry_run=True,
                        action="naive-mpc-optim",
                        emhass_version="0.19.0",
                        status="infeasible" if infeasible else "ok",
                        plan=None if infeasible else [{"P_grid": 500}],
                    )
                ).encode()
            )

    host = ThreadingHTTPServer(("127.0.0.1", 0), EMS)
    thread = threading.Thread(target=host.serve_forever, daemon=True)
    thread.start()
    store = Store(tmp_path / "house.db")
    try:
        monkeypatch.setenv("HOMEMIND_EMHASS_URL", "http://127.0.0.1:" + str(host.server_port))
        monkeypatch.setenv("HOMEMIND_EMHASS_TOKEN", "fixture")
        service = HouseholdService(store)
        p = dict(base_w=[500, 600], pv_w=[0, 0], prices=[0.2, 0.3])
        low = invoke(service, "energy.emhass", **p, grid_limit_w=400)
        high = invoke(service, "energy.emhass", **p, grid_limit_w=800)
        assert low.get("state") == "infeasible"
        assert high["state"] == "ok" and high["plan"][0]["P_grid"] == 500
    finally:
        store.close()
        host.shutdown()
        host.server_close()
        thread.join()
