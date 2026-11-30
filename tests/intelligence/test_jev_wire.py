"""Exercise the Jev HTTP envelope with a loopback service and documented primitives."""

from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import threading
import unittest
from unittest.mock import patch

from core.intelligence import IntelligenceService, JevProvider
from core.intelligence.contracts import post_json
from core.platform.store import Store


class JevContract(unittest.TestCase):
    def test_primitives_retain_typed_results_from_http_response(self):
        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_POST(self):
                req = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                question = req["questions"]["decision"]
                kind = question["type"]
                if (
                    self.path != "/v1/systemone"
                    or self.headers["Authorization"] != "Bearer fixture"
                ):
                    self.send_error(403)
                    return
                if kind == "choice":
                    answer = {
                        "type": kind,
                        "choice": "fan",
                        "probabilities": {"fan": 0.9, "lamp": 0.1},
                        "confidence": 0.85,
                    }
                elif kind == "score":
                    # An upstream score can retain more precision than its serialized marginal probabilities.
                    answer = {
                        "type": kind,
                        "score": 1.847,
                        "probabilities": {"0": 0, "1": 0.15, "2": 0.85},
                        "confidence": 0.8,
                    }
                else:
                    answer = {"type": "noul", "noul": 0.03}
                self.send_response(200)
                self.end_headers()
                self.wfile.write(
                    json.dumps(
                        {"model": "wire-fixture", "answers": {"decision": answer}}
                    ).encode()
                )

        server = HTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)

        def transport(url, payload, headers, timeout):
            self.assertEqual(url, "https://api.typesafe.ai/v1/systemone")
            return post_json(
                f"http://127.0.0.1:{server.server_port}/v1/systemone",
                payload,
                headers,
                timeout,
            )

        store = Store(":memory:")
        self.addCleanup(store.close)
        app = IntelligenceService(
            store, cloud=JevProvider("fixture", cost_usd=0.01, latency_ms=1)
        )
        policy = {
            "network": True,
            "allow_cloud": True,
            "privacy": "public",
            "budget_usd": 0.02,
            "latency_ms": 1000,
        }
        with patch("core.intelligence.decision.post_json", transport):
            for kind, options, want in [
                ("bool", ["no", "yes"], False),
                ("choice", ["lamp", "fan"], "fan"),
                ("score", ["low", "medium", "high"], 1.847),
            ]:
                with self.subTest(kind=kind):
                    result = app.decide(
                        "a",
                        {
                            "kind": kind,
                            "text": "which is appropriate?",
                            "options": options,
                            "policy": policy,
                        },
                    )
                    self.assertEqual(result["value"], want)
                    self.assertEqual(result["model"], "wire-fixture")
