import { useEffect, useRef, useState, type ChangeEvent, type DragEvent } from 'react'
import {
  Cpu,
  FileCheck2,
  BookOpen,
  ScanEye,
  Sparkles,
  Eye,
  Layers,
  ScanSearch,
  Fingerprint,
  Copyright,
  FileDown,
  ArrowUpRight,
  RefreshCw,
  Check,
  Expand,
  ImagePlus,
  Film,
  Play,
  Video,
  CircleCheck,
  ChevronRight,
  LoaderCircle,
  ScanLine,
  Stamp as StampIcon,
  SquarePen,
  Info,
  X,
  FolderPlus,
} from 'lucide-react'
import { clock, frameState, isVideo, videoAccept } from './lib/video'
import { imageAccept, checks, dateText, findings, metadata, type Audit, type Asset } from './lib/audit'
import { Dialog } from './Dialogs'
import { NEAR_THRESHOLD } from './lib/similarity'

const icons = [Eye, Layers, Fingerprint, ScanSearch, Copyright]
const samples = [
  ['meadow', '夏日原野'],
  ['buddy', '绒毛伙伴'],
  ['journey', '海岸漫游'],
]

export function Picker({
  deep,
  onMode,
  choose,
  sample,
  busy,
}: {
  deep: boolean
  onMode: (value: boolean) => void
  choose: (files: File[]) => void
  sample: (path: string, name: string) => void
  busy: boolean
}) {
  const imageInput = useRef<HTMLInputElement>(null),
    videoInput = useRef<HTMLInputElement>(null)
  const [over, hover] = useState(false)
  const input = (e: ChangeEvent<HTMLInputElement>) => {
    choose(Array.from(e.target.files || []))
    e.target.value = ''
  }
  const drop = (e: DragEvent) => {
    e.preventDefault()
    hover(false)
    if (!busy) choose(Array.from(e.dataTransfer.files))
  }
  return (
    <section className="card left-card">
      <input
        ref={imageInput}
        aria-label="选择图片"
        type="file"
        hidden
        accept={imageAccept}
        disabled={busy}
        onChange={input}
      />
      <input
        ref={videoInput}
        aria-label="选择视频"
        type="file"
        hidden
        accept={videoAccept}
        disabled={busy}
        onChange={input}
      />
      <div
        className={'dropzone ' + (over ? 'dragging' : '')}
        onDragOver={(e) => {
          e.preventDefault()
          hover(true)
        }}
        onDragLeave={() => hover(false)}
        onDrop={drop}
        onClick={(e) => {
          if (e.target === e.currentTarget) imageInput.current?.click()
        }}
      >
        <img src="/upload.svg" alt="" draggable={false} className="upload-art" />
        <h2>{over ? '松开即可自查' : '拖拽图片或视频到此处'}</h2>
        <div className="formats">
          <span>JPG、PNG、WebP · 20 MB 以内</span>
          <i />
          <span>MP4、MOV、WebM · 200 MB 以内</span>
        </div>
        <div className="pick-buttons">
          <button
            type="button"
            className="primary choose"
            disabled={busy}
            onClick={() => imageInput.current?.click()}
          >
            <ImagePlus />
            选择图片
          </button>
          <button
            type="button"
            className="secondary choose"
            disabled={busy}
            onClick={() => videoInput.current?.click()}
          >
            <Video />
            选择视频
          </button>
        </div>
        <div className="paste">
          <span>
            支持 <kbd>Ctrl</kbd> + <kbd>V</kbd> 粘贴
          </span>
          <button
            className="mode-switch"
            aria-pressed={deep}
            disabled={busy}
            onClick={() => onMode(!deep)}
            title="标准模式最多抽取 5 帧，深度模式最多抽取 21 帧，耗时较长"
          >
            <i aria-hidden="true" />
            深度抽帧 · {deep ? '最多 21 帧' : '关'}
          </button>
        </div>
      </div>
      <div className="examples-label">试试示例作品</div>
      <div className="samples">
        {samples.map(([path, name]) => (
          <button
            key={path}
            disabled={busy}
            onClick={() => sample(path, name)}
            aria-label={'检查示例：' + name}
          >
            <img
              draggable="false"
              alt={name}
              src={'/samples/' + (path === 'journey' ? 'arch' : path) + '.png'}
            />
            {path === 'journey' && (
              <>
                <b className="play-icon">
                  <Play fill="currentColor" size={18} />
                </b>
                <b className="duration">00:06</b>
              </>
            )}
            <span>
              <ArrowUpRight size={17} />
            </span>
          </button>
        ))}
      </div>
    </section>
  )
}

