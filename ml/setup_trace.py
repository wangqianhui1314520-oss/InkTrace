"""Install the unmodified CC BY-SA 4.0 GPTTrace video v8 weights and credits."""

import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import sys
from urllib.request import Request, urlopen


HERE = Path(__file__).resolve().parent
PYTHON = Path(os.environ["LOCALAPPDATA"]) / "InkTrace" / "mars" / "venv" / "Scripts" / "python.exe"
REVISION = "871aa986c6df888d35b6e7747d3d6b5eeac65226"
CREDITS_SHA256 = "83b3e343d98512b7dd0f38e7a1a5bcc439acab12b79c59780a8034d7cb6f00de"
BLOCK = 16 * 1024**2
DML_WHEEL = (
    "https://files.pythonhosted.org/packages/88/ea/33814eb0ec96775eda4c1d30b0d86e91d7d2cd0d84c66d3915aef0e06fa3/"
    "onnxruntime_directml-1.24.4-cp312-cp312-win_amd64.whl"
    "#sha256=f2ecb68b7b7b259d2ef3112ae760149f9b5a1e7c0fbb73d539da6250a648a614"
)


def enable_directml(directory, flag):
    if not (directory / "onnxruntime_directml-1.24.4.dist-info" / "METADATA").is_file():
        subprocess.run([
            PYTHON, "-I", "-B", "-m", "pip", "--isolated", "install",
            "--disable-pip-version-check", "--no-cache-dir", "--no-compile",
            "--no-deps", "--only-binary=:all:", "--target", directory, DML_WHEEL,
        ], check=True, env={**os.environ, "TEMP": str(directory.parent), "TMP": str(directory.parent)})
    sys.path.insert(0, str(directory))
    import onnxruntime as runtime
    if "DmlExecutionProvider" not in runtime.get_available_providers():
        raise RuntimeError("DirectML provider missing")
    flag.touch()


def install_credits(root, url):
    path = root / "ATTRIBUTION.md"
    if path.is_file() and hashlib.sha256(path.read_bytes()).hexdigest() == CREDITS_SHA256:
        return
    request = Request(url + "ATTRIBUTION.md?download=true", headers={"User-Agent": "InkTrace/1.0"})
    with urlopen(request, timeout=60) as response:
        data = response.read(24558)
    if hashlib.sha256(data).hexdigest() != CREDITS_SHA256:
        raise ValueError("Unexpected attribution file")
    path.write_bytes(data)


def download(url, path, size, verify):
    # Retain complete ranges across interrupted installs. Publish only after full SHA-256.
    ranges = path.parent / REVISION
    ranges.mkdir(exist_ok=True)

    def fetch(start):
        end = min(start + BLOCK, size) - 1
        part = ranges / str(start)
        if part.is_file() and part.stat().st_size == end - start + 1:
            return part
        request = Request(url, headers={"Range": f"bytes={start}-{end}"})
        with urlopen(request, timeout=90) as response:
            if response.status != 206 or response.headers.get("Content-Range") != f"bytes {start}-{end}/{size}":
                raise ValueError("Unexpected download range")
            data = response.read(end - start + 1)
        if len(data) != end - start + 1:
            raise OSError("Download interrupted; run setup again to resume")
        part.write_bytes(data)
        return part

    pending = path.with_suffix(".onnx.pending")
    with ThreadPoolExecutor(max_workers=6) as pool, pending.open("wb") as output:
        for part in pool.map(fetch, range(0, size, BLOCK)):
            with part.open("rb") as source:
                shutil.copyfileobj(source, output)
            print(f"GPTTrace v8: {output.tell() / size:.1%}", flush=True)
    valid = verify(pending)
    for start in range(0, size, BLOCK):
        (ranges / str(start)).unlink()
    ranges.rmdir()
    if not valid:
        pending.unlink()
        raise ValueError("Invalid GPTTrace SHA-256")
    pending.replace(path)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--mirror", action="store_true", help="Use hf-mirror.com for model and attribution")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--directml", action="store_true", help="Install and enable optional NVIDIA DirectML")
    mode.add_argument("--cpu", action="store_true", help="Disable DirectML without removing its files")
    args = parser.parse_args()
    if not PYTHON.is_file():
        parser.error("Set up the shared Python environment first: py -3.12 -I -B ml/setup_mars.py")
    if Path(sys.executable) != PYTHON:
        return subprocess.call([PYTHON, "-I", "-B", __file__, *sys.argv[1:]])
    # Import the installed runtime's model contract, never code from a model repository.
    sys.path.insert(0, str(HERE))
    from trace_local import DML_DIR, DML_FLAG, MODEL, MODEL_BYTES, verify

    host = "hf-mirror.com" if args.mirror else "huggingface.co"
    base = f"https://{host}/nakas/gpttrace-video-v8/resolve/{REVISION}/"
    MODEL.parent.mkdir(exist_ok=True, parents=True)
    install_credits(MODEL.parent, base)
    if not verify(MODEL):
        download(base + "onnx/" + MODEL.name, MODEL, MODEL_BYTES, verify)
    if args.directml:
        enable_directml(DML_DIR, DML_FLAG)
    elif args.cpu:
        DML_FLAG.unlink(missing_ok=True)
    return subprocess.call([PYTHON, "-I", "-B", HERE / "trace_local.py", "--check"])


if __name__ == "__main__":
    sys.exit(main())
