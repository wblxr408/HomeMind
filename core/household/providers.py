"""Read-only upstream contexts and research tools. Endpoints are operator-configured."""

import json
import os
from pathlib import Path
from urllib.parse import urlsplit

import requests
import numpy as np
from .common import ProviderUnavailable, array, integer, name, number, version
from .energy import forecast_arrays


def fetch(url, *, method="GET", token=None, body=None):
    parsed = urlsplit(url)
    if (
        parsed.scheme not in {"http", "https"}
        or not parsed.hostname
        or parsed.username
        or parsed.password
    ):
        raise ValueError("configured provider requires an HTTP(S) URL without embedded credentials")
    headers = {"Authorization": "Bearer " + token} if token else {}
    try:
        with requests.Session() as session:
            session.trust_env = False
            with session.request(
                method,
                url,
                headers=headers,
                json=body,
                timeout=(3, 12),
                allow_redirects=False,
                stream=True,
            ) as response:
                if not 200 <= response.status_code < 300:
                    raise ProviderUnavailable(f"provider returned HTTP {response.status_code}")
                content = bytearray()
                for chunk in response.iter_content(chunk_size=65536):
                    content.extend(chunk)
                    if len(content) > 2097152:
                        raise ProviderUnavailable("provider response exceeds 2 MiB")
                data = json.loads(content)
    except (requests.RequestException, ValueError) as exc:
        raise ProviderUnavailable("provider response unavailable or invalid") from exc
    if not isinstance(data, dict):
        raise ProviderUnavailable("provider returned an unexpected response")
    return data


def registry(env):
    try:
        config = json.loads(os.getenv(env, "{}"))
    except ValueError as exc:
        raise ProviderUnavailable(f"invalid {env} configuration") from exc
    if not isinstance(config, dict) or any(not isinstance(x, str) for x in config.values()):
        raise ProviderUnavailable(f"invalid {env} configuration")
    return config


def emhass(service, scope, p):
    endpoint = os.getenv("HOMEMIND_EMHASS_URL")
    if not endpoint:
        raise ProviderUnavailable("configure HOMEMIND_EMHASS_URL for an EMHASS dry run")
    prices, base, pv = forecast_arrays(p)
    n = len(prices)
    limit = p["grid_limit_w"]
    limits = limit if isinstance(limit, list) else [limit] * n
    caps = [integer(x, "grid_limit_w", 0, 10000000) for x in array(limits, "grid_limit_w", n, n)]
    payload = dict(
        prediction_horizon=n,
        load_power_forecast=base,
        pv_power_forecast=pv,
        load_cost_forecast=prices,
        maximum_power_from_grid=caps,
        prod_price_forecast=[
            number(x, "sell_price", -1000, 1000)
            for x in array(p.get("sell_prices", [0] * n), "sell_prices", n, n)
        ],
    )
    result = fetch(
        endpoint.rstrip("/") + "/api/v1/dry-run/naive-mpc-optim",
        method="POST",
        token=os.getenv("HOMEMIND_EMHASS_TOKEN"),
        body=payload,
    )
    if (
        result.get("dry_run") is not True
        or result.get("action") != "naive-mpc-optim"
        or result.get("status") not in {"ok", "infeasible", "error"}
        or result["status"] == "ok"
        and not isinstance(result.get("plan"), list)
    ):
        raise ProviderUnavailable("invalid EMHASS dry-run response")
    return dict(
        state=result["status"],
        backend="emhass",
        version=result.get("emhass_version"),
        plan=result.get("plan"),
        warnings=result.get("warnings", []),
        errors=result.get("errors", []),
    )


def citylearn(service, scope, p):
    dataset = name(p["dataset"], "dataset")
    schemas = service.citylearn_schemas or registry("HOMEMIND_CITYLEARN_SCHEMAS")
    if dataset not in schemas:
        raise ProviderUnavailable("dataset alias is not configured on this host")
    schema = Path(schemas[dataset])
    if not schema.is_absolute():
        raise ProviderUnavailable("configured CityLearn schema requires an absolute path")
    actions = array(p["actions"], "actions", 1, 192)
    seed = integer(p.get("seed", 0), "seed", 0, 2147483647)
    try:
        from citylearn.citylearn import CityLearnEnv

        env = CityLearnEnv(schema=schema, offline=True, interface="flat", random_seed=seed)
    except (ImportError, OSError, ValueError) as exc:
        raise ProviderUnavailable("CityLearn package or registered schema is unavailable") from exc
    rewards, demand = [], []
    try:
        env.reset(seed=seed)
        terminated = truncated = False
        for action in actions:
            vectors = array(
                action, "per-agent controls", len(env.action_space), len(env.action_space)
            )
            controls = []
            for vector, space in zip(vectors, env.action_space):
                values = np.array(
                    array(vector, "agent controls", space.shape[0], space.shape[0]),
                    dtype=space.dtype,
                )
                if not np.isfinite(values).all() or not space.contains(values):
                    raise ValueError("control exceeds the registered building action space")
                controls.append(values.tolist())
            _, reward, terminated, truncated, _ = env.step(controls)
            rewards.append([float(r) for r in reward])
            demand.append(float(env.net_electricity_consumption[-1]))
            if terminated or truncated:
                break
    finally:
        env.close()
    return dict(
        backend="citylearn",
        version=version("citylearn"),
        dataset=dataset,
        seed=seed,
        rewards=rewards,
        net_kwh=demand,
        import_kwh=sum(max(0, v) for v in demand),
        steps=len(rewards),
        terminated=bool(terminated),
        truncated=bool(truncated),
    )
