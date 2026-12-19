# -*- coding: utf-8 -*-
"""构建 20 张已知真值的实测图集。

真值由构造方式保证，不依赖被测工具：
- 负样本：对照片中心裁切（去掉四角与边缘），再用 Pillow 重新编码，
  因此既无角落声明，也无任何元数据（caBX / tEXt / EXIF 全部丢弃）。
- 正样本：在上述干净底图上显式绘制 AI 声明文字，和/或按 GB 45438—2025
  附录 E 写入 PNG tEXt AIGC 字段。
"""
import os, json, struct, zlib
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "corpus20")
os.makedirs(OUT, exist_ok=True)
ROOT = r"D:\Vibe coding\SAIG\赛道4\25"
BASES = [
    ("meadow", r"25-印迹-InkTrace\app\public\samples\meadow.png"),
    ("buddy", r"25-印迹-InkTrace\app\public\samples\buddy.png"),
    ("arch", r"25-印迹-InkTrace\app\public\samples\arch.png"),
    ("orig1", r"25-印迹实测原件（仅本机）\user-check\original-input1.png"),
    ("orig2", r"25-印迹实测原件（仅本机）\user-check\original-input2.png"),
]
FONT = r"C:\Windows\Fonts\msyh.ttc"


def clean(tag, ratio, width, fmt="PNG"):
    """中心裁切 + 重新编码，得到无标识底图。"""
    im = Image.open(os.path.join(ROOT, dict(BASES)[tag])).convert("RGB")
    w, h = im.size
    cw, ch = int(w * ratio), int(h * ratio)
    left, top = (w - cw) // 2, (h - ch) // 2
    im = im.crop((left, top, left + cw, top + ch))
    im = im.resize((width, int(im.height * width / im.width)), Image.LANCZOS)
    return im


def declare(im, text, corner, size):
    """在指定角落绘制带底衬的 AI 声明，模拟平台可见标识。"""
    im = im.copy()
    d = ImageDraw.Draw(im, "RGBA")
    font = ImageFont.truetype(FONT, size)
    box = d.textbbox((0, 0), text, font=font)
    tw, th = box[2] - box[0], box[3] - box[1]
    pad = max(8, size // 3)
    W, H = im.size
    x = W - tw - pad * 3 if "right" in corner else pad * 2
    y = H - th - pad * 3 if "bottom" in corner else pad * 2
    d.rectangle([x - pad, y - pad, x + tw + pad, y + th + pad], fill=(0, 0, 0, 130))
    d.text((x - box[0], y - box[1]), text, font=font, fill=(255, 255, 255, 255))
    return im


def save_png(im, path):
    im.save(path, "PNG", optimize=True)
    return path


def with_label(path, producer, produce_id, label="1"):
    """按附录 E 写入 tEXt AIGC（Latin-1，中文用 \\u 转义），插在 IHDR 之后。"""
    with open(path, "rb") as f:
        data = f.read()
    assert data[:8] == b"\x89PNG\r\n\x1a\n"
    payload = json.dumps(
        {
            "AIGC": {
                "Label": label,
                "ContentProducer": producer,
                "ProduceID": produce_id,
                "ReservedCode1": "",
                "ContentPropagator": producer,
                "PropagateID": produce_id,
                "ReservedCode2": "",
            }
        },
        ensure_ascii=True,
        separators=(",", ":"),
    )
    body = b"AIGC\x00" + payload.encode("ascii")
    chunk = b"tEXt" + body
    block = struct.pack(">I", len(body)) + chunk + struct.pack(">I", zlib.crc32(chunk) & 0xFFFFFFFF)
    pos = 33
    out = data[:pos] + block + data[pos:]
    with open(path, "wb") as f:
        f.write(out)
    return path


specs = []
# 10 张负样本：5 张底图 × 2 种裁切/尺寸，其中 2 张导出为 JPEG 以覆盖格式分支
neg = [
    ("meadow", 0.70, 1170, "PNG"), ("meadow", 0.55, 900, "JPEG"),
    ("buddy", 0.70, 1170, "PNG"), ("buddy", 0.58, 860, "PNG"),
    ("arch", 0.72, 1170, "PNG"), ("arch", 0.60, 900, "JPEG"),
    ("orig1", 0.75, 1100, "PNG"), ("orig1", 0.60, 820, "PNG"),
    ("orig2", 0.75, 1100, "PNG"), ("orig2", 0.62, 840, "PNG"),
]
for i, (tag, ratio, width, fmt) in enumerate(neg, 1):
    name = f"N{i:02d}-{tag}.{ 'png' if fmt=='PNG' else 'jpg'}"
    path = os.path.join(OUT, name)
    im = clean(tag, ratio, width)
    if fmt == "PNG":
        save_png(im, path)
    else:
        im.save(path, "JPEG", quality=92)
    specs.append(dict(file=name, explicit=False, implicit=False, note=f"中心裁切{ratio} 重编码 {fmt}"))

# 4 张仅显式标识
exp = [
    ("meadow", "AI 生成", "bottom-right", 44),
    ("buddy", "AI-generated", "bottom-left", 38),
    ("arch", "本图由 AI 生成", "top-left", 34),
    ("orig1", "AI 生成", "bottom-right", 28),
]
for i, (tag, text, corner, size) in enumerate(exp, 1):
    name = f"E{i:02d}-{tag}.png"
    path = save_png(declare(clean(tag, 0.72, 1170), text, corner, size), os.path.join(OUT, name))
    specs.append(dict(file=name, explicit=True, implicit=False, note=f"显式「{text}」{corner} {size}px"))

# 3 张仅隐式标识
imp = [
    ("meadow", "示例生成服务", "SELFTEST-2026-001"),
    ("buddy", "Example AI Studio", "SELFTEST-2026-002"),
    ("orig2", "武汉示例科技有限公司", "SELFTEST-2026-003"),
]
for i, (tag, producer, pid) in enumerate(imp, 1):
    name = f"M{i:02d}-{tag}.png"
    path = save_png(clean(tag, 0.72, 1170), os.path.join(OUT, name))
    with_label(path, producer, pid)
    specs.append(dict(file=name, explicit=False, implicit=True, note=f"隐式 tEXt AIGC Label=1 {producer}/{pid}"))

# 3 张显式 + 隐式
both = [
    ("arch", "AI 生成", "bottom-right", 40, "示例生成服务", "SELFTEST-2026-004"),
    ("orig1", "AI-generated", "bottom-left", 36, "Example AI Studio", "SELFTEST-2026-005"),
    ("buddy", "本图由 AI 生成", "top-left", 32, "武汉示例科技有限公司", "SELFTEST-2026-006"),
]
for i, (tag, text, corner, size, producer, pid) in enumerate(both, 1):
    name = f"B{i:02d}-{tag}.png"
    path = save_png(declare(clean(tag, 0.72, 1170), text, corner, size), os.path.join(OUT, name))
    with_label(path, producer, pid)
    specs.append(dict(file=name, explicit=True, implicit=True, note=f"显式「{text}」+ 隐式 {producer}/{pid}"))

with open(os.path.join(OUT, "truth.json"), "w", encoding="utf-8") as f:
    json.dump(specs, f, ensure_ascii=False, indent=2)
print("images:", len(specs), "->", OUT)
for s in specs:
    print(f"  {s['file']:<22} explicit={str(s['explicit']):<5} implicit={str(s['implicit']):<5} {s['note']}")