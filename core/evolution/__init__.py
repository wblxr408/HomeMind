"""Scoped household learning. Construct per application and pass authenticated scopes."""
import os

from .bandit import Reminders
from .common import ProviderUnavailable as ProviderUnavailable, name
from .memory import TemporalMemory
from .search import Registry, predict


class Evolution(TemporalMemory):
    def choose_candidate(self, scope, kind, context, actions):
        from .code_lab import CodeLab, DockerRunner
        from .gepa_lab import PromptLab

        if kind not in ("reminder-code", "reminder-prompt"):
            raise ValueError("Choose a code or prompt release")
        if not isinstance(actions, (list, tuple)) or not 1 <= len(actions) <= 32:
            raise ValueError("Provide 1–32 available actions")
        if len({name(a, "action") for a in actions}) != len(actions):
            raise ValueError("Available actions must be distinct")
        report = self.registry.active_candidate(scope, kind)
        if kind == "reminder-code":
            runner = None
            if report["provider"].startswith("docker:"):
                runner = DockerRunner(os.getenv("HOMEMIND_SANDBOX_IMAGE", "python:3.11-alpine"))
            lab = CodeLab(self.registry, runner)
        else:
            lab = PromptLab.local(self.registry)
        return {"action": lab.decide_report(report, context, actions), "kind": kind,
                "candidate_id": report["id"]}

    def __init__(self, store, rng=None):
        super().__init__(store)
        self.reminders = Reminders(store, rng)
        self.registry = Registry(store)
        self.feedback = self.reminders.feedback
        self.playbook = self.reminders.playbook
        self.training_rows = self.reminders.training_rows
        self.optimize_reminders = self.registry.run
        self.publish = self.registry.publish
        self.rollback = self.registry.rollback
        self.active = self.registry.active

    def recommend(self, scope, member, context, actions):
        active = self.active(scope, "reminder-policy") or {}
        version = active.get("candidate_id")
        report = self.registry.candidate(scope, version) if version else {}
        if report.get("training_member") not in (None, member):
            report, version = {}, None
        policy = report.get("artifact")
        prior = predict(policy, context) if policy and isinstance(context, dict) else None
        return self.reminders.recommend(scope, member, context, actions, prior, version)

    def candidates(self, scope, kind=None):
        rows = self.store.list(scope, "evolution-candidate", limit=10000)
        reports = [row["value"] for row in rows if kind is None or row["value"]["kind"] == kind]
        return sorted(reports, key=lambda report: report["created_at"], reverse=True)

    def improve_from_feedback(self, scope, member, validation, holdout, generations=2, budget=4):
        rows = [{"id": d["id"], "group": d["shown_at"][:10], "context": d["context"], "expected": d["action"]}
                for d in self.training_rows(scope, member) if d["outcome"] == "accepted"]
        # Rejection and non-response do not identify a preferred alternative.
        return self.registry.run(scope, rows[-512:], validation, holdout, generations, budget, training_member=member)

