"""Persist expiring external evidence and reconcile forecast-dependent plans."""

from datetime import timedelta
import json
import os
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from core.platform.home_assistant import HomeAssistantClient, DeviceUnavailable
from .common import ProviderUnavailable, array, integer, moment, name, revision
from .energy import forecast_arrays, schedule
from .providers import fetch, registry


def active(service, scope, p):
    now = service.clock()
    docs = service.store.list(scope, "context_events", limit=10000)
    return {"events": [d["value"] for d in docs if moment(d["value"]["expires_at"]) > now]}


def _replan(service, scope, event):
    key = event["id"]
    generation = event["revision"]
    replans = {}
    for doc in service.store.list(scope, "energy_plans", limit=10000):
        stored = doc["value"]
        inputs = stored["request"]
        if (
            key not in (inputs.get("forecast_event"), inputs.get("calendar_event"))
            or stored["event_revisions"].get(key) == generation
        ):
            continue
        try:
            plan = schedule(service, scope, {**inputs, "expected_revision": doc["revision"]})
            replans[doc["id"]] = {"state": plan["state"], "revision": plan["revision"]}
        except (ValueError, ProviderUnavailable) as exc:
            replans[doc["id"]] = {"state": "needs_review", "reason": str(exc)}
        service.store.append_event(
            scope,
            "household.energy.replanned",
            {"id": doc["id"], "event": key, "event_revision": generation, **replans[doc["id"]]},
        )
    return replans


def _validate_data(kind, data):
    if not isinstance(data, dict) or len(json.dumps(data, allow_nan=False)) > 524288:
        raise ValueError("event data must be an object up to 512 KiB")
    if kind == "grid_forecast":
        forecast_arrays(data)
        moment(data["origin"])
    if kind == "calendar":
        try:
            ZoneInfo(data.get("timezone", "UTC"))
        except ZoneInfoNotFoundError as exc:
            raise ValueError("unknown calendar timezone") from exc
        from .energy import _busy_slots
        from datetime import datetime, timezone

        array(data.get("events"), "calendar entries", 0, 4096)
        _busy_slots(data, datetime.now(timezone.utc), 60, 0)
    if kind == "weather":
        for forecast in array(data.get("forecast"), "weather forecasts", 0, 4096):
            moment(forecast["datetime"])


def ingest(service, scope, p):
    key = name(p["id"], "id")
    kind = name(p["kind"], "kind")
    source = name(p["source"], "source")
    now = service.clock()
    observed = moment(p["observed_at"])
    ttl = integer(p.get("ttl_seconds", 3600), "ttl_seconds", 1, 604800)
    if observed > now or observed + timedelta(seconds=ttl) <= now:
        raise ValueError("event is future-dated or expired")
    data = p["data"]
    _validate_data(kind, data)
    event = dict(
        id=key,
        kind=kind,
        source=source,
        observed_at=observed.isoformat(),
        expires_at=(observed + timedelta(seconds=ttl)).isoformat(),
        data=data,
    )
    previous = service.store.get(scope, "context_events", key)
    if previous:
        old = previous["value"]
        if source != old["source"] or kind != old["kind"]:
            raise ValueError("event identifier already belongs to another source or kind")
        if observed < moment(old["observed_at"]):
            raise ValueError("older event cannot replace newer evidence")
        if observed == moment(old["observed_at"]) and old != event:
            raise ValueError("conflicting events share a source timestamp")
    if previous and previous["value"] == event:
        return dict(
            event=event,
            revision=previous["revision"],
            changed=False,
            replans=_replan(service, scope, previous),
        )
    saved = service.store.put(
        scope, "context_events", key, event, p.get("expected_revision", revision(previous))
    )
    service.store.append_event(
        scope,
        "household.context_changed",
        {
            "event_id": key,
            "source": source,
            "kind": kind,
            "revision": saved["revision"],
            "expires_at": event["expires_at"],
        },
    )
    return dict(
        event=event,
        revision=saved["revision"],
        changed=True,
        replans=_replan(service, scope, saved),
    )


def refresh(service, scope, p):
    if "feed" in p:
        alias = name(p["feed"], "feed")
        urls = registry("HOMEMIND_CONTEXT_FEEDS")
        if alias not in urls:
            raise ProviderUnavailable("online context feed alias is not configured")
        result = fetch(urls[alias])
        return ingest(
            service,
            scope,
            dict(
                id=alias,
                source="feed:" + alias,
                kind=result["kind"],
                observed_at=result["observed_at"],
                ttl_seconds=min(
                    integer(p.get("ttl_seconds", 604800), "ttl_seconds", 1, 604800),
                    integer(result.get("ttl_seconds", 3600), "feed.ttl_seconds", 1, 604800),
                ),
                data=result["data"],
            ),
        )
    entity = HomeAssistantClient.entity_id(p["entity_id"])
    kind = entity.split(".")[0]
    now = service.clock()
    data = {"entity_id": entity}
    timezone = p.get("timezone", "UTC")
    if kind == "calendar":
        path = "/api/services/calendar/get_events?return_response"
        data.update(
            start_date_time=now.isoformat(),
            end_date_time=(
                now + timedelta(hours=integer(p.get("hours", 24), "hours", 1, 168))
            ).isoformat(),
        )
        key = "events"
    elif kind == "weather":
        path = "/api/services/weather/get_forecasts?return_response"
        interval = p.get("type", "hourly")
        if interval not in {"hourly", "daily", "twice_daily"}:
            raise ValueError("invalid forecast type")
        data.update(type=interval)
        key = "forecast"
    else:
        raise ValueError("only calendar and weather entities support context refresh")
    ha = service.ha
    if ha is None:
        url = os.getenv("HOME_ASSISTANT_URL")
        if not url:
            raise ProviderUnavailable("configure Home Assistant to refresh external context")
        ha = HomeAssistantClient(url, os.getenv("HOME_ASSISTANT_TOKEN", ""))
    try:
        result = ha.request("POST", path, json=data)
        items = result["service_response"][entity][key]
        if not isinstance(items, list):
            raise ValueError("expected a list of records")
    except (DeviceUnavailable, KeyError, TypeError, ValueError) as exc:
        raise ProviderUnavailable("Home Assistant did not return the requested context") from exc
    context = {key: items}
    if kind == "calendar":
        context["timezone"] = timezone
    elif "temperature_unit" in p:
        if p["temperature_unit"] not in ("°C", "°F", "C", "F"):
            raise ValueError("temperature_unit must identify Celsius or Fahrenheit")
        context["temperature_unit"] = p["temperature_unit"]
    return ingest(
        service,
        scope,
        dict(
            id=entity,
            kind=kind,
            source="home-assistant:" + entity,
            observed_at=now.isoformat(),
            ttl_seconds=p.get("ttl_seconds", 3600),
            data=context,
        ),
    )
