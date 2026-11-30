"""Shared validation for scoped learning records."""
import json
import math
from datetime import datetime, timezone


def name(value, field="name"):
    if not isinstance(value, str) or not value.strip() or len(value) > 160 or any(ord(c) < 32 for c in value):
        raise ValueError(f"Invalid {field}")
    return value


def encode(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False)


def context_data(context):
    if not isinstance(context, dict) or len(context) > 32:
        raise ValueError("Context requires at most 32 named observations")
    for key, value in context.items():
        name(key, "observation key")
        if isinstance(value, str):
            name(value, "observation")
        elif type(value) not in (int, float, bool) or not math.isfinite(value):
            raise ValueError("Observation must be a finite scalar")
    return dict(context)


def timestamp(value=None):
    instant = datetime.now(timezone.utc) if value is None else datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    if instant.tzinfo is None:
        raise ValueError("A timezone is required")
    return instant.astimezone(timezone.utc).isoformat(timespec="microseconds")


def revision(value):
    if type(value) is not int or value < 0:
        raise ValueError("Expected revision must be a nonnegative integer")
    return value


class ProviderUnavailable(RuntimeError):
    """The configured external computation cannot run."""

