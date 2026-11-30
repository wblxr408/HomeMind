"""Durable TAP scheduling over authenticated, bounded HomeMind tasks."""

from copy import deepcopy
from datetime import datetime, timedelta, timezone
from math import isfinite
import logging
import os
import re
from threading import Event, Lock, Thread
from types import SimpleNamespace
from uuid import uuid4
from zoneinfo import ZoneInfo

from core.automation.nl_to_tap import NLToTAPConverter
from core.automation.tap_engine import TAPEngine
from .access import AccessDenied, Principal
from .home_assistant import HomeAssistantClient
from .store import ConflictError
from .tasks import _substitute

LOG = logging.getLogger(__name__)
NUMERIC = {"temperature", "humidity", "occupancy"}
CALENDAR = {"time", "day_of_week", "holiday"}
DOMAIN = {
    "灯光": "light",
    "空调": "climate",
    "窗户": "cover",
    "风扇": "fan",
    "电视": "media_player",
    "音响": "media_player",
}
MEMBERS = "automation-principals"


def finite(value):
    if isinstance(value, bool):
        return None
    try:
        result = float(value)
    except (TypeError, ValueError, OverflowError):
        return None
    return result if isfinite(result) else None


def validate_clause(clause):
    if not isinstance(clause, dict):
        raise ValueError("Automation predicates must be objects")
    kind = clause.get("type")
    if kind in NUMERIC:
        if clause.get("op", ">") not in (">", ">=", "<", "<=", "==") or finite(clause.get("value")) is None:
            raise ValueError("Invalid numeric predicate")
        if clause.get("entity") is not None:
            HomeAssistantClient.entity_id(clause["entity"])
    elif kind == "time":
        if not isinstance(clause.get("at"), str) or not re.fullmatch(r"(?:[01]\d|2[0-3]):[0-5]\d", clause["at"]):
            raise ValueError("Time must be an explicit HH:MM")
    elif kind == "day_of_week":
        days = clause.get("days")
        if not isinstance(days, list) or not days or any(type(d) is not int or d not in range(7) for d in days):
            raise ValueError("Weekdays run from Monday=0 to Sunday=6")
    elif kind == "holiday":
        if type(clause.get("month")) is not int or type(clause.get("day")) is not int:
            raise ValueError("A holiday needs an explicit calendar month and day")
        datetime(2000, clause["month"], clause["day"])
    elif kind == "device_status":
        HomeAssistantClient.entity_id(clause.get("device"))
        if not isinstance(clause.get("equals"), str) or not clause["equals"]:
            raise ValueError("A device condition needs its expected status")
    elif kind == "scene":
        if not isinstance(clause.get("equals"), str) or not clause["equals"].strip():
            raise ValueError("A scene condition needs its expected scene")
    else:
        raise ValueError("Unsupported automation predicate")


def sensor_value(row, kind):
    if not row.get("available"):
        return None
    raw = row.get("raw_state")
    attrs = row.get("attributes", {})
    if kind == "occupancy" and raw in ("home", "on", "not_home", "off"):
        return int(raw in ("home", "on"))
    number = finite(raw)
    if number is None:
        return None
    unit = attrs.get("unit_of_measurement")
    if kind == "temperature":
        if unit in ("°F", "F"):
            return (number - 32) * 5 / 9
        if unit not in ("°C", "C", None):
            return None
    if kind == "occupancy" and (number < 0 or not number.is_integer()):
        return None
    return number


def context_from_devices(rows):
    result = {
        "entities": {r["id"]: r for r in rows},
        "devices": {r["id"]: r["state"].get("status") for r in rows if r.get("available")},
    }
    for kind in ("temperature", "humidity"):
        matches = [
            r for r in rows if r["id"].startswith("sensor.") and r.get("attributes", {}).get("device_class") == kind
        ]
        if len(matches) == 1:
            result[kind] = sensor_value(matches[0], kind)
    people = [r for r in rows if r["id"].startswith("person.")]
    if people and all(r.get("available") and isinstance(r.get("raw_state"), str) for r in people):
        result["occupancy"] = sum(r["raw_state"] == "home" for r in people)
    return result


