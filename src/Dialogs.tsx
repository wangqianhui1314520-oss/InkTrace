import { useEffect, useRef, useState, type ReactNode } from 'react'
import { X, Check, Download, ArrowUpRight, Info } from 'lucide-react'
import {
  type Audit,
  type Rights,
  rightsItems,
  videoRightsItems,
  rightsOptions,
  errorText,
  fileBase,
  download,
} from './lib/audit'
import { badge } from './lib/corners'
import { preserveLabel, writeLabel, readLabel } from './lib/labels'

export function Dialog({
  title,
  children,
  close,
  extra = '',
}: {
  title: string
  children: ReactNode
  close: () => void
  extra?: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className={extra}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.currentTarget === e.target) close()
      }}
    >
      <div className="dialog-body">
        <div className="flex spread dialog-title">
          <h2>{title}</h2>
          <button aria-label="关闭对话框" className="icon-btn" onClick={close}>
            <X size={20} />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}

export function Help({ close }: { close: () => void }) {
  return (
    <Dialog title="使用指南" close={close}>
      <section className="guide">
        <h3>01　选择原始文件</h3>
        <p>
          选择、拖入或粘贴一张图片（JPG、PNG、WebP，最大 20 MB）或一段视频（MP4、MOV、WebM，最大 200
          MB、4K）。请使用新版 Chrome 或 Edge，优先使用浏览器解码，部分 HEVC
          视频支持本地软解抽帧。基础检查读取已有声明，不据此鉴定真假。
        </p>
        <h3>02　查看标识与来源</h3>
        <p>
          点击自查项目查看依据。OCR 可能遗漏小字；C2PA 仅检查容器或特征，未验证证书、签名或权属。补标另存 PNG
          或 MP4。标准模式取首帧、10%、50%、90%
          和近片尾画面，极短视频会减少抽帧。担心短暂声明漏检时，开启深度抽帧（最多 21
          帧，耗时更长）。抽查不覆盖整片或音频内容。
        </p>
        <h3>03　比对素材，核对授权</h3>
        <p>
          先将参考图片或视频加入素材库，再与当前作品比对。相似度只覆盖本地素材。素材、字体、配乐和生成平台条款需要你逐项确认，可在备注里记录凭据。
        </p>
        <h3>04　导出报告并发布</h3>
        <p>
          报告只记录本次检查和你的核对情况，不是版权或合规证明。通过网络平台发布生成合成内容时，请主动声明并使用平台提供的标识功能。
        </p>
        <a href="https://www.cac.gov.cn/2025-03/14/c_1743654684782215.htm" target="_blank" rel="noreferrer">
          《人工智能生成合成内容标识办法》
          <ArrowUpRight size={15} />
        </a>
        <h3>05　核对来源</h3>
        <p>
          点右下角的星形助手查看生成方、传播水印、封装和素材库线索。可先在素材库登记作品页链接。文件声明和水印都不代表首发。助手默认在本机解释；在设置启用
          DeepSeek 后，发送时仅提交问题和分类摘要，不附带原片或文件名。
        </p>
        <h3>06　可选模型复核</h3>
        <p>
          基础检查在浏览器中运行。Tesseract 首读后，PaddleOCR 按需复读小字或未命中画面（视频最多 3
          帧）。在结果中选择「本机模型复核」，按需运行 GPTTrace、AEGIS 或 MARS 检查视频中段，或用
          UniversalFakeDetect 检查图片中心。SSCD
          只比对已存缩略图。启动后原片或缩略图交给本机服务，任务结束清除临时文件。模型分不是准确率；即使信号很弱也请保留原声明。
        </p>
        <div className="soft-box">
          图片和视频仅在本机处理。浏览器会保存缩略图、指纹和最近 30
          份自查记录，原文件不存入记录。可从素材库和自查记录中删除。
        </div>
      </section>
    </Dialog>
  )
}

