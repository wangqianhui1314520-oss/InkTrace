# AEGIS 本地视频检测

在 `InkTrace/app` 下用 Windows x64、64 位 CPython 3.12 运行。安装器将独立虚拟环境和权重放在 `%LOCALAPPDATA%\InkTrace\aegis`，不写入项目目录。首次安装需联网；已有权重校验通过后会直接复用。

```powershell
py -3.12 -I -B ml/setup_aegis.py
# 如果 Hugging Face 直连不可用，可使用相同 SHA-256 校验的镜像：
# py -V:Astral/CPython3.12.14 -I -B ml/setup_aegis.py --mirror

$python = "$env:LOCALAPPDATA\InkTrace\aegis\venv\Scripts\python.exe"
& $python -I -B ml/aegis_local.py --check
& $python -I -B ml/aegis_local.py public/samples/journey.mp4
```

- [上游架构及参考代码](https://github.com/MusapYildiz/ai_video_detection_benchmark/tree/d86a774fd971954a023e1cd00ed7ff5b2575e0d1/src)与[模型卡](https://huggingface.co/MusapYildiz/aegis-video-detector)标注 MIT；适配代码附[原许可证](aegis/LICENSE)。
- [Phase 2 第 7 轮权重](https://huggingface.co/MusapYildiz/aegis-video-detector/blob/main/checkpoint_best.pt)：453,829,089 字节，SHA-256 为 `7df233979f9d3ef340e101d0d635a4d074577d43e6d1591d677cde31f80e44ba`。每次启动先验证，再用 PyTorch 的 `weights_only=True` 严格加载全部参数。权重已含 DINOv2，无需另行下载或运行远端代码。
- 仅处理本地、自包含的 MP4/MOV/WebM 等文件，最大 200 MiB。视频至少 1 秒、8 帧，短边至少 128 像素。按上游窗口采样方式取居中约 4 秒的 16 帧，缩放到 224×224，并做 ImageNet 标准化。短视频使用整个片段；不足 16 帧时重复采样。
- `score` 是像素、运动、一致性三分支融合后对整段生成视频的模型分数，不是真伪证明，也不是局部换脸检测结果。`startTime`、`endTime` 是首尾采样帧的秒数。融合头不提供单帧贡献，因此不返回峰值时间。失败时进程非零退出，不返回模拟分数。
