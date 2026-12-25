"""Install the release artifacts outside the checkout and test them as a consumer."""
import argparse
import base64
import hashlib
from importlib.util import find_spec
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory


ROOT = Path(__file__).resolve().parents[1]
VERSION = json.loads((ROOT / "package.json").read_text("utf8"))["version"]
WIN = os.name == "nt"


def digest(path, algo):
    return hashlib.new(algo, path.read_bytes()).digest()


def example(language, platform):
    readme = (ROOT / "sdks" / language / "README.md").read_text("utf8")
    tag = "python" if language == "python" else "ts"
    code = readme.split(f"```{tag}\n")[1].split("```")[0]
    return code.replace('platform="web"', f'platform="{platform}"').replace(
        "platform: 'web'", f"platform: '{platform}'")


def exercise(folder, language, android, registry):
    folder.mkdir()
    env = {k: v for k, v in os.environ.items() if k not in (
        "NODE_PATH", "PYTHONPATH", "PYTHONHOME", "SPECROAM_ROOT", "SPECROAM_REPORTS",
        "SPECROAM_VISION_PLUGIN", "SPECROAM_INJECT", "SPECROAM_LAYOUT",
    )}
    env["PYTHONUTF8"] = "1"
    env["PIP_DISABLE_PIP_VERSION_CHECK"] = "1"

    def run(*args, capture=False):
        proc = subprocess.run(args, cwd=folder, env=env, text=True, encoding="utf8",
                              stdout=subprocess.PIPE if capture else None, timeout=360)
        if proc.returncode:
            raise RuntimeError(f"{language}: {args[0]} exited {proc.returncode}: {proc.stdout}")
        return proc.stdout

    # A broken local source tree must never be executed by an installed SDK.
    fake = folder / "dist/packages/runtime/server.js"
    fake.parent.mkdir(parents=True)
    fake.write_text("throw Error('unexpected checkout lookup')", encoding="utf8")
    (folder / "fixtures").mkdir()
    (folder / "fixtures/catalog.html").write_text("wrong fixture", encoding="utf8")
    platform = "android" if android else "web"
    if language == "python":
        wheel = ROOT / f"build/specroam-{VERSION}-py3-none-any.whl"
        run(sys.executable, "-m", "venv" if find_spec("venv") else "virtualenv", ".venv")
        python = folder / ".venv" / ("Scripts/python.exe" if WIN else "bin/python")
        install = ("--index-url", "https://pypi.org/simple", "specroam") if registry else (wheel,)
        run(python, "-m", "pip", "install", "--quiet", "--report", "pip.json", *install)
        info = json.loads((folder / "pip.json").read_text("utf8"))
        sdk = next(p for p in info["install"] if p["metadata"]["name"] == "specroam")
        assert sdk["download_info"]["archive_info"]["hashes"]["sha256"] == digest(wheel, "sha256").hex()
        env["PATH"] = os.pathsep.join(p for p in env["PATH"].split(os.pathsep)
                                      if p and not shutil.which("node", path=p))
        assert not shutil.which("node", path=env["PATH"])
        cli = [python, "-m", "specroam"]
        (folder / "sample.py").write_text(example(language, platform), encoding="utf8")
        sample = [python, "sample.py"]
    else:
        tar = ROOT / f"build/specroam-sdk-{VERSION}.tgz"
        (folder / "package.json").write_text('{"name":"consumer","private":true}', encoding="utf8")
        run(shutil.which("npm.cmd" if WIN else "npm"), "install", "--no-audit", "--no-fund",
            "--registry=https://registry.npmjs.org/", "@specroam/sdk" if registry else tar)
        lock = json.loads((folder / "package-lock.json").read_text("utf8"))
        sdk = lock["packages"]["node_modules/@specroam/sdk"]
        assert sdk["integrity"] == "sha512-" + base64.b64encode(digest(tar, "sha512")).decode()
        cli = [folder / "node_modules/.bin" / ("specroam.cmd" if WIN else "specroam")]
        (folder / "sample.ts").write_text(example(language, platform), encoding="utf8")
        run("node", ROOT / "node_modules/typescript/bin/tsc", "--module", "NodeNext",
            "--target", "ES2023", "--strict", "sample.ts")
        sample = ["node", "sample.js"]

    assert run(*cli, "--version", capture=True).strip() == "SpecRoam " + VERSION
    reports = folder / "reports"
    result = run(*sample, capture=True)
    if not ("PASS 299.00" in result and "id:price" in result and platform in result):
        for file in reports.glob("*/result.json"):
            print(json.loads(file.read_text("utf8"))["run"], flush=True)
        raise AssertionError(result)
    assert list(reports.glob("*/regression.yaml")), "Missing verified replay in project reports"
    print(language, platform, "SDK + replay PASS 299.00", flush=True)
    commands = [["demo"]]
    if android:
        shutil.copyfile(ROOT / "examples/flow.cross.yaml", folder / "cross.yaml")
        commands = [["demo", "--android"], ["run", "cross.yaml"]]
    for args in commands:
        outcome = json.loads(run(*cli, *args, capture=True))
        report = reports / outcome["runId"]
        assert outcome["verdict"] == "PASS" and (report / "result.json").exists(), outcome
        if args[0] == "demo":
            assert platform in (report / "regression.yaml").read_text("utf8")
        print(language, *args, "PASS", outcome["runId"], flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--android", action="store_true")
    parser.add_argument("--registry", action="store_true")
    options = parser.parse_args()
    with TemporaryDirectory(prefix="specroam-consumer-") as temp:
        for sdk in ("python", "typescript"):
            exercise(Path(temp) / (sdk + " project"), sdk, options.android, options.registry)