export function Authorize({
  value,
  video,
  save,
  close,
}: {
  value: Rights
  video: boolean
  save: (r: Rights) => void
  close: () => void
}) {
  const [answers, set] = useState(value.answers),
    [note, setNote] = useState(value.note)
  const prompts = video
    ? [
        '引用的视频片段、转场与贴图是否允许使用？',
        '配乐、音效及配音有相应的授权吗？',
        '画面中的字体、品牌和肖像等是否获准使用？',
        '使用的模型和套餐是否允许预期用途？',
      ]
    : [
        '参考图、贴图等是否允许此次使用？',
        '字体许可是否覆盖发布或商用场景？',
        '相关形象、标识或肖像是否已获授权？',
        '使用的模型和套餐是否允许预期用途？',
      ]
  return (
    <Dialog title="版权授权核对" close={close}>
      <p className="hint">请根据实际用途与授权凭据填写，结果将记录在报告中。</p>
      {(video ? videoRightsItems : rightsItems).map((key, i) => (
        <label className="choice" key={key}>
          <span>
            {key}
            <small>{prompts[i]}</small>
          </span>
          <select
            value={answers[i]}
            onChange={(e) => set(answers.map((v, k) => (i === k ? Number(e.target.value) : v)))}
          >
            {rightsOptions.map((v, j) => (
              <option key={v} value={j}>
                {v}
              </option>
            ))}
          </select>
        </label>
      ))}
      <label className="field">
        授权备注（选填）
        <textarea
          rows={3}
          placeholder="如：素材来源、订单号、授权范围或待确认事项"
          maxLength={120}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </label>
      <div className="dialog-actions">
        <button className="secondary" onClick={close}>
          取消
        </button>
        <button className="primary" onClick={() => save({ answers, note: note.trim() })}>
          <Check />
          保存核对结果
        </button>
      </div>
    </Dialog>
  )
}

function draw(image: HTMLImageElement, canvas: HTMLCanvasElement, word: string, pos: number) {
  const w = (canvas.width = image.naturalWidth),
    h = (canvas.height = image.naturalHeight)
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('浏览器未启用画布。')
  ctx.drawImage(image, 0, 0)
  if (!word) return
  const { fs, x, y, width, height } = badge(ctx, w, h, word, pos)
  ctx.fillStyle = 'rgba(9,17,33,.84)'
  ctx.beginPath()
  ctx.roundRect(x, y, width, height, fs * 0.29)
  ctx.fill()
  ctx.fillStyle = 'white'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(word, x + width / 2, y + height * 0.53)
}

