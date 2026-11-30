"""Thermal identification, comparative room previews and member negotiation."""

import math
import numpy as np

from .common import ProviderUnavailable, array, integer, name, number, revision, version


def _milli(value, field):
    x = number(value, field, -1000, 1000)
    fixed = round(x * 1000)
    if abs(x * 1000 - fixed) > 1e-8:
        raise ValueError(f"{field} supports at most three decimal places")
    return fixed


def solve(service, scope, p):
    from ortools.sat.python import cp_model

    lower, upper = _milli(p["min"], "min"), _milli(p["max"], "max")
    step = _milli(p.get("step", 1), "step")
    if step < 1 or upper < lower or upper - lower > step * 10000:
        raise ValueError("empty or excessive setting range")
    members = {}
    for member in array(p.get("members"), "members", 1, 64):
        key = name(member["id"], "member.id")
        low = _milli(member.get("min", lower / 1000), "member.min")
        high = _milli(member.get("max", upper / 1000), "member.max")
        if key in members or low > high:
            raise ValueError("duplicate member or invalid comfort range")
        members[key] = (
            low,
            high,
            _milli(member["ideal"], "ideal"),
            integer(member.get("weight", 1), "weight", 1, 100),
        )
    first = max(lower, max(m[0] for m in members.values()))
    last = min(upper, min(m[1] for m in members.values()))
    common_first = lower + math.ceil((first - lower) / step) * step
    result = dict(backend="ortools-cp-sat", version=version("ortools"))
    if common_first > last:
        conflict = [k for k, (low, high, _, _) in members.items() if low == first or high == last]
        return {**result, "state": "infeasible", "setting": None, "conflicting_members": conflict}
    model = cp_model.CpModel()
    tick = model.new_int_var(0, (upper - lower) // step, "setting_index")
    setting = lower + step * tick
    loss = []
    for key, (low, high, ideal, weight) in members.items():
        model.add(setting >= low)
        model.add(setting <= high)
        delta = model.new_int_var(0, 2000000, f"distance_{key}")
        model.add_abs_equality(delta, setting - ideal)
        loss.append(weight * delta)
    worst = model.new_int_var(0, 200000000, "worst_weighted_distance")
    model.add_max_equality(worst, loss)
    solver = cp_model.CpSolver()
    # Lexicographic minimax, then total discomfort, then lower setting on ties.
    for objective in [worst, sum(loss), tick]:
        model.minimize(objective)
        status = solver.solve(model)
        if status != cp_model.OPTIMAL:
            raise RuntimeError("unable to prove a preference optimum")
        model.add(objective == solver.value(objective))
    value = solver.value(setting)
    return {
        **result,
        "state": "agreed",
        "setting": value / 1000,
        "feasible_range": [common_first / 1000, (lower + ((last - lower) // step) * step) / 1000],
        "deviations": {k: (value - v[2]) / 1000 for k, v in members.items()},
        "members": [
            {"id": key, "min": lo / 1000, "max": hi / 1000, "ideal": ideal / 1000, "weight": wt}
            for key, (lo, hi, ideal, wt) in members.items()
        ],
    }


def fit(service, scope, p):
    key = name(p.get("room"), "room")
    old = service.store.get(scope, "thermal_models", key)
    minutes = integer(p.get("step_minutes", 60), "step_minutes", 1, 1440)
    rows = array(p.get("samples"), "samples", 3, 50000)
    design, target = [], []
    for row in rows:
        inside = number(row["inside"], "inside", -100, 150)
        outside = number(row["outside"], "outside", -100, 150)
        nxt = number(row["next_inside"], "next_inside", -100, 150)
        design.append((outside - inside, number(row["power_kw"], "power_kw", -100, 100)))
        target.append(nxt - inside)
    matrix = np.array(design)
    weights, _, rank, _ = np.linalg.lstsq(matrix, target, rcond=None)
    exchange, gain = map(float, weights)
    if rank < 2:
        raise ValueError("outside temperature and HVAC power need independent variation")
    if not -1e-10 <= exchange <= 1 + 1e-10 or gain < -1e-10:
        raise ValueError("observations do not support a stable passive thermal model")
    model = dict(
        room=key,
        step_minutes=minutes,
        exchange=min(1, max(0, exchange)),
        gain=max(0, gain),
        samples=len(rows),
        source=p.get("source", "supplied room observations"),
        fit_rmse_c=float(np.sqrt(np.mean((matrix @ weights - np.asarray(target)) ** 2))),
    )
    saved = service.store.put(
        scope, "thermal_models", key, model, p.get("expected_revision", revision(old))
    )
    return {**model, "revision": saved["revision"]}


def _simulator(model, indoor):
    try:
        import do_mpc
    except ImportError as exc:
        raise ProviderUnavailable("do-mpc is unavailable") from exc
    plant = do_mpc.model.Model("discrete")
    temp = plant.set_variable("_x", "temp")
    inputs = plant.set_variable("_u", "weather_power", (2, 1))
    plant.set_rhs("temp", temp + model["exchange"] * (inputs[0] - temp) + model["gain"] * inputs[1])
    plant.setup()
    sim = do_mpc.simulator.Simulator(plant)
    sim.settings.t_step = model["step_minutes"] / 60
    sim.setup()
    sim.x0 = indoor
    return sim


def preview(service, scope, p):
    room = name(p.get("room"), "room")
    saved = service.store.get(scope, "thermal_models", room)
    if not saved:
        raise KeyError(room)
    model = saved["value"]
    backend = p.get("backend", "local")
    if backend not in {"local", "do-mpc"}:
        raise ValueError("unsupported thermal backend")
    weather_source = None
    if "weather_event" in p:
        from datetime import timedelta
        from .common import moment
        from .energy import fresh_event

        if "outside" in p:
            raise ValueError("supply either outside readings or a linked weather event")
        entry = fresh_event(service, scope, p["weather_event"])["value"]
        if entry["kind"] != "weather":
            raise ValueError("linked event must contain weather forecasts")
        forecast = entry["data"]
        unit = forecast.get("temperature_unit")
        if unit not in ("°C", "°F", "C", "F"):
            raise ValueError("forecast temperature_unit must identify Celsius or Fahrenheit")
        weather_source = entry["source"]
        start = moment(p["start_at"])
        if start < service.clock():
            raise ValueError("forecast start is in the past")
        temps = {
            moment(f["datetime"]): number(f["temperature"], "temperature", -150, 350)
            for f in forecast["forecast"]
            if "temperature" in f
        }
        actions = p.get("actions")
        if not isinstance(actions, dict) or not actions:
            raise ValueError("supply named thermal actions")
        count = len(array(next(iter(actions.values())), "action powers"))
        requested = [start + timedelta(minutes=k * model["step_minutes"]) for k in range(count)]
        if any(t not in temps for t in requested):
            raise ValueError("weather forecast does not cover the requested thermal time steps")
        outside = [(temps[t] - 32) * 5 / 9 if unit in ("F", "°F") else temps[t] for t in requested]
    else:
        outside = [number(x, "outside", -100, 150) for x in array(p["outside"], "outside")]
    prices = [
        number(x, "price", -1000, 1000)
        for x in array(p.get("prices", [0] * len(outside)), "prices", len(outside), len(outside))
    ]
    indoor = number(p["inside"], "inside", -100, 150)
    actions = p.get("actions")
    if not isinstance(actions, dict) or not 1 <= len(actions) <= 32:
        raise ValueError("supply 1 to 32 named actions")
    trajectories = {}
    for action, powers in actions.items():
        name(action, "action")
        powers = [
            number(x, "power_kw", -100, 100)
            for x in array(powers, "powers", len(outside), len(outside))
        ]
        hours = model["step_minutes"] / 60
        sim = _simulator(model, indoor) if backend == "do-mpc" else None
        temp, values = indoor, []
        for ambient, power in zip(outside, powers):
            if sim is not None:
                temp = float(sim.make_step(np.array([[ambient], [power]])).item())
            else:
                temp += model["exchange"] * (ambient - temp) + model["gain"] * power
            values.append(temp)
        trajectories[action] = dict(
            temperatures=values,
            energy_kwh=sum(abs(x) * hours for x in powers),
            cost=sum(abs(x) * hours * r for x, r in zip(powers, prices)),
        )
    return dict(
        room=room,
        model_revision=saved["revision"],
        backend=backend,
        version=version("do-mpc") if backend == "do-mpc" else "1",
        weather_source=weather_source,
        fit_rmse_c=model["fit_rmse_c"],
        actions=trajectories,
        step_minutes=model["step_minutes"],
    )
