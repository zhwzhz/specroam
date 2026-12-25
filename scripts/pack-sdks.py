"""Stage a single precompiled Runner for npm and the Python wheel."""
import json
import os
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory

from setuptools import build_meta


ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "build"
PKG = json.loads((ROOT / "package.json").read_text("utf8"))


def copy(source, target):
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(source, target)


def stage(dest):
    # Keep the dist paths used by the server, wire types and runtime assets.
    # Only compiled files corresponding to current sources are distributed.
    for folder in ("agent", "cli", "compiler", "drivers", "flow", "perception", "recordings", "runtime"):
        for source in (ROOT / "packages" / folder).glob("*.ts"):
            path = Path("dist") / source.relative_to(ROOT).with_suffix(".js")
            copy(ROOT / path, dest / path)
    sdk = "dist/sdks/typescript/src"
    for name in ("index.js", "index.d.ts", "wire.js", "wire.d.ts", "runner.proto"):
        copy(ROOT / sdk / name, dest / sdk / name)
    for path in ("contracts/flow.schema.json", "contracts/plan.schema.json", "fixtures/search.html",
                 "fixtures/catalog.html", "build/checkout.apk", "bin/specroam.cjs", "LICENSE"):
        copy(ROOT / path, dest / path)
    copy(ROOT / "sdks/typescript/README.md", dest / "README.md")
    metadata = {
        "name": "@specroam/sdk",
        "version": PKG["version"],
        "description": "SpecRoam TypeScript SDK with a built-in local Web and Android test runner",
        "homepage": "https://zhwzhz.github.io/specroam/",
        "repository": {"type": "git", "url": "git+https://github.com/zhwzhz/specroam.git"},
        "license": PKG["license"],
        "engines": PKG["engines"],
        "type": "commonjs",
        "main": f"{sdk}/index.js",
        "types": f"{sdk}/index.d.ts",
        "bin": PKG["bin"],
        "dependencies": {k: v for k, v in PKG["dependencies"].items() if k != "lucide-static"},
    }
    (dest / "package.json").write_text(json.dumps(metadata, indent=2) + "\n", encoding="utf8")


def vendor_dependencies(dest):
    # The wheel must run with no npm, network bootstrap or writes to site-packages.
    # Copy complete locked production packages, including licenses and notices.
    lock = json.loads((ROOT / "package-lock.json").read_text("utf8"))
    for path, item in lock["packages"].items():
        if not path or item.get("dev") or item.get("optional") or path == "node_modules/lucide-static":
            continue
        source = ROOT / path
        if not path.startswith("node_modules/") or not source.resolve().is_relative_to(ROOT / "node_modules"):
            raise ValueError(f"Unexpected dependency path {path}")
        if json.loads((source / "package.json").read_text("utf8"))["version"] != item["version"]:
            raise ValueError(f"Version mismatch for {path}, run npm ci first")
        shutil.copytree(source, dest / path, ignore=shutil.ignore_patterns("node_modules", ".bin"))


def pack():
    OUT.mkdir(exist_ok=True)
    with TemporaryDirectory(dir=OUT) as tmp:
        project = Path(tmp)
        for path in ("pyproject.toml", "LICENSE", "README.md"):
            copy(ROOT / "sdks/python" / path, project / path)
        for source in (ROOT / "sdks/python/src/specroam").glob("*.py"):
            copy(source, project / "src/specroam" / source.name)
        runner = project / "src/specroam/_runner"
        stage(runner)
        subprocess.run([os.environ["npm_node_execpath"], os.environ["npm_execpath"], "pack",
                        "--ignore-scripts", "--pack-destination", str(OUT)], cwd=runner, check=True)
        vendor_dependencies(runner)
        try:
            os.chdir(project)
            print(build_meta.build_wheel(str(OUT)))
        finally:
            os.chdir(ROOT)


if __name__ == "__main__":
    pack()
