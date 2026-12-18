"""Offline GPTTrace AI-video detector v8, per-frame ONNX graph."""

import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import sys

import av
import numpy as np


MODEL = Path(os.environ["LOCALAPPDATA"]) / "InkTrace" / "trace" / "frames_fp16w.onnx"
DML_DIR = MODEL.parent / "dml"
DML_FLAG = DML_DIR / "enabled"
MODEL_BYTES = 633574709
MODEL_SHA256 = "ef347d40d026370900653ab707e1dd66087af5686593eecb0b19a6b1c5d90819"
SERVED = 2.0797
SIZE = 448
PIXELS = 4096 * 2160


def verify(path=MODEL):
    if not path.is_file() or path.stat().st_size != MODEL_BYTES:
        return False
    with path.open("rb") as handle:
        return hashlib.file_digest(handle, "sha256").hexdigest() == MODEL_SHA256


def check_dimensions(w, h):
    if min(w, h) < 1 or max(w, h) > 4096 or w * h > PIXELS or max(w, h) > 16 * min(w, h):
        raise ValueError("Invalid video dimensions")


def crop(frame):
    check_dimensions(frame.width, frame.height)
    ratio = SIZE / min(frame.width, frame.height)
    w, h = (2 * round(n * ratio / 2) for n in (frame.width, frame.height))
    rgb = frame.reformat(width=w, height=h, format="rgb24", interpolation="BICUBIC").to_ndarray()
    x, y = (w - SIZE) // 2, (h - SIZE) // 2
    return np.ascontiguousarray(rgb[y:y + SIZE, x:x + SIZE])


def sample(path):
    if path.drive.startswith("\\\\") or not path.is_file() or path.stat().st_size > 200 * 1024**2:
        raise ValueError("Expected a local video of up to 200 MiB")
    options = {
        "format_whitelist": "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm",
        "protocol_whitelist": "pipe",
        "max_pixels": str(PIXELS),
    }
    with path.open("rb") as source, av.open(source, options=options) as video:
        stream = next(s for s in video.streams.video if not (s.disposition & av.stream.Disposition.attached_pic))
        check_dimensions(stream.cctx.width, stream.cctx.height)
        stream.cctx.thread_count = 2
        origin = stream.start_time or 0
        rate = float(stream.average_rate or 24)
        duration = (video.duration or 0) / av.time_base or float((stream.duration or 0) * stream.time_base)
        duration = duration or stream.frames / rate or 2.0
        # Match detector.frames()'s two centred seek offsets; its ffmpeg calls use milliseconds.
        native = round(max(0, duration - 8 / rate - 0.1) / 2, 3)
        sparse = round(max(0, duration - 2) / 2, 3)
        start = min(native, sparse)
        if start:
            video.seek(origin + int(start / stream.time_base), stream=stream, backward=True)
        dense, spaced = [], []
        previous = None
        for index, frame in enumerate(video.decode(stream)):
            check_dimensions(frame.width, frame.height)
            t = float((frame.pts - origin) * stream.time_base) if frame.pts is not None else start + index / rate
            if t >= native and len(dense) < 8:
                dense.append((t, crop(frame)))
            if t >= sparse and len(spaced) < 8:
                # ffmpeg fps=4: last source frame before each half-step boundary.
                while len(spaced) < 8 and t >= sparse + (len(spaced) + 0.5) / 4:
                    when, selected = previous or (t, frame)
                    spaced.append((when, crop(selected)))
                previous = t, frame
            if len(dense) == len(spaced) == 8:
                break
        if not dense or previous is None:
            raise ValueError("No frames for the requested sample")
        if len(spaced) < 8:
            spaced.append((previous[0], crop(previous[1])))
        for group in (dense, spaced):
            group.extend([group[-1]] * (8 - len(group)))
        return dense + spaced


