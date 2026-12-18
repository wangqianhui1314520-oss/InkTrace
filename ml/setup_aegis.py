"""Install the optional Windows x64 CPU backend outside the project tree."""

import argparse
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from urllib.request import urlopen
import venv


HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from aegis import CHECKPOINT, REVISION, ROOT, SIZE, verify


def install_checkpoint(mirror):
    if CHECKPOINT.is_file():
        try:
            verify(CHECKPOINT)
            return
        except ValueError:
            print("Replacing invalid checkpoint only after download verification.")

    domain = "hf-mirror.com" if mirror else "huggingface.co"
    url = f"https://{domain}/MusapYildiz/aegis-video-detector/resolve/{REVISION}/checkpoint_best.pt"
    print(f"Downloading AEGIS phase 2 from {domain} ({SIZE:,} bytes)...", flush=True)
    with tempfile.NamedTemporaryFile(dir=ROOT, suffix=".part", delete=False) as output:
        temporary = Path(output.name)
    try:
        with urlopen(url, timeout=90) as response, temporary.open("wb") as destination:
            if not response.url.startswith("https://") or response.status != 200:
                raise ValueError("Unexpected checkpoint response")
            while chunk := response.read(1024**2):
                if destination.tell() + len(chunk) > SIZE:
                    raise ValueError("Oversized checkpoint")
                destination.write(chunk)
        verify(temporary)
        temporary.replace(CHECKPOINT)
    finally:
        temporary.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--mirror", action="store_true", help="Download the same pinned weights via hf-mirror.com")
    args = parser.parse_args()
    if sys.platform != "win32" or sys.maxsize <= 2**32 or sys.version_info[:2] != (3, 12):
        raise SystemExit("Requires Windows x64 and 64-bit CPython 3.12.")

    ROOT.mkdir(exist_ok=True, parents=True)
    os.environ.update(TEMP=str(ROOT), TMP=str(ROOT))
    env = ROOT / "venv"
    python = env / "Scripts" / "python.exe"
    if not python.is_file():
        venv.EnvBuilder(with_pip=True).create(env)
    subprocess.run([
        python, "-I", "-B", "-m", "pip", "--isolated", "install",
        "--disable-pip-version-check", "--no-cache-dir", "--only-binary=:all:",
        "--index-url", "https://pypi.org/simple", "--require-hashes",
        "-r", HERE / "aegis_requirements.txt",
    ], check=True)
    install_checkpoint(args.mirror)
    subprocess.run([python, "-I", "-B", HERE / "aegis_local.py", "--check"], check=True)


if __name__ == "__main__":
    main()