def evaluate(engine, clause, context, now):
    kind = clause["type"]
    if kind in NUMERIC:
        if clause.get("entity"):
            value = sensor_value(context.get("entities", {}).get(clause["entity"], {}), kind)
        else:
            value = finite(context.get(kind, context.get("members_home") if kind == "occupancy" else None))
        if value is None:
            return None
        ctx = SimpleNamespace(**{("members_home" if kind == "occupancy" else kind): value})
    elif kind == "device_status":
        states = context.get("devices", {})
        if states.get(clause["device"]) is None:
            return None
        return engine._conditions_match([clause], SimpleNamespace(devices=states))
    elif kind == "scene":
        scene = context.get("current_scene")
        if scene is None:
            return None
        ctx = SimpleNamespace(current_scene=scene)
    else:
        ctx = SimpleNamespace(day_of_week=now.weekday())
    return engine._trigger_matches(clause, ctx, now)


def natural_trigger(text):
    converter = NLToTAPConverter()
    if re.search(r"不要|别(?:开|关|切换)|除非|或者|或是", text):
        raise ValueError("Use explicit trigger, conditions and steps for this expression")
    trigger = converter.extract_trigger(text)
    weekday = re.search(r"(?:星期|周)([一二三四五六日天])", text)
    conditions = []
    if weekday:
        day = "一二三四五六日".index(weekday[1].replace("天", "日"))
        trigger = {"type": "day_of_week", "days": [day]}
    if trigger and trigger["type"] in ("day_of_week", "holiday"):
        time_fragment = re.search(r"(早上|上午|中午|下午|晚上|今晚)?\s*\d{1,2}(:\d{2}|点(?:半|\d{1,2}分)?)", text)
        if time_fragment:
            clock = converter.extract_trigger(time_fragment[0])
            if clock:
                conditions.append(trigger)
                trigger = clock
    for numeric in re.finditer(r"(温度|湿度|人数)\s*(高于|低于|大于|小于|超过|达到)\s*(-?\d+(?:\.\d+)?)", text):
        guard = {
            "type": {"温度": "temperature", "湿度": "humidity", "人数": "occupancy"}[numeric[1]],
            "op": {"高于": ">", "低于": "<", "大于": ">", "小于": "<", "超过": ">", "达到": ">="}[numeric[2]],
            "value": float(numeric[3]),
        }
        if trigger:
            conditions.append(guard)
        else:
            trigger = guard
    if not trigger:
        raise ValueError("Provide an explicit automation trigger")
    operation = re.search(r"(打开|关闭|开启|关掉|调到|设为|切换)", text)
    parsed = converter.parse(text[operation.start() :]) if operation else None
    return trigger, conditions, parsed or converter.parse(text)


