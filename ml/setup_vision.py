"""Install the two image models locally. Run after setup_aegis.py to share its CPU PyTorch venv."""
import argparse
from pathlib import Path
import shutil
import sys
import urllib.request
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parent))
from vision_local import ASSETS, ROOT, valid

parser = argparse.ArgumentParser()
parser.add_argument("--mirror", action="store_true", help="Use hf-mirror for CLIP, same expected SHA-256")
args = parser.parse_args()
ROOT.mkdir(parents=True, exist_ok=True)
for key, (_, url) in ASSETS.items():
    target = ROOT / key
    if not valid(key, target):
        print("Fetching", key, flush=True)
        if args.mirror:
            url = url.replace("https://huggingface.co/", "https://hf-mirror.com/")
        with tempfile.TemporaryDirectory(dir=ROOT) as tmp:
            part = Path(tmp) / key
            with urllib.request.urlopen(url, timeout=120) as stream, part.open("wb") as dest:
                shutil.copyfileobj(stream, dest, length=2**20)
            if not valid(key, part):
                raise ValueError("SHA-256 mismatch: " + key)
            part.replace(target)
    print("Verified", key)