def nvidia_device():
    """Read-only DXGI enumeration: ORT device_id is the EnumAdapters ordinal."""
    import ctypes as ct
    from uuid import UUID

    def invoke(obj, slot, *types):
        table = ct.cast(obj, ct.POINTER(ct.POINTER(ct.c_void_p)))[0]
        return ct.WINFUNCTYPE(ct.c_long, ct.c_void_p, *types)(table[slot])

    factory = ct.c_void_p()
    adapter = ct.c_void_p()
    iid = UUID("7b7166ec-21c7-44ae-b21a-c9ae321ae369").bytes_le
    if ct.WinDLL("dxgi.dll", winmode=0x800).CreateDXGIFactory(iid, ct.byref(factory)):
        return None
    try:
        enum = invoke(factory, 7, ct.c_uint, ct.POINTER(ct.c_void_p))
        for i in range(32):
            if enum(factory, i, ct.byref(adapter)):
                break
            try:
                desc = ct.create_string_buffer(512)  # DXGI_ADAPTER_DESC starts with 128 WCHARs.
                if invoke(adapter, 8, ct.c_void_p)(adapter, desc) == 0:
                    vendor = ct.c_uint.from_buffer(desc, 128 * ct.sizeof(ct.c_wchar)).value
                    if vendor == 0x10DE:
                        return i
            finally:
                invoke(adapter, 2)(adapter)
    finally:
        invoke(factory, 2)(factory)
    return None


def create_session(device=None):
    import onnxruntime as ort

    options = ort.SessionOptions()
    if device is not None:
        if "DmlExecutionProvider" not in ort.get_available_providers():
            raise RuntimeError("DirectML unavailable")
        options.enable_mem_pattern = False
        options.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
        options.intra_op_num_threads = 2
        providers = [("DmlExecutionProvider", {"device_id": device}), "CPUExecutionProvider"]
        return ort.InferenceSession(str(MODEL), sess_options=options, providers=providers)
    options.intra_op_num_threads = min(os.cpu_count() or 1, 8)
    return ort.InferenceSession(str(MODEL), sess_options=options, providers=["CPUExecutionProvider"])


def score_samples(samples, session):
    logits, cache = [], {}
    for _, pixels in samples:
        # Repeated samples must retain their voting weight, but need only one inference.
        key = hashlib.sha256(pixels).digest()
        if key not in cache:
            image = pixels.transpose(2, 0, 1)[None].astype(np.float32) / 127.5 - 1
            output, = session.run(["logit"], {"pixel_values": np.ascontiguousarray(image)})
            cache[key] = float(output[0])
        logits.append(cache[key])
    if not np.isfinite(logits).all():
        raise ValueError("Nonfinite frame score")
    raw = float(np.median(logits))
    score = 1 / (1 + math.exp(-raw)) if raw >= 0 else math.exp(raw) / (1 + math.exp(raw))
    times = [t for t, _ in samples]
    return {
        "score": score,
        "logit": raw,
        "frames": len(samples),
        "startTime": min(times),
        "endTime": max(times),
        "aiAtServed": raw > SERVED,
        "provider": "DirectML" if "DmlExecutionProvider" in session.get_providers() else "CPU",
    }


def infer(path, directml=False):
    samples = sample(path)
    if directml and (DML_DIR / "onnxruntime" / "__init__.py").is_file():
        try:
            device = nvidia_device()
            if device is not None:
                sys.path.insert(0, str(DML_DIR))
                try:
                    return score_samples(samples, create_session(device))
                finally:
                    sys.path.remove(str(DML_DIR))
        except Exception:
            # Do not mix partial GPU results with CPU scores. Rescore the whole sample.
            print("DirectML failed; retrying on CPU.", file=sys.stderr)
    return score_samples(samples, create_session())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--directml", action="store_true")
    mode.add_argument("--cpu", action="store_true")
    parser.add_argument("--check", action="store_true")
    parser.add_argument("video", nargs="?", type=Path)
    args = parser.parse_args()
    if args.check == bool(args.video):
        parser.error("Supply either --check or a local video.")
    try:
        if not verify():
            raise RuntimeError("Model unavailable")
        if args.check:
            import onnxruntime as ort
            if "CPUExecutionProvider" not in ort.get_available_providers():
                raise RuntimeError("CPU runtime unavailable")
            result = {"ready": True}
        else:
            use_dml = args.directml or (not args.cpu and DML_FLAG.is_file())
            result = infer(args.video, directml=use_dml)
    except Exception as error:
        print(json.dumps({"ready": False, "error": type(error).__name__}, separators=(",", ":")))
        return 1
    print(json.dumps(result, allow_nan=False, separators=(",", ":")))
    return 0


if __name__ == "__main__":
    sys.exit(main())
