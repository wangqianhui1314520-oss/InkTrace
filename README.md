
# 印迹 InkTrace · 图片与视频版 1.0.0（SAIG 2026 · #25）

> 面向创作者的图片 / 视频「发布前 AIGC 自查」工具：识别画面 AI 声明、读取文件 AIGC 标识、对照本地素材库提示相似画面，可导出 PDF 报告。

**配套材料：** [一页说明](一页说明.md) ｜ [20 张图片实测集](实测20张/实测记录.md)（20/20）｜ [演示视频](docs/demo.mp4) ｜ [7 张界面截图](docs/screenshots/) ｜ [示例素材](public/samples/)

## 一、评委速览

| 检查项 | 状态 | 说明 |
| --- | --- | --- |
| 📱 手机适配 | ✅ 达标 | `src/style.css` 响应式，窄屏可用 |
| 🌗 白色 / 深色双主题 | ✅ 达标 | `src/theme.css`（深色覆盖）+ `public/theme-init.js`（首屏写入）+ 页头按钮，localStorage 记忆，跟随系统（本轮新增） |
| 🐙 提交到 GitHub | ✅ 达标 | 即本仓库（公开），Apache-2.0 |
| 🧾 代码管理 | ✅ 达标 | Git 历史完整；`tests/` 10 个 node 测试、`src/lib/*.test.ts` 单测 |
| 🤖 AI 模型声明 | ✅ 已写明 | 浏览器内 Tesseract OCR 默认；可选本机模型复核：PaddleOCR PP-OCRv5 mobile、GPTTrace v8、AEGIS、UniversalFakeDetect（见 `ml/`），默认不上云 |
| 🖥️ 前后端分离 | ✅ 达标 | 前端 React+TS+Vite（`src/` → `dist-video/`）；本机后端 `serve.mjs`（`/api/models`、`/api/assistant`），仅 127.0.0.1 |
| 🗄️ 数据库 | ❌ 未使用 | 无数据库：数据保存在浏览器本地存储与导出文件（本机服务不落库） |
| 🎬 演示视频 | ✅ 在库 | [docs/demo.mp4](docs/demo.mp4)（74 秒 · 1280×720）；`public/samples/journey.mp4` 是示例视频素材；`docs/screenshots/` 有 7 张截图 |

## 二、项目亮点

- **图片 + 视频都能查**：识别画面中的 AI 声明、读取文件里的 AIGC 标识、本地素材库相似比对、配乐/字体授权核对、补充标识并导出 PDF 报告。
- **帧级定位**：点选绿色标记的帧可定位到视频中的声明；「这个视频从哪来？」给出生成方与传播线索。
- **可选本机模型复核**：Tesseract 首读 + PaddleOCR 复读；视频选 GPTTrace v8 / AEGIS，图片选 UniversalFakeDetect，GPU 非必需。
- **公开对照实验**：CivicBench 3 段 AI 生成 + 3 段真实发布会，诚实披露结果。
- 默认在浏览器内完成检查，不向云端发送原片。

## 三、文件清单与说明

