"""Input contracts shared by household services."""

from datetime import datetime, timezone
import math
from importlib import metadata


class ProviderUnavailable(RuntimeError):
    """Configured upstream could not provide its requested result."""


def name(value, field):
    if not isinstance(value, str) or not value.strip() or len(value) > 160:
        raise ValueError(f"{field} must be nonempty text up to 160 characters")
    return value


def number(value, field, low=-1e9, high=1e9):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(f"{field} must be numeric")
    if not math.isfinite(value) or not low <= value <= high:
        raise ValueError(f"{field} must be within [{low}, {high}]")
    return float(value)


def integer(value, field, low, high):
    if type(value) != int or not low <= value <= high:
        raise ValueError(f"{field} must be an integer within [{low}, {high}]")
    return value


def array(value, field, low=1, high=512):
    if not isinstance(value, list) or not low <= len(value) <= high:
        raise ValueError(f"{field} must contain {low} to {high} entries")
    return value


def moment(value):
    if not isinstance(value, str):
        raise ValueError("expected an ISO-8601 timestamp with offset")
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        raise ValueError("timestamp requires UTC offset")
    return parsed.astimezone(timezone.utc)


def revision(row):
    return row["revision"] if row else 0


def version(package):
    return metadata.version(package)