export function Stamp({
  file,
  url,
  record,
  close,
  onDone,
}: {
  file: File
  url: string
  record: Audit
  close: () => void
  onDone: (f: File) => void
}) {
  const [pos, setPos] = useState(0),
    [word, setWord] = useState('AI 生成')
  const [visible, toggle] = useState(true),
    [implicit, setImplicit] = useState(false)
  const [producer, setProducer] = useState(''),
    [code, setCode] = useState('')
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [ready, setReady] = useState(false)
  const canvas = useRef<HTMLCanvasElement>(null)
  const original = record.label
  const video = record.video
  const [percent, setPercent] = useState(0)
  const task = useRef<AbortController | null>(null)
  useEffect(() => () => task.current?.abort(), [])
  const cancel = () => {
    if (busy && !video) return
    task.current?.abort()
    close()
  }
  useEffect(() => {
    setReady(false)
    const image = new Image()
    image.onload = () => {
      if (!canvas.current) return
      try {
        draw(image, canvas.current, visible ? word : '', pos)
        setReady(true)
      } catch (err) {
        setError(errorText(err))
      }
    }
    image.onerror = () => setError('加载原图失败。')
    image.src = video?.frames[0].pic || url
    return () => {
      image.onload = image.onerror = null
    }
  }, [url, visible, word, pos, video])
  async function apply() {
    setBusy(true)
    setError('')
    try {
      if (video) {
        const controller = (task.current = new AbortController())
        setPercent(0)
        const [{ stampVideo }, { makeVideoLabel, videoMetadata }] = await Promise.all([
          import('./lib/videoExport'),
          import('./lib/videoMetadata'),
        ])
        controller.signal.throwIfAborted()
        const raw = original
          ? (await videoMetadata(file)).raw
          : implicit
            ? makeVideoLabel(producer, code)
            : undefined
        if (original && !raw) throw Error('原视频的隐式标识未能完整读取，请核对源文件。')
        const output = await stampVideo(file, {
          word: visible ? word : '',
          pos,
          metadata: raw,
          signal: controller.signal,
          progress: (n) => setPercent(Math.round(n * 100)),
        })
        controller.signal.throwIfAborted()
        download(output, output.name)
        onDone(output)
        return
      }
      const needsRender = visible || record.format !== 'PNG'
      const png = needsRender
        ? await new Promise<Blob>((resolve, reject) =>
            canvas.current!.toBlob(
              (b) => (b ? resolve(b) : reject(Error('导出失败，请缩小图片尺寸。'))),
              'image/png',
            ),
          )
        : file
      let blob = png
      if (original || implicit) {
        const raw = await png.arrayBuffer()
        const arr = original ? preserveLabel(raw, await file.arrayBuffer()) : writeLabel(raw, producer, code)
        if (!readLabel(arr.buffer)?.complete) throw Error('隐式标识回读失败，请核对生成信息。')
        blob = new Blob([arr], { type: 'image/png' })
      }
      const output = new File([blob], fileBase(file.name) + '-已标识.png', { type: 'image/png' })
      download(output, output.name)
      onDone(output)
    } catch (e) {
      if (task.current?.signal.aborted) return
      setError(errorText(e))
      setBusy(false)
    }
  }
  const blocked = !!original && !original.complete
  return (
    <Dialog title={video ? '补充视频标识' : '补充作品标识'} close={cancel} extra="stamp">
      <div className="stamp-preview">
        <canvas ref={canvas} />
      </div>
      <fieldset disabled={busy} className="stamp-fields">
        <label className="tick">
          <input type="checkbox" checked={visible} onChange={(e) => toggle(e.target.checked)} />
          显式标识<span>{video ? '全程显示角标 · 上方为首帧预览' : '在画面上添加声明'}</span>
        </label>
        {visible && (
          <div className="twocol">
            <select aria-label="标识内容" value={word} onChange={(e) => setWord(e.target.value)}>
              {['AI 生成', 'AI 合成', 'AI-generated'].map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
            <select aria-label="标识位置" value={pos} onChange={(e) => setPos(+e.target.value)}>
              {['右下角', '左下角', '右上角', '左上角'].map((t, i) => (
                <option value={i} key={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>
        )}
        <label className="tick">
          <input
            type="checkbox"
            disabled={!!original}
            checked={!!original || implicit}
            onChange={(e) => setImplicit(e.target.checked)}
          />
          隐式标识
          <span>
            {original ? '保留原 AIGC 信息' : video ? '在 MP4 中写入生成信息' : '在 PNG 中写入生成信息'}
          </span>
        </label>
        {implicit && (
          <>
            <div className="twocol">
              <input
                value={producer}
                maxLength={128}
                onChange={(e) => setProducer(e.target.value)}
                placeholder="生成服务提供者"
                aria-label="生成服务提供者"
              />
              <input
                value={code}
                maxLength={128}
                onChange={(e) => setCode(e.target.value)}
                placeholder="原始内容编号"
                aria-label="原始内容编号"
              />
            </div>
            <p className="mini">
              仅用于确认由 AI 生成且有权标注的作品。请按原始记录填写，未知时勿勾选。写入
              Label=1，首次传播字段同生成字段。
            </p>
          </>
        )}
      </fieldset>
      <p className="soft-box">
        <Info size={16} />
        {blocked
          ? '原有隐式记录异常，请先向生成方核对。'
          : (record.c2pa ? '检测到 C2PA 特征。' : '') +
            (video
              ? '另存为 MP4 并保留音轨。字幕、内容凭证等信息可能丢失或失效，请保留原件。'
              : '将另存 PNG，不覆盖原件。重绘可能丢失 EXIF、内容凭证或使原签名失效，请留存原文件。')}
      </p>
      {busy && video && <progress aria-label="本地视频导出进度" max="100" value={percent} />}
      {error && <p role="alert">{error}</p>}
      <div className="dialog-actions">
        <button className="secondary" disabled={busy && !video} onClick={cancel}>
          取消
        </button>
        <button
          className="primary"
          disabled={
            busy ||
            !ready ||
            blocked ||
            (!visible && !implicit) ||
            (implicit && (!producer.trim() || !code.trim()))
          }
          onClick={apply}
        >
          <Download />
          {busy ? (video ? '导出中 ' + percent + '%' : '正在生成…') : '下载并复查'}
        </button>
      </div>
    </Dialog>
  )
}
