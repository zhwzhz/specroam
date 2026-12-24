from pathlib import Path
from grpc_tools import protoc
root = Path(__file__).resolve().parents[1]
out = root / "sdks/python/src/specroam"
out.mkdir(parents=True,exist_ok=True)
if protoc.main(["protoc","-I"+str(root/"contracts"),"--python_out="+str(out),
                "--grpc_python_out="+str(out),str(root/"contracts/runner.proto")]):
    raise SystemExit("protoc failed")
path=out/"runner_pb2_grpc.py"
path.write_text(path.read_text("utf8").replace("import runner_pb2 as","from . import runner_pb2 as"),encoding="utf8")
