"""Export observed outcomes and launch an operator-configured Agent Lightning v1 trainer."""
import json
import os

from .common import ProviderUnavailable, encode


class FeedbackRollout:
    """Agent Lightning local rollout contract: run against the trainer's inference gateway."""

    async def run(self):
        import httpx
        from openai import AsyncOpenAI

        key = os.environ["AGL_KEY"]
        label = os.environ["HOMEMIND_LABEL"]
        async with AsyncOpenAI(base_url=os.environ["AGL_OPENAI_BASE_URL"], api_key=key,
                               max_retries=1, timeout=30) as model:
            res = await model.chat.completions.create(model="auto", temperature=0.7, max_tokens=8, messages=[
                {"role": "system", "content": "Predict the observed response to this reminder. Return accepted or rejected."},
                {"role": "user", "content": os.environ["HOMEMIND_OBSERVATION"]}])
        prediction = (res.choices[0].message.content or "").strip().lower()
        async with httpx.AsyncClient(timeout=10) as client:
            response = await client.post(os.environ["AGL_EVENT_URL"], headers={"Authorization": f"Bearer {key}"},
                                         json={"event_type": "reward", "data": {"value": float(prediction == label),
                                                "source": "agent", "reason": "observed_reminder_response"}})
            response.raise_for_status()


class Lightning:
    @staticmethod
    def export(evolution, scope, member):
        result = []
        for row in evolution.training_rows(scope, member):
            if row["outcome"] not in {"accepted", "rejected"}:
                continue
            result.append({"id": row["id"], "group": row["shown_at"][:10],
                           "observation": encode({"context": row["context"], "action": row["action"]}),
                           "label": row["outcome"], "shown_at": row["shown_at"]})
        return result

    @staticmethod
    def train(config, train_rows, validation_rows):
        if not train_rows or not validation_rows:
            raise ValueError("Agent Lightning requires nonempty training and validation feedback")
        for rows in (train_rows, validation_rows):
            for row in rows:
                if row.get("label") not in {"accepted", "rejected"} or not isinstance(json.loads(row["observation"]), dict):
                    raise ValueError("Invalid labeled feedback")
        for field in ("id", "group", "observation"):
            if {r[field] for r in train_rows} & {r[field] for r in validation_rows}:
                raise ValueError("Split feedback across independent exposure IDs, dates and observations")
        try:
            from agentlightning.verl.entrypoint import run_ppo
            from omegaconf import OmegaConf
        except ImportError as exc:
            raise ProviderUnavailable("Agent Lightning v1 training requires the Linux VERL, Ray and CUDA environment") from exc
        local = {"agent_class": "core.evolution.lightning:FeedbackRollout",
                 "env_map": {"HOMEMIND_OBSERVATION": "input.observation", "HOMEMIND_LABEL": "input.label"}}
        cfg = OmegaConf.merge(config, {"agentlightning": {"local": local}})
        # The trainer is blocking. Returning means VERL completed or raised its real error.
        run_ppo(cfg, train_dataset=train_rows, val_dataset=validation_rows)
        return {"status": "trainer_returned", "train_examples": len(train_rows),
                "validation_examples": len(validation_rows), "algorithm": "agentlightning.verl.run_ppo"}

