import base64
import math
import sqlite3
from contextlib import closing
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from core.intelligence import IntelligenceService


from core.platform.store import Store


class Cloud:
    name = "jev-fixture"
    cost_usd = 0.01
    latency_ms = 10

    def __init__(self):
        self.requests = []

    def predict(self, question, timeout):
        self.requests.append(question)
        return {"probabilities": {"lamp": 0.98, "fan": 0.02}, "model": "contract-v1"}


class Grounder:
    name = "fixture"
    provenance = {"checkpoint": "fixture-grounder", "revision": "2"}

    def objects(self, image, mime):
        return [{"name": "red mug", "bbox": [0.1, 0.2, 0.3, 0.4]}]


class VoiceEngine:
    name = "fixture"

    def start(self):
        return []

    def feed(self, stream, pcm, rate, final=False):
        stream.extend(pcm)
        return "turn on kitchen lamp" if final and stream else "kitchen"

    def synthesize(self, text, cancel):
        yield 16000, [0.25] * 5000


class OverconfidentTeacher:
    name = "local-fixture"

    def predict(self, question, timeout):
        quiet = "dark" in question["text"]
        return {
            "model": "fixture/1",
            "probabilities": {
                "quiet": 0.99 if quiet else 0.01,
                "bright": 0.01 if quiet else 0.99,
            },
        }


