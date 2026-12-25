"""Check repository links and packaging after npm run pack:sdk. Python 3.11+."""
import json
from pathlib import Path
import re
import tarfile
import tomllib
from urllib.parse import unquote, urlsplit
from zipfile import ZipFile


ROOT = Path(__file__).resolve().parents[1]


def check(ok, message):
    if not ok:
        raise SystemExit(message)


def check_links():
    total = 0
    for doc in sorted(ROOT.glob("*.md")):
        for raw in re.findall(r"\]\(([^)]+)\)", doc.read_text("utf8")):
            link = urlsplit(raw)
            if link.scheme in ("http", "https", "mailto") or raw.startswith("#"):
                continue
            path = (doc.parent / unquote(link.path)).resolve()
            check(not link.scheme and path.is_relative_to(ROOT) and path.is_file(),
                  f"{doc.name} points to a missing or external path: {raw}")
            parts = path.relative_to(ROOT).parts
            check(parts[0] not in ("reports", "build", "dist", ".local", "node_modules"),
                  f"{doc.name} points to a generated file: {raw}")
            # GitHub resolves paths case-sensitively, even for Windows contributors.
            parent = ROOT
            for component in parts:
                check(component in {p.name for p in parent.iterdir()}, f"Wrong case in {raw}")
                parent = parent / component
            total += 1
    print(f"Checked {total} local documentation links")


def check_sdks():
    root = json.loads((ROOT / "package.json").read_text("utf8"))
    version = root["version"]
    license_id = "Apache-2.0"
    license_bytes = (ROOT / "LICENSE").read_bytes()
    python = ROOT / "sdks/python"
    spec = tomllib.loads((python / "pyproject.toml").read_text("utf8"))["project"]
    lock = json.loads((ROOT / "package-lock.json").read_text("utf8"))
    check((python / "LICENSE").read_bytes() == license_bytes, "Python license differs from root")
    check(root.get("bin") == {"specroam": "bin/specroam.cjs"} == lock["packages"][""].get("bin"),
          "SpecRoam CLI and lockfile differ")
    check((ROOT / root["bin"]["specroam"]).is_file(), "Missing SpecRoam CLI")
    for package in (root, spec, lock["packages"][""]):
        check(package["name"] == "specroam", "Unexpected project name")
        check(package["version"] == version and package["license"] == license_id,
              "Package metadata mismatch")
    with ZipFile(ROOT / f"build/specroam-{version}-py3-none-any.whl") as wheel:
        prefix = f"specroam-{version}.dist-info/"
        check(wheel.testzip() is None, "Damaged Python wheel")
        meta = wheel.read(prefix + "METADATA").decode().splitlines()
        check("# SpecRoam · Python SDK" in meta, "Missing Python SDK guide")
        check("Name: specroam" in meta, "Unexpected Python package name")
        check(b"/specroam.v1.Runner/" in wheel.read("specroam/runner_pb2_grpc.py"),
              "Python SDK contains a stale protocol")
        check(f"License-Expression: {license_id}" in meta and f"Version: {version}" in meta,
              "Missing Python metadata")
        check(wheel.read(prefix + "licenses/LICENSE") == license_bytes, "Incorrect license in wheel")
        check(b"def explore(" in wheel.read("specroam/__init__.py"), "Missing Python API")
        check(any(line.startswith("Requires-Dist: nodejs-wheel-binaries") for line in meta),
              "Missing Python Node runtime dependency")
        check("specroam/__main__.py" in wheel.namelist(), "Missing Python CLI")
        bundled = "specroam/_runner/"
        for dep in root["dependencies"].keys() - {"lucide-static"}:
            package = json.loads(wheel.read(f"{bundled}node_modules/{dep}/package.json"))
            check(package["version"] == root["dependencies"][dep], f"Incorrect bundled {dep}")
        required = ["dist/packages/runtime/server.js", "dist/packages/cli/index.js",
                    "contracts/flow.schema.json", "contracts/plan.schema.json",
                    "dist/sdks/typescript/src/runner.proto", "fixtures/search.html",
                    "fixtures/catalog.html", "build/checkout.apk", "bin/specroam.cjs"]
        files = {name: wheel.read(bundled + name) for name in required}
        check(json.loads(wheel.read(bundled + "package.json"))["version"] == version, "Stale Python Runner")
        check_files(wheel.namelist())
    with tarfile.open(ROOT / f"build/specroam-sdk-{version}.tgz") as tar:
        ts = json.load(tar.extractfile("package/package.json"))
        check(tar.extractfile("package/README.md").read() == (ROOT / "sdks/typescript/README.md").read_bytes(),
              "Missing TypeScript SDK guide")
        check(ts["name"] == "@specroam/sdk", "Unexpected TypeScript package name")
        check(ts["version"] == version and ts["license"] == license_id, "Incorrect npm metadata")
        check(tar.extractfile("package/LICENSE").read() == license_bytes, "Incorrect npm license")
        check(ts["bin"] == root["bin"], "Missing npm CLI")
        check(ts["dependencies"] == {k: v for k, v in root["dependencies"].items() if k != "lucide-static"},
              "npm runtime dependencies differ")
        check_files(tar.getnames())
        for path, data in files.items():
            check(tar.extractfile("package/" + path).read() == data == (ROOT / path).read_bytes(),
                  f"SDKs differ from build for {path}")
        check(files["dist/sdks/typescript/src/runner.proto"] == (ROOT / "contracts/runner.proto").read_bytes(),
              "SDK contains a stale protocol")
    print(f"Verified Python and TypeScript SDKs {version} ({license_id})")


def check_files(names):
    for name in names:
        check(not set(name.split("/")).intersection({".local", "reports", ".env", ".npmrc", ".."})
              and not name.endswith((".jks", ".keystore", ".key", ".pem", ".sqlite", ".gguf")),
              f"Unexpected private file in release: {name}")


if __name__ == "__main__":
    check_links()
    check_sdks()
