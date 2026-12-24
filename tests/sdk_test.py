from pathlib import Path
import json
import os
from tempfile import TemporaryDirectory
from unittest.mock import patch
import unittest
from uuid import uuid4
import grpc
from specroam import Plan, Runner

yaml = Path("examples/checkout.yaml").read_text(encoding="utf-8")
web = Plan(yaml_utf8=yaml.replace("platform: android", "platform: web"))
os.environ["SPECROAM_INJECT"] = "none"


class PythonSDK(unittest.TestCase):
    def test_public_namespace(self):
        self.assertEqual(Plan.DESCRIPTOR.full_name, "specroam.v1.Plan")
        self.assertEqual(Runner.__module__, "specroam")

    def test_plan_parity(self):
        with Runner.local() as runner:
            self.assertIn("android", runner.describe().capabilities)
            first = runner.validate(Plan(yaml_utf8=yaml))
            second = runner.validate(Plan(ir_json_utf8=Path("examples/checkout.ir.json").read_bytes()))
            self.assertFalse(first.errors)
            self.assertEqual(first.normalized_ir_json, second.normalized_ir_json)
            self.assertEqual(first.plan_digest, "28c05a21828dc1479c2f81e6c41e65de78e4c1a755b0d04364cb8db7f318ae45")
            with self.assertRaisesRegex(ValueError, "NO_PROOF"):
                runner.submit(Plan(yaml_utf8=yaml.replace("verifiesBy: [compare]", "verifiesBy: []")))

    def test_web_resume_and_reuse(self):
        with Runner.local() as runner:
            key = str(uuid4())
            handle = runner.submit(web, request_id=key)
            stream = handle.watch()
            first = next(stream)
            stream.cancel()
            events = list(handle.watch(first.seq))
            result = handle.assert_passed()
            self.assertEqual([e.seq for e in events], list(range(2, result.last_seq + 1)))
            self.assertEqual(events[-1].kind, "run.finished")
            self.assertEqual(handle.run_id, runner.submit(web, request_id=key).run_id)
            with self.assertRaises(grpc.RpcError) as conflict:
                runner.submit(web, request_id=key, deadline_ms=60000)
            self.assertEqual(conflict.exception.code(), grpc.StatusCode.ALREADY_EXISTS)

    def test_recording_protocol(self):
        with TemporaryDirectory() as reports, patch.dict(os.environ, {
            "SPECROAM_REPORTS": reports, "SPECROAM_LAYOUT": "normal", "SPECROAM_VERIFY_REVISION": ""
        }), Runner.local() as runner:
            self.assertIn("recording-v1", runner.describe().capabilities)
            with self.assertRaisesRegex(ValueError, "INVALID_RECORD_MODE"):
                runner.submit(web, replay_revision="")
            with self.assertRaisesRegex(ValueError, "INVALID_RECORD_MODE"):
                runner.submit(web, record=True, replay_revision=str(uuid4()))
            handle = runner.submit(web, record=True)
            events = list(handle.watch())
            handle.assert_passed()
            event = next(e for e in events if e.kind == "recording.draft")
            draft = json.loads(event.redacted_payload_json)
            self.assertEqual(draft["bindings"]["locate"]["key"], "preview")
            with self.assertRaises(grpc.RpcError) as blocked:
                runner.submit(web, replay_revision=draft["id"])
            self.assertIn("REPLAY_NOT_APPROVED", blocked.exception.details())

    def test_flow_generation_and_execution(self):
        with TemporaryDirectory() as reports, patch.dict(os.environ, {"SPECROAM_REPORTS": reports}), Runner.local() as runner:
            draft = runner.generate('在搜索框输入“测试”，点击搜索，断言结果等于“测试”')
            self.assertEqual(draft.provider, "rules")
            flow = Plan(yaml_utf8=draft.yaml_utf8)
            checked = runner.validate(flow)
            self.assertFalse(checked.errors)
            self.assertEqual(checked.plan_digest, draft.plan_digest)
            result = runner.submit(flow).assert_passed()
            self.assertEqual(result.plan_digest, draft.plan_digest)
            with self.assertRaisesRegex(ValueError, "FLOW_RECORD_MODE"):
                runner.submit(flow, record=True)
            with self.assertRaises(grpc.RpcError) as invalid:
                runner.generate("做一个未知动作")
            self.assertIn("UNRECOGNIZED_CLAUSE", invalid.exception.details())

    def test_requires_local_authorization(self):
        with Runner.local() as runner:
            runner.auth = ()
            with self.assertRaises(grpc.RpcError) as denied:
                runner.describe()
            self.assertEqual(denied.exception.code(), grpc.StatusCode.UNAUTHENTICATED)


if __name__ == "__main__":
    unittest.main(verbosity=2)