| 文件 / 目录 | 说明 |
| --- | --- |
| `README.md` | 本文件 + 原说明 |
| `index.html` | Vite 入口（引入 `/theme-init.js`） |
| `package.json` / `tsconfig.json` / `.prettierrc` | 前端依赖、TS 配置、格式化配置 |
| `serve.mjs` | 本机服务（127.0.0.1:4177）：静态页 + `/api/models` + `/api/assistant`，服务 `dist-video/` |
| `models.mjs` | 本机模型服务（PaddleOCR 复读、GPTTrace v8 / AEGIS / UniversalFakeDetect 复核） |
| `assistant.mjs` | 本机「这个视频从哪来」助手问答 |
| `启动印迹.cmd` | Windows 一键启动 |
| `LICENSE` / `NOTICE` / `THIRD_PARTY.txt` | 许可与第三方声明 |
| `src/` | 前端源码：`App.tsx`、`Workbench.tsx`、`Review.tsx`、`Assistant.tsx`、`Dialogs.tsx`、`Knowledge.tsx`、`main.tsx`、`style.css`、`theme.css`、`assistant.css`、`review.css`、`knowledge.css`；`src/lib/` 42 个模块（`audit.ts` 审计、`formats.ts` 格式、`signatures.ts` 标识解析、`verdict.ts` 判定、`platforms.ts`、`paddle.ts`/`paddle.worker.ts` OCR、`corners.ts` 角标检测与单测） |
| `public/` | `mark.svg`、`upload.svg`、`theme-init.js`、`samples/`（arch.png、buddy.png、meadow.png、journey.mp4） |
| `ml/` | 可选本机模型说明与安装：`trace.md`/`trace_local.py`（GPTTrace v8）、`aegis.md`/`aegis_local.py`、`mars.md`/`mars_local.py`（UniversalFakeDetect）、`vision_local.py`、`setup_*.py`、`aegis/` 模型定义 |
| `docs/screenshots/` | 7 张实拍截图 `01-home.png`–`07-registry.png` |
| `一页说明.md` | 一页速览：验收对应、准确率自测、5 分钟演示与已知限制 |
| `实测20张/` | 20 张图片实测集与全部证据：`images/` 20 张图、`truth.json` 真值、`result20.json` / `result20.log` 结果、`实测记录.md`、导出登记表 CSV、`screenshots/` 5 张、`t25_corpus.py` / `t25_run20.py` 脚本（20/20 判断正确） |
| `tests/` | `browser.mjs`、`formats.mjs`、`video.mjs`、`models-api.mjs`、`assistant-api.mjs` 等 10 个测试 |
| `tools/` | `benchmark-video.mjs`、`check-service.mjs`、`notices.mjs`、`prepare-ocr.mjs`、`prepare-paddle.mjs` |

---

<!-- ===== 以下为原 README 正文 ===== -->

# 印迹 InkTrace · 图片与视频版 1.0.0

印迹 InkTrace 是一款面向创作者的图片与视频发布前自查工具。它能识别画面中的 AI 声明、读取文件里的 AIGC 标识，并对照本地素材库提示相似画面。创作者可以核对配乐、字体等授权，补充标识并导出 PDF 报告。默认在浏览器内检查；可选的模型复核交给本机进程，不向云端发送原片。

**快速体验：** 打开应用，点击示例「海岸漫游」。点选绿色标记的帧就能定位到视频中的声明，再点「这个视频从哪来？」查看生成方和传播线索。未检出标识不代表没有使用 AI，画面比对也不等于认定侵权。

## 从 GitHub 源码运行

使用 Node.js 24+，在仓库根目录执行：

```sh
npm ci
npm run build
npm start
```

打开 <http://127.0.0.1:4177/>。仓库已随附 OCR 权重：`public/ocr/`（Tesseract 核心 + 中英语言包 + HEVC 解码，29.5 MB）与 `public/paddle/`（PaddleOCR PP-OCRv5 mobile det/rec ONNX + ONNX Runtime WASM，32.3 MB），`npm run build` 直接复用本地文件、不再联网下载；只有 `npm ci` 安装 npm 依赖时需要联网。构建后即可在本机离线自查。若下载的是 GitHub 自动生成的源码压缩包，也先执行上述构建步骤。

## 1.0 新增：本机模型复核

