"""Run the same command as the npm SDK without needing a system Node installation."""
import subprocess
import sys
from ._runtime import command


def main():
    args, _ = command("cli/index.js")
    return subprocess.call([*args, *sys.argv[1:]])


if __name__ == "__main__":
    sys.exit(main())
