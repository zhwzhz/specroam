"""Download pinned, public Windows CPU runtime and Qwen3-VL weights to this project only."""
from concurrent.futures import ThreadPoolExecutor, as_completed
from hashlib import file_digest
from pathlib import Path
from time import sleep
from urllib.request import Request, urlopen
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1] / ".local" / "vlm"
ROOT.mkdir(parents=True, exist_ok=True)
RUNTIME = "llama-b13665-bin-win-cpu-x64.zip"
MODEL = "Qwen3VL-2B-Instruct-Q4_K_M.gguf"
PROJECTOR = "mmproj-Qwen3VL-2B-Instruct-F16.gguf"
ARTIFACTS = {
    MODEL: (1107409952, "089d75c52f4b7ffc56ba998ffc50aae89fcafc755f9e7208aacca281dca6c2ae"),
    PROJECTOR: (819394848, "c3d5afbef5287953acd57b4043d2269456e5761a4eaccb3b71b062996970aea5"),
    RUNTIME: (27763191, "9a0ff002897762f7b34addbd3db21062c21d794197024d5fc8156325374348be"),
}


def digest(path):
    with path.open("rb") as source:
        return file_digest(source, "sha256").hexdigest()


def fetch(name):
    size, expected = ARTIFACTS[name]
    dest = ROOT / name
    if dest.exists():
        if digest(dest) != expected:
            raise SystemExit(f"Unexpected existing artifact {dest}. Check it before reinstalling.")
        print("Verified", name)
        return
    temporary = ROOT / (name + ".download")
    with temporary.open("wb") as output:
        output.truncate(size)
    block = (2 if name == RUNTIME else 8) * 1024**2

    def part(start):
        end = min(start + block, size) - 1
        for attempt in range(8):
            if name == RUNTIME:
                url = "https://github.com/ggml-org/llama.cpp/releases/download/b13665/" + name
            else:
                base = "https://modelscope.cn/models" if attempt < 5 else "https://huggingface.co"
                url = (base + "/Qwen/Qwen3-VL-2B-Instruct-GGUF/resolve/main/" + name
                       + f"?download=true&segment={start}&n={attempt}")
            try:
                request = Request(url, headers={"Range": f"bytes={start}-{end}", "Accept": "application/octet-stream"})
                with urlopen(request, timeout=50) as response:
                    if response.headers.get("Content-Range") != f"bytes {start}-{end}/{size}":
                        raise ValueError("Missing or invalid byte range")
                    data = response.read(end - start + 2)
                    if len(data) != end - start + 1:
                        raise ValueError("Incomplete response")
                with temporary.open("r+b") as output:
                    output.seek(start)
                    output.write(data)
                return
            except (OSError, ValueError):
                if attempt == 7:
                    raise
                sleep(attempt + 1)

    with ThreadPoolExecutor(max_workers=6) as pool:
        tasks = [pool.submit(part, n) for n in range(0, size, block)]
        for index, task in enumerate(as_completed(tasks), 1):
            task.result()
            if index % 8 == 0:
                print(name, index, "/", len(tasks), flush=True)
    if digest(temporary) != expected:
        raise SystemExit(f"SHA-256 mismatch for {name}")
    temporary.rename(dest)
    print("Verified", name)


def main():
    for name in ARTIFACTS:
        fetch(name)
    folder = ROOT / "bin"
    folder.mkdir(exist_ok=True)
    with ZipFile(ROOT / RUNTIME) as archive:
        for name in archive.namelist():
            if name.endswith((".dll", "llama-server.exe", ".txt")) and Path(name).name == name:
                target = folder / name
                data = archive.read(name)
                if not target.exists() or target.read_bytes() != data:
                    target.write_bytes(data)
    if not (folder / "llama-server.exe").is_file():
        raise SystemExit("Missing llama-server.exe")
    print("Local runtime ready in", folder)


if __name__ == "__main__":
    main()
