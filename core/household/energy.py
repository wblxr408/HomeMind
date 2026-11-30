"""Schedule noninterruptible household loads against a finite forecast horizon."""

from datetime import timedelta
import math
from ortools.sat.python import cp_model
from .common import array, integer, moment, name, number, revision, version


def fresh_event(service, scope, key):
    record = service.store.get(scope, "context_events", name(key, "event id"))
    if not record or moment(record["value"]["expires_at"]) <= service.clock():
        raise ValueError("linked event is missing or expired")
    return record


def forecast_arrays(payload):
    prices = [number(v, "price", -1000, 1000) for v in array(payload["prices"], "prices", 1, 192)]
    n = len(prices)
    base = [
        integer(v, "base_w", 0, 10000000)
        for v in array(payload.get("base_w", [0] * n), "base_w", n, n)
    ]
    pv = [
        integer(v, "pv_w", 0, 10000000) for v in array(payload.get("pv_w", [0] * n), "pv_w", n, n)
    ]
    return prices, base, pv


def _busy_slots(calendar, origin, minutes, n):
    busy = set()
    for event in calendar["events"]:
        # HA all-day dates have no UTC offset. Interpret them in the calendar's zone.
        from zoneinfo import ZoneInfo
        from datetime import datetime

        def instant(stamp):
            if len(stamp) == 10:
                return datetime.fromisoformat(stamp).replace(
                    tzinfo=ZoneInfo(calendar.get("timezone", "UTC"))
                )
            return moment(stamp)

        start, end = instant(event["start"]), instant(event["end"])
        for k in range(n):
            t = origin + timedelta(minutes=k * minutes)
            if t < end and start < t + timedelta(minutes=minutes):
                busy.add(k)
    return busy


