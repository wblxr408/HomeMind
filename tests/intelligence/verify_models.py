"""Run one real inference acceptance task with explicitly provisioned models.

From the repository root, run: python -m tests.intelligence.verify_models ...
If an unrelated installed tests package shadows tests/, use the commands in
docs/INTELLIGENCE_SOURCES.md. No network or automatic model downloads.
"""

import argparse
import base64
import json
import wave
from pathlib import Path

from core.intelligence import IntelligenceService
from core.platform.store import Store


def check_voice(app, unused):
    def call(action, **kwargs):
        return app.voice("acceptance", "satellite", {"action": action, **kwargs})

    call("start", room="hall", entities=["kitchen", "lamp"])
    call("interrupt")
    call("say", text="Turn on the kitchen lamp.")
    audio = bytearray()
    while True:
        result = call("pull", wait_ms=2000)
        audio.extend(base64.b64decode(result["pcm"]))
        if result["pcm"]:
            rate = result["sample_rate"]
        if result["done"]:
            break
    assert len(audio) > 8000, "no usable synthesized utterance"
    call("start", room="hall")
    for offset in range(0, len(audio), 4800):
        chunk = base64.b64encode(audio[offset : offset + 4800]).decode()
        call("audio", pcm=chunk, sample_rate=rate)
    call("move", room="kitchen")
    turn = call("end")
    assert turn["entities"] == ["kitchen", "lamp"], turn
    assert turn["room"] == "kitchen"
    call("say", text="The kitchen lamp is ready.")
    while True:
        first = call("pull", wait_ms=2000)
        if first["pcm"]:
            break
        assert not first["done"], "no response audio"
    call("interrupt")
    assert not call("pull")["pcm"], "stale audio after interruption"
    return {
        "transcript": turn["transcript"],
        "entities": turn["entities"],
        "sample_rate": rate,
        "synthesized_frames": len(audio) // 2,
        "response_bytes": len(base64.b64decode(first["pcm"])),
    }


def check_audio(app, path):
    from array import array

    with wave.open(str(path)) as f:
        assert f.getnchannels() == 1 and f.getsampwidth() == 2
        rate = f.getframerate()
        pcm = [v / 32768 for v in array("h", f.readframes(f.getnframes()))]
    result = app.audio_event(
        "acceptance",
        pcm,
        rate,
        ["human speech", "a dog barking", "rain falling"],
        room="study",
        context={"quiet_hours": True},
    )
    assert result["provider"] == "laion-clap" and result["label"] == "human speech", (
        result
    )
    assert result["handling"] == "defer"
    return result


def check_vision(app, path):
    frame = app.observe(
        "acceptance", path.read_bytes(), "living room", mime="image/png"
    )
    cats = [obj for obj in frame["objects"] if "cat" in obj["name"].casefold()]
    assert cats, frame
    record = app.last_seen("acceptance", cats[0]["name"])
    assert record["room"] == "living room" and record["event_id"] == frame["event_id"]
    return frame


def check_decision(app, unused):
    request = {
        "kind": "choice",
        "text": "The room is dark. Please turn on the light.",
        "instructions": "Which household device is being requested?",
        "options": ["lamp", "fan", "speaker"],
        "descriptions": {
            "lamp": "A light fixture for illumination",
            "fan": "A cooling fan",
            "speaker": "A device for playing music",
        },
        "policy": {"threshold": 0.5, "latency_ms": 120000},
    }
    result = app.decide("acceptance", request)
    assert result["provider"] == "laya" and result["value"] == "lamp", result
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    checks = {
        "voice": check_voice,
        "audio": check_audio,
        "vision": check_vision,
        "decision": check_decision,
    }
    parser.add_argument("check", choices=checks)
    parser.add_argument("--input", type=Path)
    args = parser.parse_args()
    if args.check in ("audio", "vision") and not args.input:
        parser.error("this task requires --input")
    store = Store(":memory:")
    try:
        print(
            json.dumps(
                checks[args.check](IntelligenceService(store), args.input),
                ensure_ascii=False,
            )
        )
    finally:
        store.close()
