"""Scoped household decision services. The caller supplies its authenticated scope."""

from datetime import datetime, timezone

from . import activity, comfort, diagnosis, energy, events, providers
from .common import ProviderUnavailable


class HouseholdService:
    operations = {
        "activity.train": activity.train,
        "activity.infer": activity.infer,
        "preferences.solve": comfort.solve,
        "thermal.fit": comfort.fit,
        "thermal.preview": comfort.preview,
        "diagnosis.estimate": diagnosis.estimate,
        "energy.schedule": energy.schedule,
        "energy.plan": energy.current,
        "energy.citylearn": providers.citylearn,
        "energy.emhass": providers.emhass,
        "events.ingest": events.ingest,
        "events.refresh": events.refresh,
        "events.active": events.active,
    }

    def __init__(self, store, *, clock=None, ha=None, citylearn_schemas=None):
        self.store = store
        self.clock = clock or (lambda: datetime.now(timezone.utc))
        self.ha = ha
        self.citylearn_schemas = citylearn_schemas or {}

    def run(self, scope, operation, payload):
        if not isinstance(payload, dict):
            raise ValueError("payload must be an object")
        handler = self.operations.get(operation)
        if handler is None:
            raise KeyError(operation)
        if operation == "events.ingest" and str(payload.get("source", "")).startswith(
            ("feed:", "home-assistant:")
        ):
            raise ValueError("provider provenance is reserved for fetched events")
        try:
            result = handler(self, scope, payload)
        except KeyError as exc:
            if (
                operation == "thermal.preview"
                and exc.args == (payload.get("room"),)
                or operation == "energy.plan"
                and exc.args == (payload.get("id", "home"),)
            ):
                raise
            raise ValueError(f"missing required field {exc.args[0]}") from exc
        except (AttributeError, TypeError) as exc:
            raise ValueError("invalid household request structure") from exc
        if operation not in {"events.active", "events.ingest", "events.refresh", "energy.plan"}:
            self.store.append_event(scope, "household." + operation, result)
        return result
