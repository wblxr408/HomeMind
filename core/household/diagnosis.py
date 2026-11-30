"""Estimate one declared binary intervention using a supplied adjustment set."""

import numpy as np
from .common import ProviderUnavailable, array, name, number, version


def estimate(service, scope, p):
    treatment = name(p["treatment"], "treatment")
    outcome = name(p["outcome"], "outcome")
    confounders = [
        name(c, "confounder") for c in array(p.get("confounders", []), "confounders", 0, 20)
    ]
    fields = [treatment, outcome, *confounders]
    if len(set(fields)) != len(fields) or any(not f.isidentifier() for f in fields):
        raise ValueError("columns must be distinct identifiers")
    backend = p.get("backend", "local")
    if backend not in {"dowhy", "local"}:
        raise ValueError("unsupported causal backend")
    rows = array(p.get("observations"), "observations", 1, 50000)
    data = np.array([[number(row[f], f) for f in fields] for row in rows])
    t, y, conf = data[:, 0], data[:, 1], data[:, 2:]
    if not set(np.unique(t)) <= {0, 1}:
        raise ValueError("binary treatment must be coded 0 or 1")
    result = dict(
        treatment=treatment,
        outcome=outcome,
        confounders=confounders,
        backend=backend,
        n=len(rows),
        adjusted_effect=None,
        source=p.get("source", "supplied observations"),
        assumptions=[
            "Measured pre-treatment variables block all backdoor paths.",
            "Comparable units could receive either treatment; no interference.",
            "The additive linear effect and independent sampling assumptions hold.",
        ],
        state="unidentified",
    )
    x = np.column_stack((np.ones(len(t)), t, conf))
    if len(np.unique(t)) != 2 or len(t) <= x.shape[1] or np.linalg.matrix_rank(x) != x.shape[1]:
        return {
            **result,
            "reason": "insufficient independent variation or residual degrees of freedom",
        }
    for column in conf.T:
        a, b = column[t == 0], column[t == 1]
        if min(a.max(), b.max()) < max(a.min(), b.min()):
            return {**result, "reason": "no observed common support"}
    if conf.shape[1] and all(len(np.unique(col)) <= 8 for col in conf.T):
        strata = {}
        for context, arm in zip(conf, t):
            strata.setdefault(tuple(context), set()).add(arm)
        if any(len(arms) < 2 for arms in strata.values()):
            return {**result, "reason": "a measured stratum lacks both treatment arms"}
    beta, *_ = np.linalg.lstsq(x, y, rcond=None)
    effect = float(beta[1])
    if backend == "dowhy":
        try:
            from dowhy import CausalModel
            import pandas as pd
        except ImportError as exc:
            raise ProviderUnavailable("DoWhy is unavailable") from exc
        df = pd.DataFrame(data, columns=fields)
        causal = CausalModel(
            data=df, treatment=treatment, outcome=outcome, common_causes=confounders
        )
        estimand = causal.identify_effect(proceed_when_unidentifiable=False)
        if estimand.estimands.get("backdoor") is None:
            return {**result, "reason": "DoWhy found no backdoor estimand"}
        estimate_result = causal.estimate_effect(estimand, method_name="backdoor.linear_regression")
        effect = float(estimate_result.value)
        result.update(version=version("dowhy"), estimand=str(estimand))
    # HC1 sandwich uncertainty for the matched additive adjustment model.
    resid = y - x @ beta
    bread = np.linalg.pinv(x.T @ x)
    weighted = x * resid[:, None]
    variance = bread @ (weighted.T @ weighted) @ bread * len(x) / (len(x) - x.shape[1])
    margin = 1.96 * np.sqrt(max(0.0, variance[1, 1]))
    return {
        **result,
        "state": "estimated",
        "adjusted_effect": effect,
        "unadjusted_effect": float(np.mean(y[t == 1]) - np.mean(y[t == 0])),
        "interval_95": [float(effect - margin), float(effect + margin)],
        "interval_method": "HC1 normal approximation",
        "arm_counts": {"0": int(sum(t == 0)), "1": int(sum(t == 1))},
    }
