"""Typed decision input, numerical validation and bounded JSON transport."""

import json
import math
import re
from importlib.metadata import PackageNotFoundError, version
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import HTTPRedirectHandler, Request, build_opener


class ProviderUnavailable(RuntimeError):
    """The provider could not complete inference."""


def checkpoint_info(package, checkpoint, revision=None):
    try:
        package_version = version(package)
    except PackageNotFoundError:
        package_version = None
    return {
        "checkpoint": Path(checkpoint).name,
        "revision": revision,
        "runtime": package,
        "runtime_version": package_version,
    }


def string(value, field, limit=4096):
    if not isinstance(value, str) or not value.strip() or len(value) > limit:
        raise ValueError(f"invalid {field}")
    return value.strip()


def number(value, lower, upper, field):
    if (
        type(value) not in (int, float)
        or not math.isfinite(value)
        or not lower <= value <= upper
    ):
        raise ValueError(f"invalid {field}")
    return float(value)


def names(items, field, maximum=64, minimum=2):
    if not isinstance(items, list) or not minimum <= len(items) <= maximum:
        raise ValueError(f"invalid {field} count")
    result = [string(item, field, 160) for item in items]
    if len({x.casefold() for x in result}) != len(result):
        raise ValueError(f"duplicate {field}")
    return result


def tokens(text):
    return re.findall(
        r"[\u3400-\u9fff]|[^\W_\u3400-\u9fff]+", text.casefold(), re.UNICODE
    )


def parse_question(request):
    if not isinstance(request, dict) or request.get("kind") not in (
        "bool",
        "choice",
        "score",
    ):
        raise ValueError("kind must be bool, choice or score")
    kind = request["kind"]
    text = string(request.get("text"), "text")
    defaults = {"bool": ["no", "yes"], "score": ["low", "medium", "high"], "choice": []}
    labels = names(request.get("options", defaults[kind]), "options")
    if kind == "bool" and labels != ["no", "yes"]:
        raise ValueError("bool uses no/yes")
    purpose = string(request.get("purpose", "decision"), "purpose", 128)
    instructions = string(request.get("instructions", purpose), "instructions", 1024)
    descriptions = request.get("descriptions", {})
    if not isinstance(descriptions, dict) or not set(descriptions) <= set(labels):
        raise ValueError("descriptions must map options to descriptions")
    descriptions = {k: string(v, "description", 512) for k, v in descriptions.items()}
    state = request.get("state", {})
    if (
        not isinstance(state, dict)
        or len(json.dumps(state, ensure_ascii=False, allow_nan=False)) > 8192
    ):
        raise ValueError("state must be a bounded JSON object")
    return dict(
        kind=kind,
        text=text,
        options=labels,
        descriptions=descriptions,
        purpose=purpose,
        instructions=instructions,
        state=state,
    )


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def post_json(url, body, headers, timeout):
    data = json.dumps(body, ensure_ascii=False, allow_nan=False).encode("utf-8")
    request = Request(
        url, data=data, headers={"Content-Type": "application/json", **headers}
    )
    try:
        with build_opener(_NoRedirect).open(request, timeout=timeout) as response:
            raw = response.read(2_000_001)
        if len(raw) > 2_000_000:
            raise ValueError("response too large")
        return json.loads(raw)
    except HTTPError as exc:
        raise ProviderUnavailable(
            f"inference endpoint returned HTTP {exc.code}"
        ) from exc
    except (OSError, URLError, ValueError) as exc:
        raise ProviderUnavailable("invalid or unavailable inference endpoint") from exc