def schedule(service, scope, p):
    key = name(p.get("id", "home"), "plan.id")
    old = service.store.get(scope, "energy_plans", key)
    minutes = integer(p.get("slot_minutes", 60), "slot_minutes", 1, 1440)
    forecast = p
    revisions, busy = {}, set()
    if p.get("forecast_event") is not None:
        event = fresh_event(service, scope, p["forecast_event"])
        if event["value"]["kind"] != "grid_forecast":
            raise ValueError("linked forecast requires a grid_forecast event")
        forecast = event["value"]["data"]
        revisions[event["id"]] = event["revision"]
    prices, base, pv = forecast_arrays(forecast)
    n = len(prices)
    origin = moment(forecast["origin"])
    if p.get("calendar_event") is not None:
        cal = fresh_event(service, scope, p["calendar_event"])
        if cal["value"]["kind"] != "calendar":
            raise ValueError("linked calendar requires a calendar event")
        busy = _busy_slots(cal["value"]["data"], origin, minutes, n)
        revisions[cal["id"]] = cal["revision"]
    elapsed = max(0, math.ceil((service.clock() - origin).total_seconds() / (minutes * 60)))
    if elapsed >= n:
        raise ValueError("forecast horizon has elapsed")
    limit = p["grid_limit_w"]
    limits = limit if isinstance(limit, list) else [limit] * n
    limits = [integer(x, "grid_limit_w", 0, 10000000) for x in array(limits, "grid_limit_w", n, n)]
    jobs = array(p["jobs"], "jobs", 1, 40)
    previous = old["value"] if old else {}
    # Preserve starts from the previous accepted schedule even after an infeasible update.
    commitments = (
        previous.get("commitments", {}) if previous.get("origin") == origin.isoformat() else {}
    )
    previous_minutes = previous.get("slot_minutes")
    if commitments and previous_minutes != minutes and elapsed:
        raise ValueError("cannot change the slot duration of a running plan")
    model = cp_model.CpModel()
    loads = [[] for _ in range(n)]
    variables = {}
    specs = {}
    for job in jobs:
        jid = name(job["id"], "job.id")
        if jid in variables:
            raise ValueError("job identifiers must be distinct")
        duration = integer(job["duration"], "duration", 1, n)
        watts = integer(job["watts"], "watts", 1, 10000000)
        begin = integer(job.get("earliest", 0), "earliest", 0, n)
        end = integer(job.get("deadline", n), "deadline", begin, n)
        locked = commitments.get(jid)
        specs[jid] = dict(watts=watts, duration=duration)
        if locked and locked["start"] < elapsed:
            if specs[jid] != {k: locked[k] for k in specs[jid]}:
                raise ValueError("cannot change power or duration of an already started job")
            starts = [locked["start"]]
        else:
            starts = [
                k
                for k in range(max(begin, elapsed), end - duration + 1)
                if not job.get("avoid_calendar", False) or busy.isdisjoint(range(k, k + duration))
            ]
        choices = {s: model.new_bool_var(f"{jid}_{s}") for s in starts}
        variables[jid] = choices
        model.add(sum(choices.values()) == 1)
        for s, choice in choices.items():
            for k in range(s, min(s + duration, n)):
                loads[k].append(choice * watts)
    if any(k not in specs and c["start"] < elapsed for k, c in commitments.items()):
        raise ValueError("cannot drop a job that started in the current horizon")
    grid = []
    for k in range(n):
        power = model.new_int_var(0, 410000000, "import_" + str(k))
        model.add_max_equality(power, [0, base[k] - pv[k] + sum(loads[k])])
        if k >= max(0, math.floor((service.clock() - origin).total_seconds() / (minutes * 60))):
            model.add(power <= limits[k])
        grid.append(power)
    # Price precision 1e-4 currency/kWh; watt-minutes are common to each choice.
    cost = sum(round(pr * 10000) * v for pr, v in zip(prices, grid))
    model.minimize(cost)
    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = 4
    solver.parameters.num_search_workers = 1
    status = solver.solve(model)
    result = dict(
        id=key,
        backend="ortools-cp-sat",
        version=version("ortools"),
        origin=origin.isoformat(),
        slot_minutes=minutes,
        event_revisions=revisions,
        committed_before_slot=elapsed,
    )
    if status in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        starts = {
            j: next(s for s, choice in opts.items() if solver.value(choice))
            for j, opts in variables.items()
        }
        watts = [solver.value(v) for v in grid]
        commitments = {jid: {**specs[jid], "start": s} for jid, s in starts.items()}
        result.update(
            state="scheduled",
            optimal=status == cp_model.OPTIMAL,
            job_starts=starts,
            grid_w=watts,
            cost=sum(pr * w * minutes / 60000 for pr, w in zip(prices, watts)),
            imported_kwh=sum(watts) * minutes / 60000,
        )
    else:
        result.update(
            state="infeasible" if status == cp_model.INFEASIBLE else "undetermined",
            job_starts={},
            grid_w=[],
            reason=solver.status_name(status),
        )
    saved = service.store.put(
        scope,
        "energy_plans",
        key,
        {
            **result,
            "commitments": commitments,
            "request": {k: v for k, v in p.items() if k != "expected_revision"},
        },
        p.get("expected_revision", revision(old)),
    )
    return {**result, "revision": saved["revision"]}


def current(service, scope, p):
    key = name(p.get("id", "home"), "plan.id")
    row = service.store.get(scope, "energy_plans", key)
    if not row:
        raise KeyError(key)
    plan = row["value"]
    result = {k: v for k, v in plan.items() if k not in {"request", "commitments"}}
    result["revision"] = row["revision"]
    stale = []
    for event_id, expected in plan["event_revisions"].items():
        event = service.store.get(scope, "context_events", event_id)
        if (
            not event
            or event["revision"] != expected
            or moment(event["value"]["expires_at"]) <= service.clock()
        ):
            stale.append(event_id)
    if stale or (
        plan.get("grid_w")
        and service.clock()
        >= moment(plan["origin"]) + timedelta(minutes=plan["slot_minutes"] * len(plan["grid_w"]))
    ):
        result.update(
            state="needs_review",
            stale_events=stale,
            job_starts={},
            grid_w=[],
            cost=None,
            imported_kwh=None,
        )
    return result