普通检查仍可离线使用。Tesseract 首读后，对未检出或文字分数不足 85 的画面按需用 [PaddleOCR PP-OCRv5 mobile](https://github.com/PaddlePaddle/PaddleOCR) 复读，视频最多复读 3 帧。采用本地 ONNX Runtime Web，不需要把帧传给外部 OCR。仓库已随附 `public/paddle/` 的 PP-OCRv5 mobile 权重与字典（`prepare-paddle.mjs` 按 SHA-256 校验后直接复用，不再联网下载）；如需重新获取，可用 `npm run prepare:paddle -- 模型包目录` 读取两个官方 tar（需 tar 工具）。12 张固定文字测试（6 个肯定声明、6 个反例）在同机 Chromium 上旧版 9/12、新版 12/12。这是小规模文字回归，不是视频真伪准确率。

识别完成后，点击「本机模型复核」勾选项目。视频优先选择 GPTTrace v8，未安装时选择 AEGIS；图片选择 UniversalFakeDetect。GPU 并非必需。点击开始才将文件或缩略图传给本机 127.0.0.1 服务，任务串行运行，可以停止。结果写入本机历史，另附在 PDF 复核页。临时副本在任务结束时删除；强制终止服务可能在系统临时目录残留 inktrace-job-*。不自动向 DeepSeek 发送模型结果。

| 可选模型 | 检查内容 | 使用限制 |
| --- | --- | --- |
| [GPTTrace v8](ml/trace.md) | 视频中段 8 帧连续采样 + 8 帧间隔采样，逐帧 logit 取中位数 | 关注整段生成。局部修改、换脸、转码均可能漏检；短片可能有重复帧 |
| [AEGIS](ml/aegis.md) | 视频中段约 4 秒取 16 帧，整段生成信号 | 不是换脸检测，片段不足或平台转码会影响分数 |
| [MARS](ml/mars.md) | 中段隔帧取最多 64 帧，检查合成和篡改 | CPU 可能耗时数分钟，峰值时刻仅为贡献最高的抽样点 |
| [UniversalFakeDetect](https://github.com/WisconsinAIVision/UniversalFakeDetect) | 原图中心 224×224，用 CLIP ViT-L/14 和预训练线性头 | 需两边至少 224 像素。可能漏掉新型生成图片，尤其插画及局部编辑 |
| [SSCD](https://github.com/facebookresearch/sscd-copy-detection) | 取当前最多 8 幅缩略图，对照素材库靠前的最多 40 份、合计最多 40 幅参考缩略图 | 仅列余弦最相似项，不表示是同一作品，不作权属认定 |

四个分类器给出未经本地校准的模型分。0.15 及以下为弱信号，强信号界线一般为 0.85，GPTTrace 则使用[模型卡](https://huggingface.co/nakas/gpttrace-video-v8)的 served 界线（logit 2.0797，经 sigmoid 约为 0.889），中间区域不作判断；仅为显示分段，不是准确率或生成概率。每种模型单独呈现，不对分数取平均，不根据模型分自动认定真实、生成或版权归属。声明与模型不一致时应向提供方索取原片或创作记录。

### 视频对照：把未决也计入分母

从 [CivicBench](https://huggingface.co/datasets/kurbanintelligencelab/CivicBench) 取 3 段 AI 生成的虚构发布会和 3 段真实发布会。两项模型独立运行，结果如下；不是该数据集官方评测，也不是对所有短视频的准确率估计。

| 输入 | 模型 | 生成组强信号 | 实拍组弱信号 | 未决 | 与标签一致 |
| --- | --- | --- | --- | --- | --- |
| 原样片 | GPTTrace v8 | 2/3 | 3/3 | 1 | 5/6 |
| 原样片 | AEGIS | 2/3 | 3/3 | 1 | 5/6 |
| 同一组截短并压缩 | GPTTrace v8 | 1/3 | 3/3 | 2 | 4/6 |
| 同一组截短并压缩 | AEGIS | 1/3 | 3/3 | 2 | 4/6 |

- 生成组分别取 Mochi、Wan 2.1、Wan 2.2 的 briefing 0000、0001、0004，实拍组取三场不同发布会片段。同类主题，但原始编码和时长并不一致。
- 复测统一截取起始 16 帧采样点（12 fps），缩放至 640×360，H.264 CRF 28。改变的不止码率，不能把结果差异归因于某一个因素。两轮是同一批视频，不计为 12 个独立样本。
- 另用 [DeepAction](https://huggingface.co/datasets/faridlab/deepaction_v1) 的 CogVideoX5B、RunwayML、Veo 各一个生成样例试跑。AEGIS 三段均为弱信号，GPTTrace 均为强信号。[GPTTrace 模型卡](https://huggingface.co/nakas/gpttrace-video-v8)列出训练源包括 DeepAction，这组仅用于排查漏检，不用于估计泛化能力。

### 在其他电脑安装可选权重

Windows x64，使用 64 位 Python 3.12，建议给系统盘预留 10 GB；首装需联网。模型与 Python 运行环境位于当前用户的 `%LOCALAPPDATA%\InkTrace`，不跟随源码或预构建包分发。Vite 开发服务器不提供本机复核接口，请用 `npm start`。已完成安装的电脑无需重装。

```powershell
py -3.12 -I -B ml/setup_aegis.py
py -3.12 -I -B ml/setup_vision.py
py -3.12 -I -B ml/setup_mars.py
py -3.12 -I -B ml/setup_trace.py
```

图片与 SSCD 共用第一步的 PyTorch 环境，MARS 可独立安装，GPTTrace 复用 MARS 的 Python 环境。四个脚本均可加 `--mirror` 仅替换 Hugging Face 下载地址，校验相同哈希。若机器没有 py 启动器，请替换为本机 Python 3.12 的完整路径。推理期间不自动下载模型。卸载请先退出应用，再移除上述目录下的 aegis、vision、trace 和 mars 子目录。

若有 NVIDIA 显卡，装完 GPTTrace 后可选 `py -3.12 -I -B ml/setup_trace.py --directml` 尝试显卡加速；`--cpu` 切回 CPU。只影响 GPTTrace。详见[安装和复核说明](ml/trace.md)。

![本机视频模型复核](docs/screenshots/06-review.png)

## AI 溯源助手

[![视频溯源 · 内置示例](docs/screenshots/05-assistant.png)](docs/screenshots/05-assistant.png)

1. **核对来源**：在自查结果中点「这个视频从哪来？」或右下角星光按钮。助手分开列出文件中的生成方声明、传播方声明、作品页地址、抽帧水印、微信封装和本地素材匹配。编号未映射时保留为代码。水印可能来自二次传播，微信封装也不等于在微信首发。
2. **找回已知作品**：在「素材库」添加已知原片，点「登记来源链接」。支持抖音、快手、哔哩哔哩和 YouTube 的 HTTPS 完整作品页，不解析分享短链接或跟踪参数。检查新文件时，助手展示最接近的素材和已登记的链接。链接只在本地保存，不自动访问，手动打开后请对照画面、账号和发布时间。
3. **离线问答**：直接询问来源、标识或授权。默认走本机规则和知识库，不调用云端。不做全网反查，不认定首发者或版权人。
4. **可选 DeepSeek**：用 `npm run build` 和 `npm start` 启动，进入「助手设置」，填入自己的 API Key，点击「启用 DeepSeek」。也可以在启动前通过进程环境变量 `DEEPSEEK_API_KEY` 配置，这时页面可留空后启用。Vite 开发服务器不提供助手接口。请勿把密钥提交到仓库、粘贴到问题或截图中。页面输入的密钥仅留在当前页内存，切回本机或刷新即可清除。刷新不会移除服务端环境变量。
5. **联网范围**：启用后，每次发送问题时，本机服务向 [DeepSeek V4.1 Flash](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/)（`deepseek-flash`）提交该条问题及类别和计数摘要，可能产生费用。不附加视频、图片、文件名、原始 OCR、账号、链接、编号或授权备注。问题按原文发送，请自行去掉敏感信息。模型只解释摘要，不负责辨认画面；回答与本机证据分开显示。服务不可用时由本机规则回答。

**是否需要训练？** 读取文件标识和比对已知素材不需要重新训练。文字识别已使用 Tesseract 的预训练中英文数据。如需分析无标识作品，可选装本机模型，结果只作参考。压缩、裁切、转码和人为修改均可能造成误判；测试通过率不是实际检测准确率。

## 前后端截图

| 前端 · 自查首页 | 前端 · 视频抽帧与标识 |
| --- | --- |
| [![自查首页](docs/screenshots/01-home.png)](docs/screenshots/01-home.png) | [![视频检测](docs/screenshots/02-video.png)](docs/screenshots/02-video.png) |
| **后端 · HTTP 请求实测** | **后端 · Node.js 服务源码** |
| [![服务实测](docs/screenshots/03-service.png)](docs/screenshots/03-service.png) | [![服务源码](docs/screenshots/04-source.png)](docs/screenshots/04-source.png) |

服务端仅监听本机，分发静态资源并提供可选的文字助手接口 `/api/assistant` 和本机复核接口 `/api/models`。基础检测和生成报告由浏览器执行。保持应用运行，在另一终端执行 `node tools/check-service.mjs`，可在 `.evidence/service.html` 查阅实测报告和对应的 [serve.mjs](serve.mjs) 源码。截图使用内置示例，不含个人素材。

## 使用预构建包启动

- Windows：安装 Node.js 22.12+ 或 24+，完整解压，双击「启动印迹.cmd」。也可在本目录执行 `node serve.mjs`，使用新版 Chrome / Edge 打开 <http://127.0.0.1:4177/>。
- 预构建包自带网页、示例和本地 OCR，无需安装开发依赖。请勿直接打开 dist-video/index.html。关闭终端或 Ctrl+C 可停止当前服务。
- 此版默认端口 4177，旧图片版 4176 的素材与历史记录不会被清空。不同地址、端口和浏览器配置不共享本地数据。端口可用 PowerShell 设置，例如 `$env:PORT=4178; node serve.mjs`。

## 检测能力与限制

- 选片前打开「深度抽帧」，或在标准报告里点「深度复查」。标准最多 5 帧，深度保留原有采样点并增加片头片尾与中段采样，最多 21 帧。深度模式耗时较长，点击取消后不会写入本次记录。
- 部分 HEVC / H.265 MP4、MOV 可通过本地 WASM 软件解码抽帧。软件解码不提供原片播放与补标。浏览器无法解码或抽帧超出 3 分钟时，有效视频轨仍可独立检查原文件元数据与 SHA-256；「部分完成」不表示没检测到画面声明。
- 增加知识库：5 个主题、12 条本地问答，可从项目详情跳转。官方原文需手动点击后联网查看。
- 识别肯定的生成声明，过滤否定、疑似、讨论和教程等语句。无明确声明的普通水印不算 AIGC 标识。只对单行 OCR 分数至少 70 的清晰文字作出肯定判断；小字、错字、跨行、纯图标、语音或转码后的声明可能遗漏。
- 按 [GB 45438—2025 附录 E](https://www.tc260.org.cn/zgwabwtzggfile/1742009439794081593/1742009439794081593.pdf#page=17) 区分 Label 的 1（声明为生成合成）、2（可能）、3（疑似），后两种列为待复核。同时对部分视频传播字段提取线索，不认证生成方身份、声明真伪、传播链完整性或版权归属。补标不能替代[抖音平台主动声明](https://trust.douyin.com/article/69831756697378034)。

## 视频自查

1. 点击「选择视频」或拖入静态图片/视频。也可点击带播放符号的 6 秒「海岸漫游」示例。单个视频上限 200 MB，长边不超过 4096、总像素不超过 4096×2160。支持浏览器可解码的 MP4、MOV、WebM；优先使用 H.264 + AAC 的 MP4。
2. 标准模式在浏览器内检查首帧、10%、50%、90%、接近片尾的画面，极短片会合并相近时间点。绿色勾表示识别到明确的 AI 声明，点选缩略图可定位原片。首个命中点不是字幕开始时间。未检出不代表全片无标识。基础检查不识别语音提示和音乐版权，也不鉴定作品真伪。
3. 点击「隐式标识」可查看视频文件级 AIGC 标签的生成方、内容编号等信息。支持 MP4/MOV 的常见标签以及 WebM SimpleTag。仅在 MP4/MOV 检查部分 C2PA 容器特征，未验证签名、证书。异常的既有记录会阻止重写。
4. 点击「补充标识」可将声明加在整个视频的四个角之一，另存为 MP4。可填写有依据的生成服务提供者和原始内容编号，新增隐式标签；已有的完整 AIGC 标签会保留。补标后自动复查。保留原文件，转码可能影响画质、字幕、C2PA 签名或其他元数据。导出会检查音视频轨道数量；依赖浏览器的 WebCodecs 编码能力。导出超过 200 MB 或编码不兼容时可缩小源文件后重试。
5. 在「素材库」添加图片或视频，用 SHA-256 识别相同文件，在参考图片和视频抽帧间寻找近似画面。点击「核对授权」记录素材、配乐与人声、字体和肖像等的核对情况。视频报告为 A4 PDF，首页列出文件哈希和结果，后续每页最多 5 帧，保留全部抽查时间、画面及识别依据。

## 图片和记录

- 静态 JPG、PNG、WebP，单张最大 20 MB、3600 万像素、长边 16384。识别可见文字及 PNG tEXt、未压缩 iTXt、常见 XMP / EXIF UserComment。补标另存为 PNG。图片基础报告为一页 PDF。完成模型复核后，图片、视频报告各追加一页。
- 中英文 OCR 接受文字分数至少 70 的明确声明；漏检时对部分深底角标二次识别。首次补标写入 Label=1，首次传播字段同生成方，未知信息请勿虚构。
- 素材每批最多 50 份。除文件哈希外，按双向差异哈希、亮度结构、颜色布局评分，85 分起列为候选，低信息纯色图只比对相同文件。相似分数不是侵权概率，未做全网检索或自动确权。
- 文件不上传到云端。IndexedDB 保存最近 30 份自查记录和本地素材的文件名、缩略图或抽帧、指纹、检测及人工核对信息，不保存原文件。素材库和自查记录可分别清空。历史报告只展示当时的抽查画面，如需重播或补标请重新选择原文件。转发报告前请确认备注和画面适合披露。
- 登记表导出：「素材库」的「导出登记表」生成素材来源登记表，逐条列出名称、类型、时长、SHA-256、登记时间、来源链接与登记状态；「自查记录」的「导出登记表」生成作品自查登记表，含五项检查状态、四项授权核对明细、备注、关联素材及其来源链接。两者都是带 UTF-8 BOM 的 CSV，可用 Excel 直接打开；以 `= + - @` 开头的文件名会加前缀，避免被表格软件当作公式。在素材库登记的来源链接会自动出现在命中作品的登记表行里。界面见 [登记表导出](docs/screenshots/07-registry.png)。
- 自查不替代权利核实或发布平台的声明功能。参考：[《人工智能生成合成内容标识办法》](https://www.cac.gov.cn/2025-03/14/c_1743654684782215.htm)。

## 二次开发

基于 [AigcChecker](https://github.com/Deeplorex/AigcChecker) 的检测引擎，使用 React、TypeScript、Vite、Tesseract.js、Mediabunny 和 pdf-lib。第三方说明见 NOTICE、LICENSE 与 THIRD_PARTY.txt。

使用 Node.js 24+：`npm ci`，`npm run dev`。生产构建：`npm run build`，输出 dist-video；`npm start`。依赖变动时执行 `node tools/notices.mjs` 更新声明。单测：`npm test`。启动生产版后，在另一终端安装 Playwright Chromium 或设置 CHROME 为浏览器路径，再执行 `npm run e2e` 和 `npm run test:assistant`。后者使用内置视频和模拟响应，不需要密钥，不验证账户状态或实际模型质量。设置 NO_LABEL 指向无标识的测试视频，可额外验证从无标签到双标识的流程。测试使用隔离浏览器配置，输出位于 .evidence/。

`npm run test:models` 检查模型服务请求校验、串行运行、取消和临时副本清理。安装可选模型并启动正式服务后，`npm run e2e:models` 使用内置样例验证真实推理，设置 `$env:FULL_REVIEW=1` 可额外运行耗时较长的 MARS。`$env:PORT=4177; node tests/ocr-benchmark.mjs` 可复跑当前版本的 12 张文字样图。若 4186 端口同时运行 0.4.0，清除 PORT 后运行同一脚本可进行两版对比。

如有明确标签的视频，按 `generated_*.mp4`（整段文生视频）与 `real_*.mp4`（相机拍摄）命名，在本地执行 `node tools/benchmark-video.mjs 目录 trace`，将 trace 换成 aegis 可在同一组样片上对照。工具输出逐条 SHA-256、原始分、命中/误报/漏报/未决和失败数。只有强信号对应生成或弱信号对应实拍才算与标签一致，未决也计入分母；人工编辑、来源不明或混合作品请另行评估。
