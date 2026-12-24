"""Build the local wheel using the same interpreter as the development SDK."""
from pathlib import Path
import os
from setuptools import build_meta

root = Path(__file__).resolve().parents[1]
out = root / "build"
out.mkdir(exist_ok=True)
os.chdir(root / "sdks/python")
print(build_meta.build_wheel(str(out)))
