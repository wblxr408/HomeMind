"""Chunked PCM voice sessions with scoped transcripts and cancellable playback."""

from array import array
import base64
import binascii
import queue
import sys
import threading
import time
import uuid
from pathlib import Path

from core.platform.store import ConflictError
from .contracts import ProviderUnavailable, checkpoint_info, names, number, string


class SherpaSpeech:
    name = "sherpa-onnx"

    def __init__(self, asr, tts):
        self.asr_config, self.tts_config = asr, tts
        self.provenance = checkpoint_info(
            "sherpa-onnx", asr.get("encoder", "unconfigured")
        )
        self.provenance["voice"] = Path(tts.get("model", "unconfigured")).name
        self.recognizer = self.tts = None
        self.load_lock = threading.Lock()
        self.tts_lock = threading.Lock()

    def start(self):
        try:
            import sherpa_onnx as sherpa

            with self.load_lock:
                if self.recognizer is None:
                    self.recognizer = sherpa.OnlineRecognizer.from_transducer(
                        **self.asr_config
                    )
            return self.recognizer.create_stream()
        except Exception as exc:
            raise ProviderUnavailable(
                f"Sherpa ASR unavailable ({type(exc).__name__})"
            ) from exc

    def feed(self, stream, pcm, rate, final=False):
        try:
            import numpy as np

            if len(pcm):
                stream.accept_waveform(rate, np.asarray(pcm, dtype=np.float32))
            if final:
                stream.accept_waveform(rate, np.zeros(rate // 2, dtype=np.float32))
                stream.input_finished()
            while self.recognizer.is_ready(stream):
                self.recognizer.decode_stream(stream)
            return self.recognizer.get_result(stream).strip()
        except Exception as exc:
            raise ProviderUnavailable(
                f"Sherpa ASR decoding failed ({type(exc).__name__})"
            ) from exc

    def stream_synthesize(self, text, cancel, emit):
        try:
            import sherpa_onnx as sherpa

            with self.tts_lock:
                if cancel.is_set():
                    return
                if self.tts is None:
                    vits = sherpa.OfflineTtsVitsModelConfig(**self.tts_config)
                    config = sherpa.OfflineTtsConfig(
                        model=sherpa.OfflineTtsModelConfig(vits=vits, num_threads=2)
                    )
                    if not config.validate():
                        raise ValueError("invalid TTS configuration")
                    self.tts = sherpa.OfflineTts(config)
                cfg = sherpa.GenerationConfig()

                def callback(samples, progress):
                    if cancel.is_set():
                        return 0
                    emit(self.tts.sample_rate, samples)
                    return 0 if cancel.is_set() else 1

                audio = self.tts.generate(text, cfg, callback=callback)
                if not cancel.is_set() and not len(audio.samples):
                    raise ProviderUnavailable(
                        "Sherpa produced no speech; verify tokens, lexicon and language"
                    )
        except ProviderUnavailable:
            raise
        except Exception as exc:
            raise ProviderUnavailable(
                f"Sherpa TTS failed ({type(exc).__name__})"
            ) from exc


def encode_pcm(pcm):
    values = array("h", (round(max(-1, min(1, float(s))) * 32767) for s in pcm))
    if sys.byteorder != "little":
        values.byteswap()
    return base64.b64encode(values.tobytes()).decode("ascii")


def decode_pcm(value, rate):
    if not isinstance(value, str) or len(value) > rate * 6:
        raise ValueError("expected a base64 PCM16 chunk up to two seconds")
    try:
        raw = base64.b64decode(value, validate=True)
        if not 2 <= len(raw) <= 4 * rate or len(raw) % 2:
            raise ValueError("invalid PCM16 chunk length")
        pcm = array("h")
        pcm.frombytes(raw)
        if sys.byteorder != "little":
            pcm.byteswap()
        return [v / 32768.0 for v in pcm]
    except (ValueError, binascii.Error) as exc:
        raise ValueError("invalid PCM16 chunk") from exc


class Playback:
    def __init__(self):
        self.cancel = threading.Event()
        self.finished = threading.Event()
        self.chunks = queue.Queue(maxsize=32)
        self.error = None

    def emit(self, rate, samples):
        for start in range(0, len(samples), 2048):
            if self.cancel.is_set():
                return
            item = (int(rate), encode_pcm(samples[start : start + 2048]))
            try:
                self.chunks.put(item, timeout=4)
            except queue.Full:
                self.error = "playback reader stopped"
                self.cancel.set()
                return


class Conversation:
    def __init__(self, store, engine):
        self.store, self.engine = store, engine
        self.streams, self.playbacks = {}, {}
        self.leases = {}
        self.timer = None
        self.lock = threading.RLock()
        self.synthesis_slots = threading.BoundedSemaphore(4)

    def _save(self, scope, sid, state, revision, action):
        doc = self.store.put(scope, "voice_sessions", sid, state, revision)
        if action != "audio":
            self.store.append_event(
                scope,
                "voice." + action,
                {
                    "session_id": sid,
                    "room": state["room"],
                    "status": state["status"],
                    "revision": doc["revision"],
                },
            )
        return {**doc["value"], "revision": doc["revision"], "session_id": sid}

    def _cancel(self, key):
        self.leases.pop(key, None)
        playback = self.playbacks.pop(key, None)
        if playback:
            playback.cancel.set()
        self.streams.pop(key, None)

    def _sweep(self):
        with self.lock:
            self.timer = None
            now = time.time()
            for key, (_, deadline) in list(self.leases.items()):
                if deadline <= now:
                    self._cancel(key)
            self._schedule()

    def _schedule(self):
        if self.leases and self.timer is None:
            soonest = min(deadline for _, deadline in self.leases.values())
            self.timer = threading.Timer(max(0.1, soonest - time.time()), self._sweep)
            self.timer.daemon = True
            self.timer.start()

    def _track(self, key, state):
        self.leases[key] = (state["lease"], state["expires_at"])
        self._schedule()

    def _current(self, scope, sid):
        doc = self.store.get(scope, "voice_sessions", sid)
        if doc is None:
            return None
        state = doc["value"]
        key = (scope, sid)
        if key in self.leases and self.leases[key][0] != state["lease"]:
            self._cancel(key)
        if (
            state["status"] in ("listening", "speaking")
            and state.get("expires_at", 0) <= time.time()
        ):
            expired = {**state, "status": "expired", "lease": uuid.uuid4().hex}
            result = self._save(scope, sid, expired, doc["revision"], "expired")
            self._cancel(key)
            return {"value": expired, "revision": result["revision"]}
        return doc

    def _launch(self, text, playback):
        def run():
            try:
                if hasattr(self.engine, "stream_synthesize"):
                    self.engine.stream_synthesize(text, playback.cancel, playback.emit)
                else:
                    for rate, samples in self.engine.synthesize(text, playback.cancel):
                        if playback.cancel.is_set():
                            break
                        playback.emit(rate, samples)
            except Exception as exc:
                playback.error = (
                    str(exc)
                    if isinstance(exc, ProviderUnavailable)
                    else "speech synthesis failed"
                )
            finally:
                playback.finished.set()
                self.synthesis_slots.release()

        threading.Thread(target=run, name="voice-synthesis", daemon=True).start()

    def voice(self, scope, sid, request):
        sid = string(sid, "session_id", 128)
        action = request.get("action")
        key = (scope, sid)
        if action == "pull":
            return self._pull(scope, sid, request)
        with self.lock:
            doc = self._current(scope, sid)
            revision, state = (doc["revision"], dict(doc["value"])) if doc else (0, {})
            if "lease" in request and request["lease"] != state.get("lease"):
                raise ConflictError("voice session lease changed")
            if (
                "expected_revision" in request
                and request["expected_revision"] != revision
            ):
                raise ConflictError("voice session changed")
            if action == "start":
                if not self.engine:
                    raise ProviderUnavailable("configure a local speech engine")
                if key not in self.streams and len(self.streams) >= 128:
                    raise ProviderUnavailable("too many concurrent voice sessions")
                room = string(
                    request.get("room", state.get("room", "home")), "room", 128
                )
                catalog = names(
                    request.get("entities", state.get("catalog", [])),
                    "entities",
                    maximum=256,
                    minimum=0,
                )
                stream = self.engine.start()
                state.update(
                    status="listening",
                    room=room,
                    catalog=catalog,
                    entities=[],
                    transcript="",
                    lease=uuid.uuid4().hex,
                    expires_at=time.time() + 180,
                    provider=self.engine.name,
                    provenance=getattr(self.engine, "provenance", {}),
                    sample_rate=None,
                    seconds=0,
                )
                result = self._save(scope, sid, state, revision, action)
                self._cancel(key)
                self.streams[key] = stream
                self._track(key, state)
                return result
            if not state:
                raise KeyError("unknown voice session")
            if action == "state":
                return {**state, "revision": revision, "session_id": sid}
            if action == "move":
                state["room"] = string(request.get("room"), "room", 128)
            elif action == "interrupt":
                state.update(status="interrupted", lease=uuid.uuid4().hex)
                result = self._save(scope, sid, state, revision, action)
                self._cancel(key)
                return result
            elif action in ("audio", "end"):
                if state["status"] != "listening" or key not in self.streams:
                    raise ConflictError("start a new input turn")
                rate = request.get("sample_rate", state.get("sample_rate") or 16000)
                if (
                    type(rate) is not int
                    or not 8000 <= rate <= 48000
                    or state.get("sample_rate") not in (None, rate)
                ):
                    raise ValueError("invalid or changed input sample rate")
                pcm = decode_pcm(request.get("pcm"), rate) if action == "audio" else []
                seconds = state["seconds"] + len(pcm) / rate
                if seconds > 120:
                    raise ValueError("maximum turn duration exceeded")
                transcript = self.engine.feed(
                    self.streams[key], pcm, rate, final=action == "end"
                )
                state.update(seconds=seconds, sample_rate=rate, transcript=transcript)
                if action == "end":
                    state.update(
                        status="ready",
                        entities=[
                            x
                            for x in state["catalog"]
                            if x.casefold() in transcript.casefold()
                        ],
                    )
                    self.streams.pop(key)
                    self.leases.pop(key, None)
            elif action == "say":
                if not self.engine:
                    raise ProviderUnavailable("configure a local speech engine")
                text = string(request.get("text"), "utterance", 1200)
                if len(self.playbacks) >= 128 or not self.synthesis_slots.acquire(
                    blocking=False
                ):
                    raise ProviderUnavailable("speech output capacity reached")
                state.update(
                    status="speaking",
                    lease=uuid.uuid4().hex,
                    expires_at=time.time() + 180,
                )
                try:
                    result = self._save(scope, sid, state, revision, action)
                except BaseException:
                    self.synthesis_slots.release()
                    raise
                self._cancel(key)
                playback = self.playbacks[key] = Playback()
                self._track(key, state)
                self._launch(text, playback)
                return result
            else:
                raise ValueError("unknown voice action")
            return self._save(scope, sid, state, revision, action)

    def _pull(self, scope, sid, request):
        key = (scope, sid)
        wait = number(request.get("wait_ms", 0), 0, 2000, "wait_ms") / 1000
        with self.lock:
            doc = self._current(scope, sid)
            if not doc:
                raise KeyError("unknown voice session")
            state = doc["value"]
            if "lease" in request and request["lease"] != state["lease"]:
                raise ConflictError("voice session lease changed")
            playback = self.playbacks.get(key)
        output = {"pcm": "", "sample_rate": None, "done": True, "lease": state["lease"]}
        if playback is None:
            return output
        try:
            rate, pcm = playback.chunks.get(
                timeout=wait if not playback.finished.is_set() else 0
            )
        except queue.Empty:
            rate, pcm = None, ""
        with self.lock:
            current = self._current(scope, sid)
            if (
                self.playbacks.get(key) is not playback
                or current["value"]["lease"] != state["lease"]
            ):
                return output
            done = playback.finished.is_set() and playback.chunks.empty()
            if done:
                self.playbacks.pop(key, None)
                self.leases.pop(key, None)
                updated = {
                    **current["value"],
                    "status": "interrupted" if playback.error else "ready",
                }
                self._save(scope, sid, updated, current["revision"], "playback_end")
                if playback.error:
                    raise ProviderUnavailable(playback.error)
            return {**output, "pcm": pcm, "sample_rate": rate, "done": done}
