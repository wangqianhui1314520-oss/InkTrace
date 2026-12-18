"""Install the pinned CPU detector into the current Windows user's local app data."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
from urllib.request import Request, urlopen
import venv


HERE = Path(__file__).resolve().parent
SPEC = json.loads((HERE / "mars.json").read_text("utf-8"))


def verified(path):
    if not path.is_file() or path.stat().st_size != SPEC["size"]:
        return False
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest() == SPEC["sha256"]


def install_model(path, mirror):
    if verified(path):
        print("MARS FP32 already verified.", flush=True)
        return
    host = "hf-mirror.com" if mirror else "huggingface.co"
    url = f"https://{host}/vector-institute/mars/resolve/{SPEC['revision']}/model.onnx"
    partial = path.with_suffix(".onnx.part")
    size = SPEC["size"]
    # Resume interrupted downloads. The runtime never opens the partial file.
    with partial.open("ab") as output:
        while (start := output.tell()) < size:
            end = min(size, start + 64 * 1024**2) - 1
            req = Request(url, headers={"Range": f"bytes={start}-{end}"})
            with urlopen(req, timeout=90) as response:
                expected = f"bytes {start}-{end}/{size}"
                if response.status != 206 or response.headers.get("Content-Range") != expected:
                    raise ValueError("Unexpected download range")
                while output.tell() <= end:
                    chunk = response.read(min(1024**2, end - output.tell() + 1))
                    if not chunk:
                        raise OSError("Download interrupted. Run setup again to resume.")
                    output.write(chunk)
            print(f"Downloading MARS FP32: {output.tell() / size:.1%}", flush=True)
    if not verified(partial):
        partial.unlink()
        raise ValueError("MARS SHA-256 verification failed")
    partial.replace(path)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--mirror", action="store_true", help="Download weights via hf-mirror.com")
    args = parser.parse_args()
    if sys.platform != "win32" or sys.version_info[:2] != (3, 12) or sys.maxsize <= 2**32:
        parser.error("Use 64-bit Python 3.12 on Windows x64.")
    root = Path(os.environ["LOCALAPPDATA"]) / "InkTrace" / "mars"
    temp = root / "temp"
    temp.mkdir(parents=True, exist_ok=True)
    os.environ["TMP"] = os.environ["TEMP"] = str(temp)
    python = root / "venv" / "Scripts" / "python.exe"
    if not python.is_file():
        venv.create(root / "venv", with_pip=True)
    subprocess.run([
        python, "-I", "-B", "-m", "pip", "--isolated", "install",
        "--disable-pip-version-check", "--no-cache-dir", "--no-compile",
        "--only-binary=:all:", "--require-hashes", "-r", HERE / "mars_requirements.txt",
    ], check=True)
    install_model(root / "model.onnx", args.mirror)
    subprocess.run([python, "-I", "-B", HERE / "mars_local.py", "--check"], check=True)


if __name__ == "__main__":
    main()
