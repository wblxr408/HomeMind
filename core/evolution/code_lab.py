"""Isolated candidate workspaces, independent scoring and scope-bound releases."""
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
from uuid import uuid4

from . import worker
from .common import ProviderUnavailable, context_data, encode
from .search import measure, partitions


class ExpressionRunner:
    backend = "expression-vm:v1"

    def run(self, source, contexts):
        # A new workspace contains only the program and its inputs. Code has no filesystem opcode.
        with tempfile.TemporaryDirectory(prefix="homemind-candidate-") as tmp:
            workspace = Path(tmp)
            program = workspace / "candidate.expr"
            program.write_text(source, encoding="utf-8")
            return worker.execute(program.read_text(encoding="utf-8"), contexts)


class DockerRunner:
    def __init__(self, image="python:3.11-alpine", timeout=8):
        if not isinstance(image, str) or not image or image.startswith("-") or not 1 <= timeout <= 30:
            raise ValueError("Invalid trusted sandbox configuration")
        self.image = image
        self.timeout = int(timeout)
        self.backend = "docker:" + image

    def run(self, source, contexts):
        worker.compile_rule(source)
        ident = "homemind-trial-" + uuid4().hex
        with tempfile.TemporaryDirectory(prefix="homemind-candidate-") as tmp:
            folder = Path(tmp)
            shutil.copyfile(worker.__file__, folder / "worker.py")
            (folder / "task.json").write_text(encode({"source": source, "contexts": contexts}), encoding="utf-8")
            # Bind individual readable files: the private host directory keeps its 0700 mode.
            for filename in ("worker.py", "task.json"):
                (folder / filename).chmod(0o644)
            command = ["docker", "run", "--rm", "--pull", "never", "--name", ident,
                       "--network", "none", "--read-only", "--cap-drop", "ALL", "--pids-limit", "16",
                       "--security-opt", "no-new-privileges", "--memory", "64m", "--memory-swap", "64m",
                       "--cpus", "0.5", "--user", "65534:65534", "--log-driver", "none",
                       "--mount", f"type=bind,source={folder / 'worker.py'},target=/tmp/worker.py,readonly",
                       "--mount", f"type=bind,source={folder / 'task.json'},target=/tmp/task.json,readonly",
                       "--entrypoint", "timeout", self.image, "-s", "KILL", str(self.timeout),
                       "python", "-I", "-B", "/tmp/worker.py", "/tmp/task.json"]
            try:
                result = subprocess.run(command, capture_output=True, timeout=self.timeout + 10, check=False)
            except subprocess.TimeoutExpired as exc:
                try:
                    subprocess.run(["docker", "rm", "-f", ident], capture_output=True, timeout=5)
                except (OSError, subprocess.TimeoutExpired):
                    pass  # In-container deadline also expires if the client goes away.
                raise ProviderUnavailable("Container exceeded candidate evaluation deadline") from exc
            except OSError as exc:
                raise ProviderUnavailable("Docker CLI is unavailable") from exc
            if result.returncode:
                reason = result.stderr.decode("utf-8", "replace").strip()[:400]
                raise ProviderUnavailable(f"Sandbox cannot return predictions ({result.returncode}): {reason}")
            try:
                values = json.loads(result.stdout)
            except (ValueError, UnicodeError) as exc:
                raise ProviderUnavailable("Sandbox returned invalid JSON") from exc
            if not isinstance(values, list) or len(values) != len(contexts) or any(
                    not isinstance(v, str) or len(v) > 160 for v in values):
                raise ProviderUnavailable("Sandbox output does not match the evaluation batch")
            return values


class CodeLab:
    def __init__(self, registry, runner=None):
        self.registry = registry
        self.runner = runner or ExpressionRunner()

    def evaluate(self, scope, source, seed, development, heldout):
        development, heldout = partitions(development, heldout)
        active = self.registry.active(scope, "reminder-code") or {}
        parent = active.get("candidate_id")
        if parent:
            seed = self.registry.candidate(scope, parent)["artifact"]
        def run(program, rows):
            contexts = [r["context"] for r in rows]
            outputs = self.runner.run(program, contexts)
            return dict(zip((encode(ctx) for ctx in contexts), outputs, strict=True))
        dev = run(source, development)
        val = measure(lambda ctx: dev[encode(ctx)], development)
        baseline = run(seed, heldout)
        candidate = run(source, heldout)
        return self.registry.record(scope, "reminder-code", source, parent, heldout,
                                    lambda ctx: baseline[encode(ctx)], lambda ctx: candidate[encode(ctx)],
                                    provider=self.runner.backend, validation=val)

    def decide(self, scope, context, actions):
        return self.decide_report(self.registry.active_candidate(scope, "reminder-code"), context, actions)

    def decide_report(self, report, context, actions):
        if report["provider"] != self.runner.backend:
            raise ValueError("The active runner differs from the evaluated runner")
        action, = self.runner.run(report["artifact"], [context_data(context)])
        if action not in actions:
            raise ValueError("Candidate selected an unavailable action")
        return action

