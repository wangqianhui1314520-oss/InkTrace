"""CPU image classification (UniversalFakeDetect) and local thumbnail ranking (SSCD)."""
import base64
import hashlib
import io
import json
import math
import os
from pathlib import Path
import sys

ROOT = Path(os.environ.get("LOCALAPPDATA", Path.home() / ".local/share")) / "InkTrace" / "vision"
ASSETS = {
    "sscd.pt": ("9f26bd4c848cc19b73d2ae92eea6e04886f61a7b764ceb7a13aeee62e6a6db56",
                "https://dl.fbaipublicfiles.com/sscd-copy-detection/sscd_disc_mixup.torchscript.pt"),
    "fc_weights.pth": ("477100745713bcc957beb2b40859536859b6483fd6301b3b9293151b194c7847",
                       "https://raw.githubusercontent.com/WisconsinAIVision/UniversalFakeDetect/main/pretrained_weights/fc_weights.pth"),
    "clip.safetensors": ("a2bf730a0c7debf160f7a6b50b3aaf3703e7e88ac73de7a314903141db026dcb",
                         "https://huggingface.co/openai/clip-vit-large-patch14/resolve/32bd64288804d66eefd0ccbe215aa642df71cc41/model.safetensors"),
}


def valid(name, path):
    if not path.is_file():
        return False
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest() == ASSETS[name][0]


def verified(name):
    path = ROOT / name
    if not valid(name, path):
        raise ValueError("Missing or modified model")
    return path


def picture(source, limit):
    from PIL import Image, ImageOps
    with Image.open(source, formats=["WEBP", "PNG", "JPEG"]) as im:
        if im.width * im.height > limit or max(im.size) > 16384 or getattr(im, "is_animated", False):
            raise ValueError("Invalid dimensions")
        return ImageOps.exif_transpose(im).convert("RGB")


def classify(path):
    # Reproduce UniversalFakeDetect validate.py: CenterCrop(224), no resize.
    # The detector consumes the raw CLIP ViT-L/14 embedding, not a unit vector.
    import torch
    from torch.nn import functional as F
    from torchvision.transforms import functional as T
    from safetensors import safe_open
    image = picture(path, 36_000_000)
    if min(image.size) < 224:
        raise ValueError("Not enough pixels for a 224 crop")
    x = T.normalize(T.to_tensor(T.center_crop(image, [224, 224])),
                    [0.48145466, 0.4578275, 0.40821073], [0.26862954, 0.26130258, 0.27577711])[None]
    head = torch.load(verified("fc_weights.pth"), map_location="cpu", weights_only=True)
    # Map only the visual tower and access one layer at a time, not the text tower.
    with safe_open(verified("clip.safetensors"), framework="pt", device="cpu") as model:
        def w(k):
            return model.get_tensor("vision_model." + k)

        def norm(t, k):
            return F.layer_norm(t, (1024,), w(k + ".weight"), w(k + ".bias"), 1e-5)

        def linear(t, k):
            return F.linear(t, w(k + ".weight"), w(k + ".bias"))

        x = F.conv2d(x, w("embeddings.patch_embedding.weight"), stride=14).flatten(2).transpose(1, 2)
        x = torch.cat((w("embeddings.class_embedding").reshape(1, 1, -1), x), dim=1)
        x = norm(x + w("embeddings.position_embedding.weight"), "pre_layrnorm")
        for i in range(24):
            layer = f"encoder.layers.{i}."
            t = norm(x, layer + "layer_norm1")
            qkv = [linear(t, layer + "self_attn." + name + "_proj").view(1, 257, 16, 64).transpose(1, 2)
                   for name in ("q", "k", "v")]
            a = F.scaled_dot_product_attention(*qkv).transpose(1, 2).reshape(1, 257, 1024)
            x = x + linear(a, layer + "self_attn.out_proj")
            h = linear(norm(x, layer + "layer_norm2"), layer + "mlp.fc1")
            x = x + linear(h * torch.sigmoid(1.702 * h), layer + "mlp.fc2")
        features = F.linear(norm(x[:, 0], "post_layernorm"), model.get_tensor("visual_projection.weight"))
        score = F.linear(features, head["weight"], head["bias"]).sigmoid().item()
        if not 0 <= score <= 1:
            raise ValueError("Invalid score")
        return {"score": score, "frames": 1}


def compare(path):
    import torch
    from torchvision.transforms import functional as T
    if path.stat().st_size > 12 * 1024 * 1024:
        raise ValueError("Too many thumbnails")
    batch = json.loads(path.read_text(encoding="utf-8"))
    q = batch["query"]
    refs = batch["refs"]
    if not (isinstance(q, list) and isinstance(refs, list) and 1 <= len(q) <= 8 and 1 <= len(refs) <= 40):
        raise ValueError("Invalid batch")
    # Only the hash-pinned, published Meta model can be loaded. No user-supplied models.
    model = torch.jit.load(str(verified("sscd.pt")), map_location="cpu").eval()
    def vector_input(src):
        prefix, data = src.split(",", 1)
        if len(data) > 450_000 or prefix not in {"data:image/webp;base64", "data:image/png;base64", "data:image/jpeg;base64"}:
            raise ValueError("Invalid thumbnail")
        image = picture(io.BytesIO(base64.b64decode(data, validate=True)), 512 * 512)
        x = T.to_tensor(T.resize(image, [288, 288]))
        return T.normalize(x, [0.485, 0.456, 0.406], [0.229, 0.224, 0.225])
    items = q + refs
    vectors = []
    for i in range(0, len(items), 4):
        vectors.append(model(torch.stack([vector_input(item) for item in items[i:i+4]])))
    features = torch.nn.functional.normalize(torch.cat(vectors), dim=1)
    similarities = features[:len(q)] @ features[len(q):].T
    idx = int(similarities.argmax())
    row, col = divmod(idx, len(refs))
    similarity = float(similarities[row, col])
    if not math.isfinite(similarity):
        raise ValueError("Invalid cosine similarity")
    return {"score": max(-1, min(similarity, 1)), "frames": len(q), "queryIndex": row, "refIndex": col}


if __name__ == "__main__":
    try:
        if sys.argv[1:] == ["--check"]:
            for key in ASSETS:
                verified(key)
            result = {"ready": True}
        else:
            import torch
            torch.set_num_threads(min(os.cpu_count() or 1, 4))
            torch.set_num_interop_threads(1)
            with torch.inference_mode():
                result = {"ufd": classify, "sscd": compare}[sys.argv[1]](Path(sys.argv[2]))
        print(json.dumps(result, allow_nan=False, separators=(",", ":")))
    except Exception as error:
        print(json.dumps({"ready": False, "error": type(error).__name__}))
        sys.exit(1)
