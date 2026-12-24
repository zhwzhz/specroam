"""Support both normal Python and Windows embeddable Python with an isolated ._pth."""
from pathlib import Path
import sys
import runpy
root = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(root / ".local/py"), str(root / "sdks/python/src")]
sys.argv.pop(0)
runpy.run_path(sys.argv[0], run_name="__main__")
