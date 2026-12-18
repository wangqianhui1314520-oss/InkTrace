"""AEGIS phase 2, inference-only adaptation of Musap Yıldız's MIT model.

Source: MusapYildiz/ai_video_detection_benchmark, revision
d86a774fd971954a023e1cd00ed7ff5b2575e0d1, src/branches. See LICENSE.
This version accepts one 16-frame clip. Keep upstream names for strict loading,
including the auxiliary heads, but evaluate only the three-way fusion score.
"""

import timm
import torch
from torch import nn
from torch.nn import functional as F


def conv(in_ch, out_ch, size=3, stride=1):
    return (
        nn.Conv2d(in_ch, out_ch, size, stride=stride, padding=size // 2),
        nn.BatchNorm2d(out_ch),
        nn.GELU(),
    )


def projection(src, dst):
    return nn.Sequential(nn.Linear(src, dst), nn.LayerNorm(dst))


def transformer(layers, heads, width, activation):
    layer = nn.TransformerEncoderLayer(
        256, heads, width, activation=activation, batch_first=True, norm_first=True
    )
    return nn.TransformerEncoder(layer, layers, enable_nested_tensor=False)


def gray(x):
    return 0.299 * x[:, 0] + 0.587 * x[:, 1] + 0.114 * x[:, 2]


class Dino(nn.Module):
    def __init__(self):
        super().__init__()
        # checkpoint_best already stores the full backbone, including resized
        # position embeddings. No separate download or torch.hub code.
        self.backbone = timm.create_model(
            "vit_base_patch14_dinov2", pretrained=False, num_classes=0,
            global_pool="avg", img_size=224,
        )
        self.proj = nn.Sequential(
            nn.Linear(768, 512), nn.GELU(), nn.Dropout(0.1),
            nn.Linear(512, 256), nn.LayerNorm(256),
        )

    def forward(self, x):
        return self.proj(self.backbone(x))


class Texture(nn.Module):
    def __init__(self, channels):
        super().__init__()
        self.cnn = nn.Sequential(
            *conv(channels, 32), *conv(32, 64, stride=2), *conv(64, 128, stride=2),
            *conv(128, 128, stride=2), nn.AdaptiveAvgPool2d(4), nn.Flatten(),
        )
        self.proj = nn.Sequential(
            nn.Linear(2048, 256), nn.GELU(), nn.Linear(256, 128), nn.LayerNorm(128)
        )

    def forward(self, x):
        return self.proj(self.cnn(x))


class Pixel(nn.Module):
    def __init__(self):
        super().__init__()
        self.dino = Dino()
        self.lnp = Texture(3)
        self.lnp.register_buffer("smooth_kernel", torch.empty(3, 1, 5, 5))
        self.freq = Texture(1)
        self.frame_proj = nn.Sequential(nn.Linear(512, 512), nn.GELU(), nn.Dropout(0.1))
        self.frame_scorer = nn.Sequential(nn.Linear(512, 64), nn.GELU(), nn.Linear(64, 1), nn.Sigmoid())
        self.temporal_pool = nn.Module()
        self.temporal_pool.attn = nn.Sequential(nn.Linear(512, 256), nn.Tanh(), nn.Linear(256, 1))
        self.final_proj = projection(512, 512)

    def forward(self, x):
        semantic = self.dino(x)
        residual = x - F.conv2d(x, self.lnp.smooth_kernel, padding=2, groups=3)
        # Preserve upstream fftshift on all axes (including the flattened time axis).
        mag = torch.log(torch.fft.fftshift(torch.fft.fft2(gray(x))).abs() + 1)
        lo = mag.amin((-2, -1), keepdim=True)
        hi = mag.amax((-2, -1), keepdim=True)
        frequency = self.freq(((mag - lo) / (hi - lo + 1e-8)).unsqueeze(1))
        frames = self.frame_proj(torch.cat((semantic, self.lnp(residual), frequency), -1))
        weights = self.temporal_pool.attn(frames).softmax(dim=0)
        return self.final_proj((frames * weights).sum(0, keepdim=True)), semantic


class Flow(nn.Module):
    def __init__(self):
        super().__init__()
        self.encoder = nn.Sequential(
            *conv(6, 32, 7, 2), *conv(32, 64, 5, 2), *conv(64, 128, 3, 2), *conv(128, 128)
        )
        self.decoder = nn.Sequential(
            nn.Upsample(scale_factor=2, mode="bilinear", align_corners=False), *conv(128, 64),
            nn.Upsample(scale_factor=2, mode="bilinear", align_corners=False), *conv(64, 32),
            nn.Upsample(scale_factor=2, mode="bilinear", align_corners=False),
            nn.Conv2d(32, 2, 3, padding=1),
        )

    def forward(self, a, b):
        return self.decoder(self.encoder(torch.cat((a, b), 1)))


def flow_maps(net, x):
    def norm(v):
        return (v[:, 0].square() + v[:, 1].square() + 1e-8).sqrt()

    def scale(v):
        return (v / v.amax((-2, -1), keepdim=True).clamp_min(1e-8)).clamp(0, 1)

    maps = []
    for t in range(len(x) - 1):
        a, b = x[t:t + 1], x[t + 1:t + 2]
        forward = net(a, b)
        occlusion = norm(forward + net(b, a))
        dx = F.pad(forward.diff(dim=-1).abs(), (0, 1))
        dy = F.pad(forward.diff(dim=-2).abs(), (0, 0, 0, 1))
        maps.append(torch.stack((norm(forward), scale(occlusion), scale((dx + dy).sum(1))), 1))
    return torch.cat(maps)


class Motion(nn.Module):
    def __init__(self):
        super().__init__()
        self.flow_net = Flow()
        self.temporal_encoder = enc = nn.Module()
        enc.frame_encoder = nn.Sequential(
            *conv(4, 32, stride=2), *conv(32, 64, stride=2),
            *conv(64, 128, stride=2), *conv(128, 256, stride=2),
            nn.AdaptiveAvgPool2d(1), nn.Flatten(),
        )
        enc.pos_embed = nn.Parameter(torch.empty(1, 32, 256))
        enc.cls_token = nn.Parameter(torch.empty(1, 1, 256))
        enc.transformer = transformer(4, 8, 1024, "relu")
        enc.proj = projection(256, 448)
        self.smoothness = nn.Module()
        self.smoothness.proj = nn.Sequential(nn.Linear(4, 32), nn.GELU(), nn.Linear(32, 64))
        self.final_proj = projection(512, 512)

    def forward(self, x):
        maps = flow_maps(self.flow_net, x)
        four_ch = torch.cat((gray(x).unsqueeze(1), torch.cat((maps, maps[-1:]))), 1)
        enc = self.temporal_encoder
        tokens = enc.frame_encoder(four_ch).unsqueeze(0) + enc.pos_embed[:, :len(x)]
        features = enc.proj(enc.transformer(torch.cat((enc.cls_token, tokens), 1))[:, 0])
        magnitudes = maps[:, 0].flatten(1)
        means, variances = magnitudes.mean(1), magnitudes.var(1)
        stats = torch.stack((means.mean(), means.var(), variances.mean(), variances.var()))
        smooth = self.smoothness.proj(stats.unsqueeze(0))
        return self.final_proj(torch.cat((features, smooth), 1))


class Consistency(nn.Module):
    def __init__(self):
        super().__init__()
        self.transformer = enc = nn.Module()
        enc.input_proj = nn.Linear(770, 256)
        enc.cls_token = nn.Parameter(torch.empty(1, 1, 256))
        enc.pos_embed = nn.Parameter(torch.empty(1, 65, 256))
        enc.encoder = transformer(2, 4, 512, "gelu")
        enc.norm = nn.LayerNorm(256)
        self.final_proj = projection(256, 256)

    def forward(self, x):
        velocity = x.diff(dim=0)
        acceleration = velocity.diff(dim=0)
        motion = torch.cat((
            x[2:], velocity[1:], acceleration,
            velocity[1:].norm(dim=1, keepdim=True),
            acceleration.norm(dim=1, keepdim=True),
        ), 1)
        enc = self.transformer
        tokens = torch.cat((enc.cls_token, enc.input_proj(motion).unsqueeze(0)), 1)
        pooled = enc.encoder(tokens + enc.pos_embed[:, :tokens.size(1)])[:, 0]
        return self.final_proj(enc.norm(pooled))


class Detector(nn.Module):
    def __init__(self):
        super().__init__()
        self.pixel_branch = Pixel()
        self.motion_branch = Motion()
        self.consistency_branch = Consistency()
        self.fusion = nn.Module()
        self.fusion.fusion = nn.Sequential(
            nn.Linear(1280, 256), nn.GELU(), nn.Dropout(0.2),
            nn.Linear(256, 64), nn.GELU(), nn.Dropout(0.1), nn.Linear(64, 1),
        )
        for name, width in (("pixel", 512), ("motion", 512), ("consistency", 256)):
            head = nn.Sequential(nn.Linear(width, 64), nn.GELU(), nn.Linear(64, 1))
            self.fusion.add_module(name + "_head", head)
        for name, width in (("pixel_motion", 1024), ("pixel_consistency", 768), ("motion_consistency", 768)):
            head = nn.Module()
            head.net = nn.Sequential(
                nn.Linear(width, 128), nn.GELU(), nn.Dropout(0.15),
                nn.Linear(128, 32), nn.GELU(), nn.Linear(32, 1),
            )
            self.fusion.add_module(name + "_head", head)

    def forward(self, frames):
        pixel, semantic = self.pixel_branch(frames)
        motion = self.motion_branch(frames)
        consistency = self.consistency_branch(semantic)
        fused = torch.cat((pixel, motion, consistency), dim=1)
        return self.fusion.fusion(fused).sigmoid().item()