export function Preview({
  url,
  progress,
  pause,
  file,
  report,
  clear,
  stamp,
  deepen,
  rights,
}: {
  url: string
  progress: string
  pause: boolean
  file: File | null
  report: Audit | null
  clear: () => void
  deepen: () => void
  stamp: () => void
  rights: () => void
}) {
  const [zoom, setZoom] = useState(false)
  const [selected, select] = useState(0)
  const player = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    if (pause) player.current?.pause()
  }, [pause])
  const video = report?.video
  const moving = file ? isVideo(file) : !!video
  const noPlayback = !!video && (!!video.software || !video.frames.length)
  const src = (!noPlayback && url) || video?.frames[selected]?.pic || report?.pic
  function jump(i: number) {
    select(i)
    if (!video || !player.current) return
    player.current.pause()
    player.current.currentTime = video.frames[i].time
  }
  return (
    <section className={'card preview left-card' + (moving ? ' movie' : '')}>
      <div className="flex file-row">
        <div className="icon-box blue">{moving ? <Film /> : <ImagePlus />}</div>
        <div className="grow trim">
          <h3 className="trim" title={file?.name || report?.name}>
            {file?.name || report?.name}
          </h3>
          <small>{report ? metadata(report) : moving ? progress || '正在解析视频…' : '正在解析图片…'}</small>
        </div>
        <button className="icon-btn" onClick={clear} aria-label={moving ? '关闭视频' : '关闭图片'}>
          <X size={21} />
        </button>
      </div>
      {moving && file && !noPlayback ? (
        <div className="picture player">
          <video
            ref={player}
            aria-label="视频预览"
            preload="auto"
            playsInline
            src={url || undefined}
            controls
          />
        </div>
      ) : (
        <button onClick={() => setZoom(true)} className="picture" aria-label="放大预览">
          <img src={src} alt="当前自查图片" />
          {report ? (
            <span className="corner">
              <Expand size={17} />
            </span>
          ) : (
            <div className="laser" />
          )}
        </button>
      )}
      {video && (
        <div className="film">
          <div className="flex spread timeline">
            <strong>
              {video.frames.length
                ? (video.mode === 'deep' ? '深度抽帧' : '抽帧检查') + ' · ' + video.frames.length + ' 帧'
                : '仅检查元数据'}
            </strong>
            {!!video.frames.length && file && video.mode !== 'deep' ? (
              <button className="text-button" onClick={deepen}>
                <ScanEye size={15} />
                深度复查 · 最多 21 帧
              </button>
            ) : (
              !!video.frames.length && <span>点击查看 · 绿色为检出</span>
            )}
          </div>
          {noPlayback && (
            <p className="soft-note">
              {video.software
                ? 'HEVC 本地软解 · 可逐帧查看，本浏览器暂不支持播放和补标。'
                : video.timedOut
                  ? '抽帧超时，已保留原片元数据检查结果。建议关闭深度抽帧后重试。'
                  : '本机未能解码视频，画面未检查。请在支持此编码的设备复核。'}
            </p>
          )}
          <div className={'frame-list' + (video.frames.length > 5 ? ' extended' : '')}>
            {video.frames.map((f, i) => {
              const state = frameState(f)
              const text = state === 'detected' ? '已检出' : state === 'notDetected' ? '未检出' : '受限'
              return (
                <button
                  key={f.time}
                  className={'video-frame ' + state}
                  aria-pressed={selected === i}
                  onClick={() => jump(i)}
                  aria-label={clock(f.time, true) + ' ' + text}
                  title={clock(f.time, true) + ' · ' + text}
                >
                  <img src={f.pic} alt="" />
                  {state === 'detected' && <CircleCheck size={17} className="hit" />}
                  {state === 'error' && <Info size={16} className="limited" />}
                  <span>{clock(f.time, true)}</span>
                </button>
              )
            })}
          </div>
        </div>
      )}
      <div className="preview-meta flex spread">
        <span>
          {file
            ? report
              ? '当前文件 · ' + dateText(report.time)
              : moving
                ? '正在抽帧，视频仅在本机读取'
                : '正在进行本地自查'
            : '历史缩略图 · ' + (report ? dateText(report.time) : '')}
        </span>
        <button className="text-button" onClick={clear}>
          <RefreshCw size={15} />
          {!report && moving ? '取消自查' : '重新选择'}
        </button>
      </div>
      <div className="twocol">
        {file ? (
          <button className="primary" disabled={!report || noPlayback} onClick={stamp}>
            <StampIcon />
            补充标识
          </button>
        ) : (
          <button className="primary" onClick={clear}>
            <ScanLine />
            新建自查
          </button>
        )}
        <button className="secondary" disabled={!report} onClick={rights}>
          <SquarePen />
          核对授权
        </button>
      </div>
      {zoom && (
        <Dialog title="图片预览" close={() => setZoom(false)} extra="large">
          <img className="zoom" src={src} alt="图片预览" />
        </Dialog>
      )}
    </section>
  )
}
export function ListPanel({
  traceSource,
  review,
  hasFile,
  report,
  busy,
  open,
  exportPdf,
  exporting,
}: {
  report: Audit | null
  busy: boolean
  open: (i: number) => void
  traceSource: () => void
  review: () => void
  hasFile: boolean
  exportPdf: () => void
  exporting: boolean
}) {
  const rows = report ? findings(report) : null
  return (
    <section className="card check-card">
      <div className="check-head flex spread">
        <h2 className="flex">
          <FileCheck2 size={22} />
          自查清单
        </h2>
        <span role="status" className={'pill ' + (report ? 'done' : busy ? 'active' : '')}>
          {busy ? <LoaderCircle size={14} className="spin" /> : report ? <Check size={14} /> : <i />}
          {report?.video && !report.video.frames.length
            ? '部分完成'
            : report
              ? '自查完成'
              : busy
                ? '自查中'
                : '等待上传'}
        </span>
      </div>
      <div className="check-items">
        {checks.map(([title, summary], i) => {
          const Icon = icons[i],
            row = rows?.[i]
          return (
            <button className="check-item" key={title} onClick={() => open(i)} disabled={busy}>
              <span className={'icon-box i' + i}>
                <Icon />
              </span>
              <span className="grow trim">
                <strong>{title}</strong>
                <small className={row ? 'trim' : ''}>{row?.summary || summary}</small>
              </span>
              {row ? (
                <span className={'state flex ' + row.tone}>
                  {row.state}
                  <ChevronRight size={15} />
                </span>
              ) : busy ? (
                <LoaderCircle className="spin active" size={18} />
              ) : (
                <span className="pending" />
              )}
            </button>
          )
        })}
      </div>
      {report && (
        <div className={hasFile || report.review ? 'review-entry' : ''}>
          <button className="source-cta" onClick={traceSource}>
            <Sparkles size={16} />
            {report.video ? '这个视频从哪来？' : '这张图片从哪来？'}
          </button>
          {(hasFile || report.review) && (
            <button className="source-cta review-open" onClick={review}>
              <Cpu size={16} />
              {report.review ? '查看模型复核' : '本机模型复核'}
            </button>
          )}
        </div>
      )}
      <button className="secondary export" disabled={!report || exporting} onClick={exportPdf}>
        {exporting ? <LoaderCircle className="spin" /> : <FileDown />}
        {exporting ? '正在生成报告…' : '导出自查报告'}
      </button>
    </section>
  )
}

