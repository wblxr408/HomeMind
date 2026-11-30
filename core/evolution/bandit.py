"""Feedback from real reminders, atomically consolidated with scoped ACE bullets."""
import random
import json
from uuid import uuid4

from core.platform.store import ConflictError
from .common import context_data, encode, name, timestamp
from .vendor import ace_playbook as ace


REWARDS = {"accepted": 1, "rejected": 0, "undone": 0, "ignored": None, "interrupted": None}


def empty_state():
    return {"decisions": {}, "arms": {}, "playbook": "## REMINDERS", "next_bullet": 1, "drift_count": 0}


def update_arm(arm, reward):
    history = (arm.get("recent", []) + [reward])[-8:]
    drift = len(history) == 8 and abs(sum(history[:4]) - sum(history[4:])) >= 3
    if drift:
        arm.update(hits=sum(history[4:]), weight=4, recent=history[4:])
    else:
        arm.update(hits=arm.get("hits", 0) * 0.90 + reward,
                   weight=arm.get("weight", 0) * 0.90 + 1, recent=history)
    return drift


def curate(state, decision, reward):
    content = encode({"action": decision["action"], "context": decision["context"]})
    bullets = [ace.parse_playbook_line(line) for line in state["playbook"].splitlines()]
    bullet = next((b for b in bullets if b and b["content"] == content), None)
    if not bullet:
        operation = {"type": "ADD", "section": "reminders", "content": content}
        state["playbook"], state["next_bullet"] = ace.apply_curator_operations(
            state["playbook"], [operation], state["next_bullet"])
        bullet = ace.parse_playbook_line(state["playbook"].splitlines()[-1])
    tag = {"id": bullet["id"], "tag": "helpful" if reward else "harmful"}
    state["playbook"] = ace.update_bullet_counts(state["playbook"], [tag])


def consolidated(text):
    bullets = [ace.parse_playbook_line(line) for line in text.splitlines()]
    bullets = [b for b in bullets if b]
    groups = {}
    for b in bullets:
        entry = json.loads(b["content"])
        for field, value in entry["context"].items():
            key = encode([entry["action"], field, value])
            lesson = groups.setdefault(key, {"action": entry["action"], "condition": {field: value},
                                              "bullet_ids": [], "helpful": 0, "harmful": 0})
            lesson["bullet_ids"].append(b["id"])
            lesson["helpful"] += b["helpful"]
            lesson["harmful"] += b["harmful"]
    return {"text": text, "bullets": bullets,
            "lessons": [group for group in groups.values() if len(group["bullet_ids"]) >= 2]}


class Reminders:
    def __init__(self, store, rng=None):
        self.store = store
        self.rng = rng or random.SystemRandom()

    def state(self, scope, member):
        return self.store.get(name(scope), "reminder-learning", name(member)) or {"revision": 0, "value": empty_state()}

    def recommend(self, scope, member, context, actions, prior=None, version=None):
        def select(state, ctx, options):
            return self._bandit_choice(state, ctx, options, prior)

        return self._expose(scope, member, context, actions, version, "bandit", select)

    def record_choice(self, scope, member, context, actions, choice, version, engine):
        if engine not in ("code", "prompt"):
            raise ValueError("Unknown candidate engine")
        version = name(version, "candidate version")

        def select(state, ctx, options):
            if choice not in options:
                raise ValueError("Candidate choice is unavailable")
            return choice, {a: float(a == choice) for a in options}, 1.0

        return self._expose(scope, member, context, actions, version, engine, select)

    def _bandit_choice(self, state, ctx, actions, prior):
        scores = {}
        lessons = [lesson for lesson in consolidated(state["playbook"])["lessons"]
                   if lesson["condition"].items() <= ctx.items()]
        # Laplace smoothing and two pseudo-observations from a measured, active policy.
        weight = 2 if prior in actions else 0
        for action in actions:
            arm = state["arms"].get(encode([ctx, action]), {})
            support = [lesson for lesson in lessons if lesson["action"] == action]
            evidence = max(support, key=lambda lesson: len(lesson["bullet_ids"]), default=None)
            lesson_weight = 1 if evidence and not arm else 0
            lesson_rate = (evidence["helpful"] / (evidence["helpful"] + evidence["harmful"])) if evidence else 0
            scores[action] = (1 + arm.get("hits", 0) + weight * (prior == action) + lesson_weight * lesson_rate) / (
                2 + arm.get("weight", 0) + weight + lesson_weight)
        best = max(scores, key=scores.get)
        action = self.rng.choice(actions) if self.rng.random() < 0.10 else best
        return action, scores, 0.10 / len(actions) + (0.90 if action == best else 0)

    def _expose(self, scope, member, context, actions, version, engine, select):
        ctx = context_data(context)
        if not isinstance(actions, (list, tuple)) or not 1 <= len(actions) <= 32:
            raise ValueError("Offer between 1 and 32 distinct actions")
        actions = [name(a, "action") for a in actions]
        if len(set(actions)) != len(actions):
            raise ValueError("Candidate actions must be distinct")
        for _ in range(8):
            doc = self.state(scope, member)
            s = doc["value"]
            action, scores, probability = select(s, ctx, actions)
            d = {"id": uuid4().hex, "action": action, "actions": actions, "context": ctx, "scores": scores,
                 "probability": probability, "selection_method": engine,
                 "policy_version": version, "drift_count": s["drift_count"], "shown_at": timestamp()}
            if len(s["decisions"]) >= 4096:
                oldest = min(s["decisions"], key=lambda k: s["decisions"][k]["shown_at"])
                del s["decisions"][oldest]
            s["decisions"][d["id"]] = d
            try:
                self.store.put(scope, "reminder-learning", member, s, doc["revision"])
                return d
            except ConflictError:
                continue
        raise ConflictError("Reminder queue is busy; retry")

    def feedback(self, scope, member, decision_id, outcome):
        if outcome not in REWARDS:
            raise ValueError("Unknown feedback outcome")
        for _ in range(8):
            doc = self.state(scope, member)
            s = doc["value"]
            d = s["decisions"].get(name(decision_id))
            if d is None:
                raise KeyError("Unknown exposure")
            if "outcome" in d:
                if d["outcome"] == outcome:
                    return d
                if (d["outcome"], outcome) != ("accepted", "undone"):
                    raise ConflictError("Exposure already carries feedback")
                d.update(previous_outcome=d["outcome"], accepted_at=d["feedback_at"])
            reward = REWARDS[outcome]
            d.update(outcome=outcome, reward=reward, feedback_at=timestamp())
            if reward is not None:
                arm = s["arms"].setdefault(encode([d["context"], d["action"]]), {})
                s["drift_count"] += int(update_arm(arm, reward))
                curate(s, d, reward)
            try:
                self.store.put(scope, "reminder-learning", member, s, doc["revision"],
                               event=("reminder.feedback", {"member": member, "decision_id": d["id"],
                                      "action": d["action"], "outcome": outcome, "reward": reward,
                                      "previous_outcome": d.get("previous_outcome"), "policy_version": d["policy_version"]}))
                return d
            except ConflictError:
                continue
        raise ConflictError("Feedback is busy; retry")

    def playbook(self, scope, member):
        state = self.state(scope, member)["value"]
        return consolidated(state["playbook"])

    def training_rows(self, scope, member):
        return [d for d in self.state(scope, member)["value"]["decisions"].values() if d.get("reward") is not None]

