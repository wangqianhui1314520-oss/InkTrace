# GPTTrace Video v8 · 生成视频抽样检测

印迹使用 nakas 发布的 [GPTTrace AI-video detector v8](https://huggingface.co/nakas/gpttrace-video-v8)，原始权重及[署名清单 ATTRIBUTION.md](https://huggingface.co/nakas/gpttrace-video-v8/blob/871aa986c6df888d35b6e7747d3d6b5eeac65226/ATTRIBUTION.md)按 [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) 提供。安装器单独下载未修改的逐帧 ONNX 权重及署名清单，不执行远程 Python 代码。权重不随应用打包。

## 安装与检查

Windows x64，使用 [MARS 的 Python 3.12 环境](mars.md)，不调用 MARS 模型。先完成该环境的安装，再在应用根目录运行：

```powershell
py -3.12 -I -B ml/setup_trace.py
$python = "$env:LOCALAPPDATA\InkTrace\mars\venv\Scripts\python.exe"
& $python -I -B ml/trace_local.py --check
& $python -I -B ml/trace_local.py public/samples/journey.mp4
```

已装共享环境时，第一行也可使用上面 `$python` 指定的解释器。网络超时可加 `--mirror` 通过 hf-mirror.com 获取同一版本。下载中断后重跑可复用完整分块。安装需约 1.3 GB 临时空间，完成后占用约 634 MB。安装器校验 SHA-256 后将权重放在 `%LOCALAPPDATA%\InkTrace\trace\frames_fp16w.onnx`，同目录保存署名清单。检查和推理无需联网。退出应用后移除此目录即可卸载该模型。

## 可选：NVIDIA DirectML 加速

默认用 CPU。确认电脑有支持 DirectX 12 的 NVIDIA 显卡后，可以单独启用：

```powershell
& $python -I -B ml/setup_trace.py --directml
& $python -I -B ml/trace_local.py public/samples/journey.mp4
```

安装器从 [PyPI](https://pypi.org/project/onnxruntime-directml/1.24.4/) 获取经过 SHA-256 校验的 Windows x64 Python 3.12 wheel。它只往 `%LOCALAPPDATA%\InkTrace\trace\dml` 安装额外的运行库，启用标记为该目录下的 `enabled`。这不会替换共享环境里的 CPU 版本。脚本按 [DirectML 的设备编号规则](https://onnxruntime.ai/docs/execution-providers/DirectML-ExecutionProvider.html) 在每次推理时读取 DXGI 显卡列表，仅在当前会话选择 NVIDIA 适配器，不修改系统默认显卡或驱动设置。

- 结果中的 `provider` 为 `DirectML` 或 `CPU`。没有匹配设备或 GPU 推理出错时，使用 CPU 对整组采样重新评分。
- 单次指定：在 `ml/trace_local.py` 和视频路径之间加 `--cpu` 或 `--directml`，不会更改启用标记。单次推理不会安装或下载组件。
- 关闭加速：`& $python -I -B ml/setup_trace.py --cpu`。如需彻底卸载，关闭应用后仅移除 `%LOCALAPPDATA%\InkTrace\trace\dml` 子目录；模型和 CPU 环境保留。

## 如何理解结果

- 参照[发布方采样器](https://huggingface.co/nakas/gpttrace-video-v8/blob/871aa986c6df888d35b6e7747d3d6b5eeac65226/detector.py)，在视频中段取 8 个连续原速帧和 8 个每秒 4 帧的采样点。短片用末帧补足，两个窗口可能重叠。PyAV 按比例将短边缩放到 448 像素，再取中央正方形。解码器和缩放版本可能导致细微差异。
- `frames` 为模型采样位置数 16，不一定是 16 张不同画面。`startTime`、`endTime` 是最早、最晚采样帧的秒数。
- `logit` 是逐帧模型原始输出的中位数，`aiAtServed` 表示是否严格大于[发布方产品阈值 2.0797](https://huggingface.co/nakas/gpttrace-video-v8/blob/871aa986c6df888d35b6e7747d3d6b5eeac65226/config.json)。`score` 仅将该中位数用 sigmoid 映射到 0–1，**不是经过校准的生成概率**。
- 该模型面向整段生成的视频。精修素材可能误报；局部编辑、换脸、强压缩和短片可能漏检。仅有中段采样结果时，不能据此认定整片来源、生成工具或真实性。
