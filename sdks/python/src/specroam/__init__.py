"""Python SDK for the SpecRoam gRPC runner."""
import json
from pathlib import Path
import re
import subprocess
from uuid import uuid4
import grpc
from . import runner_pb2 as pb
from .runner_pb2_grpc import RunnerStub
from ._runtime import command


class Runner:
    def __init__(self, endpoint: str, token: str):
        if not re.fullmatch(r"127\.0\.0\.1:\d+", endpoint):
            raise ValueError("local endpoints only")
        self.channel = grpc.insecure_channel(endpoint)
        self.stub = RunnerStub(self.channel)
        self.auth = (("authorization", "Bearer " + token),)
        self.child = None

    @classmethod
    def local(cls, root=None):
        args, cwd = command("runtime/server.js", root)
        proc = subprocess.Popen([*args, "--child"],
                                cwd=cwd, stdout=subprocess.PIPE, stdin=subprocess.PIPE, text=True,
                                encoding="utf-8", creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        try:
            line = proc.stdout.readline()
            if not line:
                raise RuntimeError("SpecRoam Runner failed to start. Check the error above.")
            config = json.loads(line)
            runner = cls(**config)
            runner.child = proc
            return runner
        except Exception:
            proc.stdin.close()
            proc.wait(timeout=10)
            proc.stdout.close()
            raise

    def describe(self):
        return self.stub.Describe(pb.Empty(), metadata=self.auth, timeout=10)

    def generate(self, text, *, platform="web", provider="rules"):
        if "generate-v1" not in self.describe().capabilities:
            raise RuntimeError("UNSUPPORTED_GENERATOR")
        request = pb.GenerationRequest(text=text, platform=platform, provider=provider)
        return self.stub.Generate(request, metadata=self.auth, timeout=240)

    def explore(self, goal, *, platform="web", profile="demo-catalog", planner="heuristic", max_steps=10,
                input_value=None, expect=None, request_id=None, deadline_ms=240000, case_id="exploration"):
        spec = dict(version="explore/1", caseId=case_id, goal=goal, platform=platform,
                    profile=profile, planner=planner, maxSteps=max_steps)
        if input_value is not None:
            spec["input"] = input_value
        if expect is not None:
            spec["expect"] = expect
        return self.submit(pb.Plan(ir_json_utf8=json.dumps(spec, ensure_ascii=False).encode("utf-8")),
                           request_id=request_id, deadline_ms=deadline_ms)

    def validate(self, source):
        return self.stub.Validate(source, metadata=self.auth, timeout=10)

    def submit(self, source, *, request_id=None, deadline_ms=120000, record=False, replay_revision=None):
        manifest = self.describe()
        if ("1.0" not in manifest.plan_versions or manifest.registry_version != "fixture-v1"
                or "strict" not in manifest.capabilities):
            raise RuntimeError("UNSUPPORTED_RUNNER")
        if source.replay_revision:
            if replay_revision is not None and replay_revision != source.replay_revision:
                raise ValueError("INVALID_RECORD_MODE")
            replay_revision = source.replay_revision
        record = record or source.record
        if replay_revision is not None and (record or not isinstance(replay_revision, str) or not replay_revision.strip()):
            raise ValueError("INVALID_RECORD_MODE")
        if (record or replay_revision) and "recording-v1" not in manifest.capabilities:
            raise RuntimeError("UNSUPPORTED_RECORDING")
        plan = pb.Plan()
        plan.CopyFrom(source)
        plan.record = record
        plan.replay_revision = replay_revision or ""
        result = self.validate(plan)
        if result.errors:
            raise ValueError(result.errors[0].code, result.errors[0].path)
        normalized = json.loads(result.normalized_ir_json)
        explore = normalized.get("version") == "explore/1"
        if explore and "explore-v1" not in manifest.capabilities:
            raise RuntimeError("UNSUPPORTED_AGENT")
        vision = normalized.get("vision", {})
        enabled = vision.get("enabled", False) and not replay_revision
        if enabled and ("hybrid" not in manifest.capabilities or
                        "vision:" + vision["provider"] not in manifest.capabilities):
            raise RuntimeError("UNSUPPORTED_VISION_PROVIDER")
        req = pb.StartRequest(request_id=request_id or str(uuid4()), plan=plan, mode=pb.EXPLORE if explore else pb.HYBRID if enabled else pb.STRICT,
                              expected_plan_digest=result.plan_digest, baseline_revision="fixture-v1",
                              environment_ref="local", deadline_ms=deadline_ms)
        run = self.stub.Start(req, metadata=self.auth, timeout=10)
        return Handle(self, run.run_id)

    def submit_file(self, path, **options):
        path = Path(path)
        plan = (pb.Plan(ir_json_utf8=path.read_bytes()) if path.suffix == ".json"
                else pb.Plan(yaml_utf8=path.read_text(encoding="utf-8")))
        return self.submit(plan, **options)

    def get(self, run_id):
        return self.stub.Get(pb.RunKey(run_id=run_id), metadata=self.auth, timeout=10)

    def watch(self, run_id, after_seq=0):
        return self.stub.Watch(pb.Cursor(run_id=run_id, after_seq=after_seq), metadata=self.auth, timeout=330)

    def cancel(self, run_id):
        req = pb.CancelRequest(run_id=run_id, request_id=str(uuid4()), reason="client")
        return self.stub.Cancel(req, metadata=self.auth, timeout=10)

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.close()

    def close(self):
        self.channel.close()
        if self.child:
            self.child.stdin.close()
            self.child.wait(timeout=120)
            self.child.stdout.close()
            self.child = None


class Handle:
    def __init__(self, runner, run_id):
        self.runner = runner
        self.run_id = run_id

    def get(self):
        return self.runner.get(self.run_id)

    def watch(self, after_seq=0):
        return self.runner.watch(self.run_id, after_seq)

    def cancel(self):
        return self.runner.cancel(self.run_id)

    def wait(self):
        for _ in self.watch():
            pass
        return self.get()

    def exploration(self):
        """Wait for the final verdict and return (run, report, verified YAML or None)."""
        report = regression_yaml = None
        for event in self.watch():
            if event.kind == "agent.report":
                report = json.loads(event.redacted_payload_json)
            elif event.kind == "agent.export":
                regression_yaml = json.loads(event.redacted_payload_json)["yaml"]
        run = self.get()
        return run, report, regression_yaml if run.verdict == "PASS" else None

    def assert_passed(self):
        result = self.wait()
        if result.verdict != "PASS":
            raise AssertionError(result)
        return result


Plan = pb.Plan