const explain = [
  '使用本机 Tesseract 首读，按需用 PaddleOCR 复读，识别「AI 生成」「AI-generated」等明确文字声明。普通图标、平台标志和单独的 AI 字样不作为声明。',
  '检查视频 AIGC 标签以及图片 PNG 文本块、XMP 或 EXIF UserComment 等位置的 AIGC 信息，重点查看标识值、生成服务提供者和内容编号。压缩记录可能无法解析。',
  '查找 C2PA 容器和来源声明等特征。检测到的线索不代表签名有效或版权归属；未检出也不意味着作品缺少授权。',
  '仅比对本地图片及视频抽帧。SHA-256 相同表示文件一致；其余按边缘、亮度和色彩布局评分，达到 ' +
    NEAR_THRESHOLD +
    ' 分列为候选。相似度不是侵权概率。',
  '由你核对参考图片、字体、品牌形象及生成平台条款。可在自查完成后记录授权情况和证据编号。',
]
export function Detail({
  i,
  record,
  file,
  library,
  close,
  action,
  knowledge,
}: {
  i: number
  record: Audit | null
  file: File | null
  library: Asset[]
  close: () => void
  knowledge: () => void
  action: () => void
}) {
  const item = record && findings(record)[i]
  const cta =
    i === 3
      ? '管理素材库'
      : i === 4 && record
        ? '核对授权'
        : i < 2 && record && file && (!record.video || (record.video.frames.length && !record.video.software))
          ? '补充标识'
          : ''
  return (
    <Dialog title={checks[i][0]} close={close}>
      {item && (
        <div className="detail">
          <b className={item.tone}>{item.state}</b>
          <p>{item.detail}</p>
        </div>
      )}
      {i === 3 &&
        record &&
        record.matches.map((m) => {
          const asset = library.find((a) => a.id === m.id)
          return (
            <div key={m.id} className="flex match">
              {asset ? <img src={asset.pic} alt="候选" /> : <div className="removed">已移除</div>}
              <span className="grow trim" title={m.name}>
                {m.name}
              </span>
              <strong>
                {m.time !== undefined && m.score < 100 ? clock(m.time, true) + ' · ' : ''}
                {m.score === 100 ? '相同文件' : m.score + ' 分'}
              </strong>
            </div>
          )
        })}
      <p className="soft-box">
        <Info size={16} />
        {record?.video && i === 0
          ? '仅检查所列时间点，不检查语音或提示音。点选预览下方的抽帧可逐一核对。'
          : record?.video && i === 1
            ? '检查视频容器中的 AIGC 标识值、生成服务提供者和原始内容编号。转码或平台压缩可能导致元数据丢失。'
            : explain[i]}
      </p>
      <div className="dialog-actions">
        <button className="text-button knowledge-link" onClick={knowledge}>
          <BookOpen size={16} />
          相关知识
        </button>
        {cta ? (
          <button className="primary" onClick={action}>
            {i === 3 ? <FolderPlus /> : <StampIcon />}
            {cta}
          </button>
        ) : (
          <button className="primary" onClick={close}>
            知道了
          </button>
        )}
      </div>
    </Dialog>
  )
}