class IntelligenceBehavior(unittest.TestCase):
    def test_audit_failure_leaves_previous_model_active(self):
        result = self.app.fit(
            "a",
            {
                "labels": ["dim", "bright"],
                "train": [{"text": "dark room", "label": "dim"}, {"text": "sun room", "label": "bright"}],
                "validation": [{"text": "dark night", "label": "dim"}, {"text": "sun noon", "label": "bright"}],
            },
        )
        with closing(sqlite3.connect(self.store.path)) as con:
            con.execute(
                "CREATE TRIGGER failed_audit BEFORE INSERT ON events WHEN new.kind='decision.activate' BEGIN SELECT RAISE(ABORT, 'audit unavailable'); END"
            )
        with self.assertRaises(sqlite3.IntegrityError):
            self.app.activate("a", result["version"])
        outcome = self.app.decide("a", {"kind": "choice", "options": ["dim", "bright"], "text": "dark evening"})
        self.assertTrue(outcome["abstained"])

    def test_audio_rejects_text_and_booleans_before_recording_an_event(self):
        for pcm in ("0101", [False, True], ["0.5"], None):
            with self.subTest(pcm=pcm), self.assertRaises(ValueError):
                self.app.audio_event("a", pcm, 16000, ["silence", "sound"])
        self.assertEqual(self.store.events("a"), [])

    def test_camera_view_must_match_registered_device_coordinates(self):
        app = IntelligenceService(self.store, vision=Grounder())
        app.observe("a", b"frame", "kitchen")
        other_view = [
            {
                "id": "lamp.1",
                "name": "lamp",
                "room": "kitchen",
                "view_id": "south-camera",
                "bbox": [0.1, 0.3, 0.2, 0.4],
            }
        ]
        self.assertIsNone(app.resolve("a", "lamp near red mug", other_view, room="kitchen")["device_id"])
        app.observe("a", b"frame", "kitchen", view_id="north-camera")
        inventory = [
            {"id": "lamp.1", "name": "lamp", "room": "kitchen"},
            {"id": "lamp.2", "name": "lamp", "room": "kitchen"},
        ]
        for view in ("south-camera", "north-camera"):
            for device, bounds in zip(inventory, ([0.1, 0.3, 0.2, 0.4], [0.7, 0.8, 0.9, 0.95])):
                app.bind_spatial("a", device["id"], "kitchen", bounds, view_id=view)
            resolved = IntelligenceService(self.store).resolve("a", "lamp near red mug", inventory, room="kitchen")
            self.assertEqual(resolved["device_id"], None if view == "south-camera" else "lamp.1")
        self.assertEqual(resolved["evidence"][0]["view_id"], "north-camera")
        with self.assertRaises(ValueError):
            app.bind_spatial(
                "a",
                "lamp.1",
                "kitchen",
                [0, 0, 1, 1],
                view_id="north-camera",
                expected_revision=0,
            )

    def test_directional_grounding_requires_the_referenced_object(self):
        app = IntelligenceService(self.store, vision=Grounder())
        app.observe("a", b"image", "kitchen")
        devices = [
            {"id": "west", "name": "lamp", "room": "kitchen", "bbox": [0, 0, 0.1, 0.2]},
            {
                "id": "east",
                "name": "lamp",
                "room": "kitchen",
                "bbox": [0.5, 0.2, 0.6, 0.3],
            },
        ]
        self.assertEqual(
            app.resolve("a", "lamp left of red mug", devices, room="kitchen")["device_id"],
            "west",
        )
        self.assertIsNone(app.resolve("a", "lamp near unknown vase", devices[:1], room="kitchen")["device_id"])

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.store = Store(Path(self.temp.name) / "state.sqlite")
        self.addCleanup(self.store.close)
        self.app = IntelligenceService(self.store)

    def test_decisions_have_typed_values_and_abstain_on_ties(self):
        choice = self.app.decide("a", {"kind": "choice", "text": "kitchen lamp", "options": ["fan", "lamp"]})
        self.assertEqual(choice["value"], "lamp")
        self.assertTrue(choice["evidence"])
        boolean = self.app.decide("a", {"kind": "bool", "text": "no"})
        self.assertIs(boolean["value"], False)
        score = self.app.decide("a", {"kind": "score", "text": "high", "options": ["low", "medium", "high"]})
        self.assertEqual(score["value"], 2.0)
        ambiguous = self.app.decide("a", {"kind": "choice", "text": "fan lamp", "options": ["fan", "lamp"]})
        self.assertTrue(ambiguous["abstained"])
        self.assertIsNone(ambiguous["value"])

    def test_egress_only_with_public_network_budget_and_time(self):
        cloud = Cloud()
        app = IntelligenceService(self.store, cloud=cloud)
        request = {"kind": "choice", "text": "ambiguous", "options": ["lamp", "fan"]}
        policy = {
            "allow_cloud": True,
            "network": True,
            "privacy": "public",
            "budget_usd": 0.02,
            "latency_ms": 500,
        }
        success = app.decide("a", dict(request, policy=policy))
        self.assertEqual(success["value"], "lamp")
        for change in [
            {"privacy": "private"},
            {"network": False},
            {"budget_usd": 0.001},
            {"latency_ms": 1},
        ]:
            outcome = app.decide("a", dict(request, policy={**policy, **change}))
            self.assertTrue(outcome["abstained"])
        self.assertEqual(len(cloud.requests), 1)

    def test_fit_activate_calibrate_reload_and_keep_scopes_separate(self):
        def samples(pairs):
            return [{"text": s, "label": label} for s, label in pairs]

        dataset = {
            "labels": ["quiet", "bright"],
            "train": samples(
                [
                    ("dark curtains", "quiet"),
                    ("dark shade", "quiet"),
                    ("sun open", "bright"),
                    ("sun rays", "bright"),
                ]
            ),
            "validation": samples([("dark closed", "quiet"), ("sun daylight", "bright")]),
        }
        artifact = self.app.fit("a", dataset)
        self.assertTrue(artifact["version"])
        self.assertLessEqual(artifact["calibration"]["nll_after"], artifact["calibration"]["nll_before"])
        self.app.activate("a", artifact["version"])
        duplicate = dict(dataset, validation=dataset["train"])
        with self.assertRaises(ValueError):
            self.app.fit("a", duplicate)
        restarted = IntelligenceService(self.store)
        question = {
            "kind": "choice",
            "text": "dark evening",
            "options": dataset["labels"],
        }
        self.assertEqual(restarted.decide("a", question)["value"], "quiet")
        self.assertTrue(restarted.decide("b", question)["abstained"])

    def test_cloud_receives_only_public_features_and_redacted_text(self):
        cloud = Cloud()
        app = IntelligenceService(self.store, cloud=cloud)
        request = {
            "kind": "choice",
            "text": "ask person@example.com",
            "options": ["fan", "lamp"],
            "state": {"temperature": 22, "household_history": "private family note"},
            "policy": {
                "allow_cloud": True,
                "network": True,
                "privacy": "public",
                "budget_usd": 0.02,
                "latency_ms": 500,
            },
        }
        self.assertEqual(app.decide("a", request)["value"], "lamp")
        self.assertEqual(cloud.requests[0]["state"], {"temperature": 22})
        self.assertNotIn("person@example.com", cloud.requests[0]["text"])

    def test_local_model_calibration_changes_abstention_after_activation(self):
        app = IntelligenceService(self.store, local=OverconfidentTeacher())
        rows = [
            {"text": "dark room", "label": "quiet"},
            {"text": "dark morning", "label": "bright"},
            {"text": "sun evening", "label": "quiet"},
            {"text": "sun room", "label": "bright"},
        ]
        req = {
            "method": "calibrate_local",
            "labels": ["quiet", "bright"],
            "validation": rows,
        }
        try:
            result = app.fit("scope", req)
        except ValueError as exc:
            self.fail(f"local calibration rejected labeled examples: {exc}")
        self.assertLess(result["calibration"]["nll_after"], result["calibration"]["nll_before"])
        q = {"text": "dark afternoon", "kind": "choice", "options": req["labels"]}
        self.assertEqual(app.decide("scope", q)["value"], "quiet")
        app.activate("scope", result["version"])
        calibrated = app.decide("scope", q)
        self.assertTrue(calibrated["abstained"])
        self.assertEqual(calibrated["calibration_version"], result["version"])

    def test_distilled_student_keeps_serving_teacher_task_offline(self):
        app = IntelligenceService(self.store, local=OverconfidentTeacher())
        req = {
            "method": "distill_local",
            "labels": ["quiet", "bright"],
            "unlabeled": [
                {"text": "dark room"},
                {"text": "dark night"},
                {"text": "sun room"},
                {"text": "sun noon"},
            ],
            "validation": [
                {"text": "dark evening", "label": "quiet"},
                {"text": "sun morning", "label": "bright"},
            ],
        }
        try:
            result = app.fit("a", req)
        except ValueError as exc:
            self.fail(f"local distillation rejected unlabeled training split: {exc}")
        self.assertEqual(result["teacher"]["model"], "fixture/1")
        app.activate("a", result["version"])
        student = IntelligenceService(self.store)
        outcome = student.decide("a", {"kind": "choice", "options": req["labels"], "text": "dark curtains"})
        self.assertEqual(outcome["value"], "quiet")
        self.assertEqual(outcome["model"], result["version"])

    def test_acoustic_event_keeps_signal_context_and_suppresses_silence(self):
        clip = [0.5 * math.sin(2 * math.pi * 300 * i / 16000) for i in range(6000)]
        event = self.app.audio_event(
            "a",
            clip,
            16000,
            ["sound", "silence"],
            room="hall",
            context={"quiet_hours": True},
        )
        self.assertEqual(event["label"], "sound")
        self.assertEqual(event["handling"], "defer")
        quiet = self.app.audio_event("a", [0.0] * 1000, 16000, ["sound", "silence"])
        self.assertEqual(quiet["label"], "silence")
        self.assertEqual(quiet["handling"], "ignore")

    def test_observations_anchor_scoped_last_seen_and_device_resolution(self):
        app = IntelligenceService(self.store, vision=Grounder())
        result = app.observe("a", b"camera frame", "kitchen")
        self.assertEqual(len(result["objects"]), 1)
        self.assertEqual(app.last_seen("a", "red mug")["room"], "kitchen")
        self.assertIsNone(app.last_seen("b", "red mug"))
        devices = [
            {
                "id": "l1",
                "name": "lamp",
                "room": "kitchen",
                "bbox": [0.1, 0.3, 0.2, 0.4],
            },
            {
                "id": "l2",
                "name": "lamp",
                "room": "kitchen",
                "bbox": [0.7, 0.8, 0.9, 0.95],
            },
        ]
        self.assertEqual(
            app.resolve("a", "lamp near red mug", devices, room="kitchen")["device_id"],
            "l1",
        )
        self.assertIsNone(app.resolve("a", "lamp", devices, room="kitchen")["device_id"])

    def test_voice_continuation_entities_and_interrupt_discards_queued_audio(self):
        app = IntelligenceService(self.store, speech=VoiceEngine())

        def call(action, **params):
            return app.voice("a", "session", dict(action=action, **params))

        self.assertEqual(call("start", room="hall", entities=["kitchen lamp"])["status"], "listening")
        call("audio", pcm=base64.b64encode(b"\x10\x00" * 800).decode(), sample_rate=16000)
        call("move", room="kitchen")
        turn = call("end")
        self.assertEqual(turn["entities"], ["kitchen lamp"])
        self.assertEqual(turn["room"], "kitchen")
        call("say", text="okay")
        chunk = call("pull", wait_ms=1000)
        self.assertTrue(base64.b64decode(chunk["pcm"]))
        call("interrupt")
        self.assertFalse(call("pull")["pcm"])

    def test_stale_worker_cannot_feed_a_replaced_stream(self):
        first = IntelligenceService(self.store, speech=VoiceEngine())
        second = IntelligenceService(self.store, speech=VoiceEngine())
        first.voice("a", "mic", {"action": "start", "room": "hall"})
        newer = second.voice("a", "mic", {"action": "start", "room": "study"})
        with self.assertRaises(ValueError):
            first.voice("a", "mic", {"action": "audio", "pcm": "AAA=", "sample_rate": 16000})
        self.assertEqual(second.voice("a", "mic", {"action": "state"})["revision"], newer["revision"])

    def test_last_seen_retains_checkpoint_identity_across_service_restart(self):
        app = IntelligenceService(self.store, vision=Grounder())
        app.observe("a", b"frame", "kitchen")
        seen = IntelligenceService(self.store).last_seen("a", "red mug")
        self.assertEqual(seen.get("provenance"), Grounder.provenance)

    def test_abandoned_voice_session_expires_and_requires_fresh_input(self):
        app = IntelligenceService(self.store, speech=VoiceEngine())
        with patch("time.time", return_value=1000):
            app.voice("a", "mic", {"action": "start", "room": "hall"})
        with patch("time.time", return_value=1500):
            self.assertEqual(app.voice("a", "mic", {"action": "state"})["status"], "expired")
            with self.assertRaises(ValueError):
                app.voice("a", "mic", {"action": "end"})
