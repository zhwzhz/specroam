"""Locate the installed Runner independently of the calling project's files."""
import os
from pathlib import Path
import shutil


def command(entry, root=None):
    override = root or os.environ.get("SPECROAM_ROOT")
    package = Path(__file__).resolve().parent
    home = package / "_runner"
    if override:
        home = Path(override).resolve()
    elif package.parts[-4:] == ("sdks", "python", "src", "specroam"):
        # Developer SDK loaded directly by scripts/python.py.
        home = package.parents[3]
    script = home / "dist" / "packages" / entry
    if not script.is_file():
        raise RuntimeError(f"SpecRoam Runner missing at {script}")
    try:
        import nodejs_wheel
    except ModuleNotFoundError:
        node = shutil.which("node")  # Source checkout with development dependencies.
    else:
        binary = "node.exe" if os.name == "nt" else "bin/node"
        node = Path(nodejs_wheel.__file__).parent / binary
    if not node or not Path(node).is_file():
        raise RuntimeError("Missing Node.js 24 runtime. Reinstall specroam with its dependencies.")
    return [str(node), str(script)], home if override else None
