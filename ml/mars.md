# 印迹 · 本机 MARS 视频抽样检测

需要 Windows x64 和 64 位 Python 3.12。在应用根目录用 PowerShell 执行：

```powershell
py -3.12 -I -B ml/setup_mars.py
$python = "$env:LOCALAPPDATA\InkTrace\mars\venv\Scripts\python.exe"
& $python -I -B ml/mars_local.py --check
& $python -I -B ml/mars_local.py public/samples/journey.mp4
```

没有 `py` 启动器时，用 3.12 的 `python.exe` 完整路径替代 `py -3.12`。首次安装会从 PyPI 安装锁定版本的二进制依赖，下载约 1.59 GB 的 [FP32 ONNX 模型](https://huggingface.co/vector-institute/mars/tree/9baf809130e64f1f9792c43bf3033e53b2b9678c)，校验 SHA-256 后启用。中断后重跑即可续传权重。若 Hugging Face 连接超时，可执行 `py -3.12 -I -B ml/setup_mars.py --mirror`，仅权重改从 hf-mirror.com 获取，校验值相同。模型、依赖和安装临时文件位于 `%LOCALAPPDATA%\InkTrace\mars`，不放入代码仓库。退出应用后移除这个目录即可卸载该可选组件。

检查与推理均在本机离线运行。检查成功返回 `{"ready":true}`；完整推理需要数 GB 可用内存，CPU 可能耗时数分钟。失败时进程返回非零退出码，不能按零分处理。

## 输出解读

采用 [Vector Institute MARS](https://github.com/VectorInstitute/mars) 的预训练模型（Apache-2.0），按[模型卡](https://huggingface.co/vector-institute/mars)做 RGB 全帧双三次缩放和归一化。为了限制 CPU 开销，印迹只测一个片段，优先取中段；长度或帧率未知时从开头取。每两帧取一帧，最多 64 帧；短片重复末帧补齐，用有效帧数屏蔽补帧。这与官方整片遍历并对所有片段取平均的评估方式不同。

- `score` 是该片段的原始 `fake_prob`，范围 0–1，未经校准。模型同时面向合成视频和人脸操纵，不判定具体生成工具，也不能据此认定作品真假。
- `frames` 是实际采样帧数，不含补帧。时间戳可用时，`startTime`、`endTime` 分别为第一和最后一个采样帧的秒数。
- 可选的 `peakTime` 是正向贡献最大的一帧的秒数，供定位复核，不代表操纵发生或开始的确切时间。