class Automation:
    def __init__(self, runtime):
        self.runtime, self.store = runtime, runtime.store
        self.zone = ZoneInfo(os.getenv("HOMEMIND_TIMEZONE", "Asia/Shanghai"))
        self.engine = TAPEngine()

    def _book(self, principal):
        return self.store.get(principal.scope, "automation", "rules") or {"revision": 0, "value": {"rules": {}}}

    def list(self, principal):
        principal = self.runtime.access.require(principal)
        return sorted(
            self._book(principal)["value"]["rules"].values(), key=lambda doc: (-doc["value"]["priority"], doc["id"])
        )

    def _action_steps(self, principal, action, entity):
        if not isinstance(action, dict) or action.get("type") != "device_control":
            raise ValueError("Bind a scene to a taught skill or explicit steps")
        alias = action.get("device")
        if not entity:
            matches = [
                d["id"]
                for d in self.runtime.devices(principal)
                if d["id"] == alias or d.get("name") == alias or d.get("type") == DOMAIN.get(alias)
            ]
            if len(matches) != 1:
                raise ValueError("Select a unique entity_id for this automation")
            entity = matches[0]
        operation = action.get("device_action")
        if operation not in ("on", "off", "adjust", "open", "close"):
            raise ValueError("Unsupported device action")
        desired = dict(action.get("params") or {})
        if "volume" in desired:
            desired["volume_level"] = float(desired.pop("volume")) / 100
        if operation != "adjust":
            desired["status"] = "开" if operation in ("on", "open") else "关"
        return [{"device": entity, "desired": desired}]

    def _snapshot(self, principal, data):
        svc = self.runtime.skills(principal)
        action = data.get("action") or {}
        if not data.get("steps") and not data.get("skill_id") and action.get("type") == "scene_switch":
            matches = [
                s
                for s in self.store.list(principal.scope, "skills", limit=10000)
                if s["value"]["name"] == action.get("scene") and not s["id"].startswith("auto.")
            ]
            if len(matches) != 1:
                raise ValueError("Bind this scene to a unique taught skill")
            data = dict(data, skill_id=matches[0]["id"], skill_revision=matches[0]["revision"])
        if data.get("skill_id"):
            skill = self.store.get(principal.scope, "skills", svc._id(data["skill_id"]))
            if not skill:
                raise KeyError("Unknown taught skill")
            if skill["revision"] != data.get("skill_revision"):
                raise ConflictError("The selected skill revision changed")
            config = skill["value"]
            steps = config.get("expanded_steps") or svc._expand(principal, config)
            parameters = {**config.get("parameters", {}), **data.get("parameters", {})}
            source = {"skill_id": skill["id"], "skill_revision": skill["revision"]}
        else:
            steps = data.get("steps")
            if not steps:
                steps = self._action_steps(principal, data.get("action"), data.get("entity_id"))
            steps = svc._expand(principal, {"id": "automation." + uuid4().hex, "steps": steps})
            parameters, source = data.get("parameters", {}), {"source": "explicit_steps"}
        steps = _substitute(steps, parameters)
        for step in steps:
            svc._validate_step(principal, step["device"], step["desired"])
        return {"steps": steps, "source": source, "skill_key": "auto." + uuid4().hex}

    def put(self, principal, payload):
        principal = self.runtime.access.require(principal, write=True)
        if not isinstance(payload, dict):
            raise ValueError("Automation requires an object")
        data = deepcopy(payload)
        ident = self.runtime.skills(principal)._id(data.get("id") or uuid4().hex)
        expected = data.get("expected_revision", 0)
        if type(expected) is not int or expected < 0:
            raise ValueError("Invalid expected revision")
        book = self._book(principal)
        rules = book["value"]["rules"]
        prior = rules.get(ident)
        if (prior["revision"] if prior else 0) != expected:
            raise ConflictError("Automation was edited")
        if not prior and len(rules) >= 128:
            raise ValueError("Member rule limit reached")
        old = prior["value"] if prior else {}
        trigger, conditions = data.get("trigger", old.get("trigger")), data.get("conditions", old.get("conditions", []))
        if "text" in data:
            text = data["text"]
            if not isinstance(text, str) or not 0 < len(text) <= 1000:
                raise ValueError("Invalid natural language automation")
            trigger, extra, parsed = natural_trigger(text)
            conditions = [*conditions, *extra]
            if parsed:
                data.setdefault("action", parsed["action"])
        if not isinstance(conditions, list) or len(conditions) > 8:
            raise ValueError("At most 8 explicit conditions per rule")
        for clause in [trigger, *conditions]:
            validate_clause(clause)
            sensor = clause.get("entity") or (clause.get("device") if clause["type"] == "device_status" else None)
            if sensor:
                self.runtime.access.require(principal, sensor)
        snapshot = (
            self._snapshot(principal, data)
            if not prior or any(k in data for k in ("steps", "skill_id", "action"))
            else old["snapshot"]
        )
        enabled = data.get("enabled", old.get("enabled", True))
        frequency = data.get("frequency", old.get("frequency", "recurring"))
        priority = data.get("priority", old.get("priority", 0))
        if type(enabled) is not bool or frequency not in ("once", "recurring") or type(priority) is not int:
            raise ValueError("Invalid enabled, frequency or priority")
        state = deepcopy(old.get("state", {"latched": False, "last_slot": None, "consumed": False, "pending": None}))
        if state["pending"] and enabled:
            raise ConflictError("Wait for the in-flight occurrence or disable it before editing")
        if prior and (old["trigger"] != trigger or old["conditions"] != conditions):
            state.update(latched=False, last_slot=None, consumed=False)
        rule = {
            "name": str(data.get("name", old.get("name", ident)))[:160],
            "enabled": enabled,
            "frequency": frequency,
            "priority": priority,
            "trigger": trigger,
            "conditions": conditions,
            "snapshot": snapshot,
            "state": state,
            "grant_generation": self._generation(principal),
        }
        doc = {"id": ident, "revision": expected + 1, "value": rule}
        # Register before publishing a rule so a crash cannot strand a live schedule.
        if not self.store.get("scheduler", MEMBERS, principal.scope):
            try:
                self.store.put(
                    "scheduler",
                    MEMBERS,
                    principal.scope,
                    {"household": principal.household, "member": principal.member},
                    0,
                )
            except ConflictError:
                pass
        rules[ident] = doc
        self.store.put(
            principal.scope,
            "automation",
            "rules",
            book["value"],
            book["revision"],
            event=("automation.edited", {"rule_id": ident, "revision": doc["revision"], "enabled": enabled}),
        )
        if not enabled and state["pending"]:
            self._dispatch(principal, ident, state["pending"])
        return doc

    def principals(self):
        for item in self.store.list("scheduler", MEMBERS, limit=10000):
            p = item["value"]
            try:
                yield self.runtime.access.require(Principal(p["household"], p["member"]), write=True)
            except AccessDenied:
                continue

    def _generation(self, principal):
        return self.store.get("auth/" + principal.household, "members", principal.member)["value"]["generation"]

    def _context(self, principal, rules):
        needs_devices = any(
            c["type"] not in CALENDAR
            for d in rules.values()
            if d["value"]["enabled"]
            for c in [d["value"]["trigger"], *d["value"]["conditions"]]
        )
        readings = context_from_devices(self.runtime.devices(principal)) if needs_devices else {}
        if "*" not in principal.devices:
            readings.pop("occupancy", None)  # A partial person roster cannot establish household occupancy.
        return readings

    def _conflicts(self, principal, rules, context, now):
        """Arbitrate physical targets using current grants. Return only the caller's losing IDs."""
        candidates = []
        for actor in self.principals():
            if actor.household != principal.household:
                continue
            own = actor.scope == principal.scope
            entries = rules if own else self._book(actor)["value"]["rules"]
            readings = context if own else self._context(actor, entries)
            generation = self._generation(actor)
            for doc in entries.values():
                rule, ident = doc["value"], doc["id"]
                if not rule["enabled"] or rule.get("grant_generation", generation) != generation:
                    continue
                devices = {s["device"] for s in rule["snapshot"]["steps"]}
                if "*" not in actor.devices and not devices.issubset(actor.devices):
                    continue
                state = rule["state"]
                clauses = [rule["trigger"], *rule["conditions"]]
                if not state["pending"]:
                    calendar = any(c["type"] in CALENDAR for c in clauses)
                    already_seen = state["consumed"] and rule["frequency"] == "once" or state["latched"]
                    same_window = (
                        state.get("last_slot") == now.date().isoformat()
                        if calendar
                        else state.get("fire_minute") == now.isoformat(timespec="minutes")
                    )
                    if already_seen and not same_window:
                        continue
                    if not all(evaluate(self.engine, c, readings, now) is True for c in clauses):
                        continue
                candidates.append((not bool(state["pending"]), -rule["priority"], actor.scope, ident, devices))
        reserved, blocked = set(), set()
        for _, _, scope, ident, devices in sorted(candidates, key=lambda item: item[:4]):
            if devices & reserved:
                if scope == principal.scope:
                    blocked.add(ident)
            else:
                reserved.update(devices)
        return blocked

    def _plan(self, rules, context, now, blocked, generation):
        reserved = set()
        pending, suppressed = [], []
        changed = False
        ordered = sorted(rules.values(), key=lambda d: (-d["value"]["priority"], d["id"]))
        for doc in ordered:
            rule, key = doc["value"], doc["id"]
            s = rule["state"]
            if s["pending"]:
                pending.append((key, s["pending"]))
                reserved.update(step["device"] for step in rule["snapshot"]["steps"])
        for doc in ordered:
            rule, key = doc["value"], doc["id"]
            s = rule["state"]
            if (
                not rule["enabled"]
                or s["pending"]
                or rule.get("grant_generation", generation) != generation
                or (rule["frequency"] == "once" and s["consumed"])
            ):
                continue
            clauses = [rule["trigger"], *rule["conditions"]]
            matches = [evaluate(self.engine, c, context, now) for c in clauses]
            if False in matches:
                if s["latched"]:
                    s["latched"], changed = False, True
                continue
            if None in matches:
                continue
            kinds = {c["type"] for c in clauses}
            slot = now.date().isoformat() if CALENDAR & kinds else None
            if (slot and s["last_slot"] == slot) or (not slot and s["latched"]):
                continue
            changed = True
            s.update(latched=True, last_slot=slot)
            devices = {step["device"] for step in rule["snapshot"]["steps"]}
            if key in blocked or devices & reserved:
                suppressed.append(key)
                continue
            reserved.update(devices)
            s["pending"] = {
                "task_id": "tap." + uuid4().hex,
                "at": now.isoformat(),
                "expires_at": (now + timedelta(hours=24)).isoformat(),
            }
            s["consumed"] = True
            s["fire_minute"] = now.isoformat(timespec="minutes")
            pending.append((key, s["pending"]))
        return changed, pending, suppressed

    def _finish(self, principal, key, occurrence, status):
        for _ in range(8):
            book = self._book(principal)
            rule = book["value"]["rules"][key]["value"]
            if rule["state"]["pending"] != occurrence:
                return
            result = {"rule_id": key, "task_id": occurrence["task_id"], "status": status}
            rule["state"].update(pending=None, last_result=result)
            try:
                self.store.put(
                    principal.scope,
                    "automation",
                    "rules",
                    book["value"],
                    book["revision"],
                    event=("automation.result", result),
                )
                return
            except ConflictError:
                continue
        raise ConflictError("Automation completion is busy")

    def _dispatch(self, principal, key, occurrence, now=None):
        principal = self.runtime.access.require(principal, write=True)
        rule = self._book(principal)["value"]["rules"][key]["value"]
        if rule["state"]["pending"] != occurrence:
            return None
        svc, task_id = self.runtime.skills(principal), occurrence["task_id"]
        task = self.store.get(principal.scope, "tasks", task_id)
        revoked = rule.get("grant_generation") not in (None, self._generation(principal))
        if not rule["enabled"] or revoked or (now and now >= datetime.fromisoformat(occurrence["expires_at"])):
            if task and task["value"]["status"] in ("ready", "paused", "running"):
                svc.transition(principal, task_id, "cancel", task["revision"])
            status = "cancelled" if not rule["enabled"] or revoked else "expired"
        else:
            snapshot = rule["snapshot"]
            if not task:
                skill_key = snapshot["skill_key"]
                skill = self.store.get(principal.scope, "skills", skill_key)
                if skill is None:
                    try:
                        skill = svc.teach(
                            principal,
                            {
                                "id": skill_key,
                                "name": rule["name"],
                                "steps": snapshot["steps"],
                                "source": {"automation": key},
                            },
                        )
                    except ConflictError:
                        skill = self.store.get(principal.scope, "skills", skill_key)
                if not skill or skill["revision"] != 1 or skill["value"]["expanded_steps"] != snapshot["steps"]:
                    raise ConflictError("Stored automation skill differs from its reviewed snapshot")
                task = svc.start(principal, skill_key, request_id=task_id, expected_revision=1)
            fresh = self._book(principal)["value"]["rules"][key]["value"]
            if not fresh["enabled"] or fresh["state"]["pending"] != occurrence:
                if task["value"]["status"] in ("ready", "paused", "running"):
                    svc.transition(principal, task_id, "cancel", task["revision"])
                return None
            task = self.runtime.run_task(principal, task_id, task["revision"])
            status = task["value"]["status"]
        if status not in ("ready", "running"):
            self._finish(principal, key, occurrence, status)
        return {"rule_id": key, "task_id": task_id, "status": status}

    def tick(self, principal, context=None, now=None):
        principal = self.runtime.access.require(principal, write=True)
        if now is not None and (not isinstance(now, datetime) or now.tzinfo is None):
            raise ValueError("The scheduler needs a timezone-aware clock")
        now = (now or datetime.now(timezone.utc)).astimezone(self.zone)
        if context is None:
            context = self._context(principal, self._book(principal)["value"]["rules"])
        if not isinstance(context, dict):
            raise ValueError("Trusted automation context must be an object")
        for _ in range(8):
            book = self._book(principal)
            rules = book["value"]["rules"]
            blocked = self._conflicts(principal, rules, context, now)
            changed, pending, suppressed = self._plan(rules, context, now, blocked, self._generation(principal))
            if not changed:
                break
            try:
                self.store.put(
                    principal.scope,
                    "automation",
                    "rules",
                    book["value"],
                    book["revision"],
                    event=(
                        "automation.claimed",
                        {"occurrences": [v["task_id"] for _, v in pending], "suppressed": suppressed},
                    ),
                )
                break
            except ConflictError:
                continue
        else:
            raise ConflictError("Automation schedule is busy")
        fired, errors = [], []
        for key, occurrence in pending:
            try:
                result = self._dispatch(principal, key, occurrence, now)
                if result:
                    fired.append(result)
            except AccessDenied:
                raise
            except (ValueError, LookupError, RuntimeError) as exc:
                errors.append({"rule_id": key, "task_id": occurrence["task_id"], "error": str(exc)})
        return {"fired": fired, "suppressed": suppressed, "errors": errors}


