"""Offline CPU inference for one representative clip using vector-institute/mars."""

import hashlib
import json
import os
from pathlib import Path
import sys

import av
import numpy as np
import onnxruntime as ort
from PIL import Image


LENGTH, STRIDE, SIZE = 64, 2, 336
PIXELS = 4096 * 2160
MODEL = Path(os.environ["LOCALAPPDATA"]) / "InkTrace" / "mars" / "model.onnx"
SPEC = json.loads(Path(__file__).with_name("mars.json").read_text("utf-8"))


def check_model():
    if "CPUExecutionProvider" not in ort.get_available_providers():
        raise RuntimeError("CPU provider missing")
    if MODEL.stat().st_size != SPEC["size"]:
        raise ValueError("Unexpected model size")
    with MODEL.open("rb") as weights:
        if hashlib.file_digest(weights, "sha256").hexdigest() != SPEC["sha256"]:
            raise ValueError("Model checksum mismatch")


def check_size(width, height):
    if min(width, height) < 1 or max(width, height) > 4096 or width * height > PIXELS:
        raise ValueError("Unsupported dimensions")


def preprocess(frame, target):
    # Preserve float precision through bicubic resampling, as in the model card.
    check_size(frame.width, frame.height)
    rgb = frame.to_ndarray(format="rgb24")
    for i in range(3):
        channel = rgb[:, :, i].astype(np.float32) / 255.0
        if channel.shape != (SIZE, SIZE):
            image = Image.fromarray(channel).resize((SIZE, SIZE), Image.Resampling.BICUBIC)
            channel = np.clip(np.asarray(image), 0, 1)
        target[i] = (channel - 0.5) / 0.5


def read_clip(path):
    if path.drive.startswith("\\\\") or not path.is_file() or path.stat().st_size > 200 * 1024**2:
        raise ValueError("Expected a local video of up to 200 MiB")
    # Give FFmpeg an already-open file, never a URL. Exclude playlists and nested protocols.
    options = {
        "format_whitelist": "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm",
        "protocol_whitelist": "pipe",
        "max_pixels": str(PIXELS),
    }
    with path.open("rb") as source, av.open(source, options=options) as video:
        stream = next(s for s in video.streams.video if not (s.disposition & av.stream.Disposition.attached_pic))
        check_size(stream.cctx.width, stream.cctx.height)
        stream.cctx.thread_count = 2
        origin = stream.start_time or 0
        rate = stream.average_rate
        start = origin
        if rate and rate > 0:
            duration = stream.duration * stream.time_base if stream.duration else (video.duration or 0) / av.time_base
            count = stream.frames or round(rate * duration)
            # Align to an even source frame. Short clips and unknown lengths start at 0.
            offset = max(0, (count // STRIDE - LENGTH) // 2) * STRIDE
            if offset:
                start += round(offset / rate / stream.time_base)
                video.seek(start, stream=stream, backward=True)

        frames = np.empty((1, LENGTH, 3, SIZE, SIZE), dtype=np.float32)
        times = []
        index = 0
        for frame in video.decode(stream):
            if frame.pts is not None and frame.pts < start:
                continue
            if index % STRIDE == 0:
                preprocess(frame, frames[0, len(times)])
                times.append(float((frame.pts - origin) * stream.time_base) if frame.pts is not None else None)
                if len(times) == LENGTH:
                    break
            index += 1
        valid = len(times)
        if not valid:
            raise ValueError("No frames")
        frames[0, valid:] = frames[0, valid - 1]
        return {"frames": frames, "n_valid": np.array([valid], dtype=np.int64)}, times


def infer(path):
    inputs, times = read_clip(path)
    check_model()
    options = ort.SessionOptions()
    options.intra_op_num_threads = min(os.cpu_count() or 1, 6)
    options.enable_cpu_mem_arena = False
    options.add_session_config_entry("session.disable_prepacking", "1")
    session = ort.InferenceSession(str(MODEL), sess_options=options, providers=["CPUExecutionProvider"])
    probability, contributions = session.run(["fake_prob", "frame_contrib"], inputs)
    score = float(probability[0])
    if not 0 <= score <= 1:
        raise ValueError("Invalid model score")
    result = {"score": score, "frames": len(times)}
    if times[0] is not None and times[-1] is not None and 0 <= times[0] <= times[-1]:
        result.update(startTime=times[0], endTime=times[-1])
    peak = int(np.argmax(contributions[0, :len(times)]))
    if contributions[0, peak] > 0 and times[peak] is not None and times[peak] >= 0:
        result["peakTime"] = times[peak]
    return result


def main():
    if len(sys.argv) != 2:
        raise SystemExit("Usage: mars_local.py --check | VIDEO")
    try:
        if sys.argv[1] == "--check":
            check_model()
            result = {"ready": True}
        else:
            result = infer(Path(sys.argv[1]))
    except Exception as error:
        # Never log the local path or media contents to the service.
        print(json.dumps({"ready": False, "error": type(error).__name__}, separators=(",", ":")))
        return 1
    print(json.dumps(result, allow_nan=False, separators=(",", ":")))
    return 0


if __name__ == "__main__":
    sys.exit(main())
