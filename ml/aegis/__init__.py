"""Pinned AEGIS phase-2 weights shared by the installer and offline runner."""

import hashlib
import os
from pathlib import Path


ROOT = Path(os.environ["LOCALAPPDATA"]) / "InkTrace" / "aegis"
CHECKPOINT = ROOT / "checkpoint_best.pt"
REVISION = "95b71346cec650165e6ad3fb20ed9e80f4b6702a"
SIZE = 453_829_089
SHA256 = "7df233979f9d3ef340e101d0d635a4d074577d43e6d1591d677cde31f80e44ba"


def verify(path):
    if path.stat().st_size != SIZE:
        raise ValueError("Unexpected AEGIS model size")
    with path.open("rb") as weights:
        if hashlib.file_digest(weights, "sha256").hexdigest() != SHA256:
            raise ValueError("Invalid AEGIS model checksum")
