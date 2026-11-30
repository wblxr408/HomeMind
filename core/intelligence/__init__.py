"""Scoped decision, fitting, audiovisual perception and conversation service."""

import json
import os

from .contracts import ProviderUnavailable
from .decision import (
    DecisionRouter,
    JevProvider,
    LayaProvider,
    default_decision_providers,
)
from .perception import ClapAudio, Perception, QwenVision
from .speech import Conversation, SherpaSpeech


class IntelligenceService:
    def __init__(
        self, store, *, local=None, cloud=None, audio=None, vision=None, speech=None
    ):
        configured_local, configured_cloud = default_decision_providers()
        self.decisions = DecisionRouter(
            store, local or configured_local, cloud or configured_cloud
        )
        if audio is None and os.getenv("HOMEMIND_CLAP_MODEL"):
            audio = ClapAudio(
                os.environ["HOMEMIND_CLAP_MODEL"],
                os.getenv("HOMEMIND_CLAP_DEVICE", "cpu"),
                os.getenv("HOMEMIND_CLAP_REVISION"),
            )
        if vision is None and os.getenv("HOMEMIND_QWEN_MODEL"):
            vision = QwenVision(
                os.environ["HOMEMIND_QWEN_MODEL"],
                os.getenv("HOMEMIND_QWEN_ENDPOINT"),
                device=os.getenv("HOMEMIND_QWEN_DEVICE", "cpu"),
                token=os.getenv("HOMEMIND_QWEN_TOKEN"),
                revision=os.getenv("HOMEMIND_QWEN_REVISION"),
            )
        if speech is None and os.getenv("HOMEMIND_SHERPA_CONFIG"):
            with open(os.environ["HOMEMIND_SHERPA_CONFIG"], encoding="utf-8") as f:
                settings = json.load(f)
            speech = SherpaSpeech(settings["asr"], settings["tts"])
        self.perception = Perception(store, audio, vision)
        self.conversation = Conversation(store, speech)
        self.decide = self.decisions.decide
        self.fit = self.decisions.fit
        self.activate = self.decisions.activate
        self.observe = self.perception.observe
        self.audio_event = self.perception.audio_event
        self.resolve = self.perception.resolve
        self.bind_spatial = self.perception.bind_spatial
        self.last_seen = self.perception.last_seen
        self.voice = self.conversation.voice


__all__ = [
    "IntelligenceService",
    "ProviderUnavailable",
    "LayaProvider",
    "JevProvider",
    "ClapAudio",
    "QwenVision",
    "SherpaSpeech",
]
