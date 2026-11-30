import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from core.platform.access import Principal
from core.platform.chat_model import ChatModel
from core.platform.store import Store


@pytest.fixture
def household(tmp_path):
    store = Store(tmp_path / "home.db")
    user = Principal("family", "mei", "member", ("light.desk",))
    devices = [
        {"id": "light.desk", "name": "书桌灯", "room": "书房", "state": {"status": "关"}},
        {"id": "light.vault", "name": "储藏间设备", "state": {"secret": "private"}},
    ]
    yield store, user, devices
    store.close()


@pytest.fixture
def endpoint():
    calls = []
    replies = []

    class Model(BaseHTTPRequestHandler):
        def do_POST(self):
            if (
                self.path != "/v1/chat/completions"
                or self.headers.get("Authorization") != "Bearer fixture"
            ):
                self.send_error(404)
                return
            calls.append(json.loads(self.rfile.read(int(self.headers["Content-Length"]))))
            reply = replies.pop(0)
            self.send_response(200)
            self.end_headers()
            self.wfile.write(
                json.dumps(
                    {"model": "fixture-1", "choices": [{"finish_reason": "stop", "message": reply}]}
                ).encode()
            )

    server = ThreadingHTTPServer(("127.0.0.1", 0), Model)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{server.server_port}/v1/chat/completions", calls, replies
    finally:
        server.shutdown()
        server.server_close()
        thread.join()


def chat(content, **extra):
    return {"role": "assistant", "content": json.dumps(content, ensure_ascii=False), **extra}


def test_wire_plan_preserves_local_member_context_and_returns_validated_proposal(
    household, endpoint
):
    store, user, devices = household
    url, calls, replies = endpoint
    replies.append(chat({"kind": "device", "device": "light.desk", "desired": {"brightness": 34}}))
    planner = ChatModel(store, endpoint=url, model="fixture-1", token="fixture")
    result = planner.plan(
        user, "看书时光线太刺眼", devices, [{"key": "阅读亮度", "value": 34}], {"network": False}
    )
    assert result.get("desired") == {"brightness": 34}
    assert result["device"] == "light.desk" and result["provider"] == "openai-compatible-local"
    question = json.loads(calls[0]["messages"][-1]["content"])
    assert question["memories"][0]["value"] == 34 and len(question["devices"]) == 1
    assert store.get(user.scope, "tasks", "light.desk") is None
    assert store.events(user.scope)[-1]["id"] == result["evidence"]["event_id"]


@pytest.mark.parametrize(
    "bad",
    [
        None,
        chat({"kind": "device", "device": "light.vault", "desired": {"status": "开"}}),
        chat({"kind": "device", "device": "light.desk", "desired": {"brightness": 101}}),
        chat(
            {"kind": "reply", "message": "完成"},
            tool_calls=[{"type": "function", "function": {"name": "arbitrary"}}],
        ),
    ],
)
def test_unvalidatable_model_plan_never_yields_an_effect(household, endpoint, bad):
    store, user, devices = household
    url, calls, replies = endpoint
    replies.append(bad)
    result = ChatModel(store, endpoint=url, model="fixture-1", token="fixture").plan(
        user, "请帮忙", devices, [], {}
    )
    assert result["evidence"]["reason"] == "invalid_model_output"
    assert result["kind"] == "clarify" and "desired" not in result


def test_remote_consent_budget_and_minimal_egress(household):
    store, user, devices = household
    bodies = []

    def receive(endpoint, body, headers, timeout):
        bodies.append(body)
        return {
            "model": "remote",
            "choices": [
                {
                    "finish_reason": "stop",
                    "message": chat({"kind": "reply", "message": "可以调整阅读照明。"}),
                }
            ],
        }

    planner = ChatModel(
        store,
        endpoint="https://example.invalid/v1/chat/completions",
        model="remote",
        token="fixture",
        cost_ceiling_usd=0.02,
        transport=receive,
    )
    text = "书桌灯太亮，联系 test@example.com"
    mem = [{"key": "locker", "value": "secret-phrase"}]
    policy = {
        "network": True,
        "allow_cloud": True,
        "privacy": "public",
        "budget_usd": 0.01,
        "latency_ms": 2000,
    }
    blocked = planner.plan(user, text, devices, mem, policy)
    assert blocked["kind"] == "clarify" and not bodies
    for overrides in ({"network": False}, {"allow_cloud": False}, {"privacy": "private"}):
        planner.plan(user, text, devices, mem, {**policy, "budget_usd": 1, **overrides})
    assert not bodies
    result = planner.plan(user, text, devices, mem, {**policy, "budget_usd": 0.02})
    assert result["kind"] == "reply" and len(bodies) == 1
    sent = json.dumps(bodies[0], ensure_ascii=False)
    assert all(
        secret not in sent
        for secret in [
            "secret-phrase",
            "test@example.com",
            "light.desk",
            "light.vault",
            "储藏间设备",
        ]
    )
    assert result["provider"] == "openai-compatible-remote"