class AutomationRunner:
    """One application-owned scheduling thread, with interruptible sleep and bounded shutdown."""

    def __init__(self, automation, interval=15):
        if not isinstance(interval, (int, float)) or not 1 <= interval <= 300:
            raise ValueError("Scheduler interval must be between one second and five minutes")
        self.automation, self.interval = automation, interval
        self._stopped = Event()
        self._lock = Lock()
        self._thread = None

    def start(self):
        with self._lock:
            if self._thread and self._thread.is_alive():
                return
            self._stopped.clear()
            self._thread = Thread(target=self._loop, name="homemind-automation", daemon=True)
            self._thread.start()

    def _loop(self):
        while not self._stopped.is_set():
            try:
                for principal in self.automation.principals():
                    if self._stopped.is_set():
                        return
                    try:
                        result = self.automation.tick(principal)
                        for error in result["errors"]:
                            LOG.warning(
                                "Scheduled occurrence %s could not complete: %s", error["task_id"], error["error"]
                            )
                    except Exception:
                        LOG.exception("Unable to tick automation for member %s", principal.member)
            except Exception:
                LOG.exception("Unable to enumerate scheduled rules")
            self._stopped.wait(self.interval)

    def stop(self, timeout=5):
        if not isinstance(timeout, (int, float)) or not 0 <= timeout <= 300:
            raise ValueError("Invalid scheduler stop timeout")
        with self._lock:
            self._stopped.set()
            if self._thread:
                self._thread.join(timeout)
            return self._thread is None or not self._thread.is_alive()
