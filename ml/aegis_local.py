"""Offline CPU inference for AEGIS phase 2. Accepts a single local video."""

import json
import math
import os
from pathlib import Path
import sys

# Isolated mode (-I) excludes the script directory.
sys.path.insert(0, str(Path(__file__).resolve().parent))
from aegis import CHECKPOINT, ROOT, verify


def configure():
    os.environ.update(
        HF_HUB_OFFLINE="1",
        HF_HUB_DISABLE_TELEMETRY="1",
        HF_HUB_DISABLE_IMPLICIT_TOKEN="1",
        HF_HOME=str(ROOT / "hf"),
        TORCH_HOME=str(ROOT / "torch"),
        TEMP=str(ROOT),
        TMP=str(ROOT),
    )


def load_detector():
    import torch
    from aegis.model import Detector

    torch.set_num_threads(min(6, os.cpu_count() or 1))
    # Construct shapes without allocating a second full copy of the backbone.
    with torch.device("meta"):
        model = Detector()
    weights = torch.load(CHECKPOINT, map_location="cpu", mmap=True, weights_only=True)
    if weights["epoch"] != 7:
        raise ValueError("Unexpected AEGIS checkpoint")
    model.load_state_dict(weights["model_state"], strict=True, assign=True)
    return model.eval()


def read_clip(path):
    import av
    import cv2
    import numpy as np

    if path.drive.startswith("\\\\") or not path.is_file() or path.stat().st_size > 200 * 1024**2:
        raise ValueError("Expected a local video of up to 200 MiB")
    # Open a file object rather than giving FFmpeg a URL. No nested playlists.
    options = {
        "format_whitelist": "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm",
        "protocol_whitelist": "pipe",
        "max_pixels": str(4096 * 2160),
    }
    with path.open("rb") as source, av.open(source, options=options) as video:
        stream = video.streams.video[0]
        stream.cctx.thread_count = 2
        width, height = stream.cctx.width, stream.cctx.height
        if min(width, height) < 128 or max(width, height) > 4096 or width * height > 4096 * 2160:
            raise ValueError("Unsupported dimensions")
        fps = float(stream.average_rate or 0)
        duration = (float(stream.duration * stream.time_base) if stream.duration
                    else (video.duration or 0) / av.time_base)
        total = stream.frames or round(duration * fps)
        if not 0 < fps <= 240 or total < 8 or total / fps < 1:
            raise ValueError("Insufficient video frames or missing frame rate")

        # Upstream video_io.window_sample(..., random_start=False).
        count = min(total, max(16, int(4 * fps)))
        offset = (total - count) // 2
        indices = np.linspace(0, count - 1, 16, dtype=int)
        origin = stream.start_time or 0
        start = origin + round(offset / fps / stream.time_base)
        if offset:
            video.seek(start, stream=stream, backward=True)
        frames = np.empty((16, 224, 224, 3), dtype=np.uint8)
        times = []
        index = sampled = 0
        for frame in video.decode(stream):
            if frame.pts is not None and frame.pts < start:
                continue
            if index == indices[sampled]:
                rgb = frame.to_ndarray(format="rgb24")
                resized = cv2.resize(rgb, (224, 224), interpolation=cv2.INTER_LINEAR)
                timestamp = (float((frame.pts - origin) * stream.time_base)
                             if frame.pts is not None else (offset + index) / fps)
                times.append(timestamp)
                while sampled < 16 and indices[sampled] == index:
                    frames[sampled] = resized
                    sampled += 1
                if sampled == 16:
                    break
            index += 1
        if sampled != 16:
            raise ValueError("Incomplete video window")
    normalized = frames.astype(np.float32) / 255.0
    normalized -= np.array([0.485, 0.456, 0.406], dtype=np.float32)
    normalized /= np.array([0.229, 0.224, 0.225], dtype=np.float32)
    return normalized.transpose(0, 3, 1, 2).copy(), times[0], times[-1]


def run(argument):
    configure()
    verify(CHECKPOINT)
    if argument == "--check":
        import av
        import cv2
        import numpy
        load_detector()
        return {"ready": True}

    frames, start_time, end_time = read_clip(Path(argument))
    import torch
    model = load_detector()
    with torch.inference_mode():
        score = model(torch.from_numpy(frames))
    if not math.isfinite(score) or not 0 <= score <= 1:
        raise ValueError("Invalid AEGIS score")
    # AEGIS has no per-frame contribution for the fused decision.
    return {"score": score, "frames": len(frames), "startTime": start_time, "endTime": end_time}


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Usage: aegis_local.py --check | VIDEO")
    try:
        result = run(sys.argv[1])
    except Exception as error:
        # Pass no paths or decoder details to the local service.
        print(json.dumps({"ready": False, "error": type(error).__name__}, separators=(",", ":")))
        sys.exit(1)
    print(json.dumps(result, allow_nan=False, separators=(",", ":")))
