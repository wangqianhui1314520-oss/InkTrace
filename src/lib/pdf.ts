import { PDFDocument, PageSizes, StandardFonts, rgb } from 'pdf-lib'

import type { Audit } from './audit'
import { names, titles, evidenceLabel, evidenceScope, scoreText, evidenceSummary, ocrReview } from './review'
import { clock, frameState, type VideoInfo } from './video'
export type PdfInput = {
  video?: VideoInfo
  review?: Audit
  name: string
  time: string
  meta: string
  sha256: string
  pic: string
  rows: { title: string; state: string; detail: string }[]
  rights: string[]
  note: string
}

const width = 1240,
  height = 1754,
  margin = 76
const right = width - margin,
  span = right - margin
const blue = '#3864ef',
  ink = '#19233b',
  body = '#3d4d68',
  muted = '#586a85'
const title = 'AIGC 作品标识与版权自查报告'
const brand = '印迹 InkTrace'
const fonts = 'Arial, "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif'

// Break by Unicode code point, including filenames and IDs with no spaces.
function lines(ctx: CanvasRenderingContext2D, value: string, limit: number, count: number) {
  const text = value
    .replace(/[\u202a-\u202e\u2066-\u2069]/gu, '')
    .replace(/\s+/gu, ' ')
    .trim()
  const result: string[] = []
  let current = ''
  for (const char of text) {
    if (ctx.measureText(current + char).width <= limit) {
      current += char
      continue
    }
    if (result.length === count - 1) {
      const chars = Array.from(current)
      while (chars.length && ctx.measureText(chars.join('') + '…').width > limit) chars.pop()
      return [...result, chars.join('') + '…']
    }
    result.push(current)
    current = char.trimStart()
  }
  return [...result, current]
}

async function thumbnail(url: string) {
  if (!url.startsWith('data:image/')) return null
  const image = new Image()
  image.src = url
  try {
    await image.decode()
    return image.naturalWidth && image.naturalHeight ? image : null
  } catch {
    return null
  }
}

const framesPerPage = 5
async function render(data: PdfInput, pageNumber = 1) {
  const framesOnly = pageNumber > 1
  const checked = data.review?.review ? Object.values(data.review.review) : []
  const pageCount =
    1 + Math.ceil((data.video?.frames.length ?? 0) / framesPerPage) + Number(checked.length > 0)
  const modelPage = checked.length > 0 && pageNumber === pageCount
  // A4 at 300 dpi. Draw Chinese with local fonts, without fetching font assets.
  const canvas = document.createElement('canvas')
  canvas.width = width * 2
  canvas.height = height * 2
  const context = canvas.getContext('2d')
  if (!context) throw new Error('浏览器未启用图片处理功能')
  const ctx = context
  ctx.scale(2, 2)
  ctx.textBaseline = 'middle'
  ctx.imageSmoothingQuality = 'high'

  function box(x: number, y: number, w: number, h: number, fill: string, radius = 0) {
    ctx.fillStyle = fill
    ctx.beginPath()
    ctx.roundRect(x, y, w, h, radius)
    ctx.fill()
  }
  function text(
    value: string,
    x: number,
    y: number,
    size: number,
    color: string,
    maxWidth: number,
    weight = 400,
    count = 1,
    align: CanvasTextAlign = 'left',
  ) {
    ctx.font = `${weight} ${size}px ${fonts}`
    ctx.fillStyle = color
    ctx.textAlign = align
    const parts = lines(ctx, value, maxWidth, count)
    const lineHeight = Math.round(size * 1.42)
    const top = y - ((parts.length - 1) * lineHeight) / 2
    parts.forEach((part, i) => ctx.fillText(part, x, top + i * lineHeight))
  }
  function section(number: string, label: string, y: number) {
    text(number, margin, y, 28, blue, 46, 700)
    text(label, margin + 56, y, 31, ink, 660, 700)
  }

  box(0, 0, width, height, '#ffffff')
  box(margin, 72, 52, 52, blue, 14)
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.lineWidth = 5
  ctx.strokeStyle = '#ffffff'
  ctx.beginPath()
  ctx.moveTo(89, 98)
  ctx.lineTo(98, 107)
  ctx.lineTo(115, 89)
  ctx.stroke()
  text(brand, 144, 99, 32, ink, 360, 700)
  text('生成时间  ' + data.time, right, 99, 21, muted, 620, 400, 1, 'right')
  text(modelPage ? '本机模型复核' : framesOnly ? '视频抽帧明细' : title, margin, 194, 51, ink, span, 700)
  if (modelPage && data.review) {
    text(data.name + ' · ' + data.meta, margin, 268, 23, body, span)
    text(ocrReview(data.review), margin, 324, 22, muted, span)
    const compact = checked.length > 3
    checked.forEach((e, i) => {
      const top = 375 + i * (compact ? 208 : 267)
      box(margin, top, span, compact ? 196 : 238, '#f2f6ff', 12)
      text(names[e.id] + ' · ' + titles[e.id], 100, top + 44, 26, ink, 730, 700)
      text(scoreText(e), right - 28, top + 44, 26, blue, 310, 700, 1, 'right')
      text(evidenceLabel(e), 100, top + (compact ? 83 : 101), 23, body, span - 50, 600)
      text(
        evidenceScope(e),
        100,
        top + (compact ? 126 : 166),
        compact ? 20 : 22,
        muted,
        span - 50,
        400,
        compact ? 2 : 3,
      )
    })
    section('03', '如何理解结果', 1236)
    text(evidenceSummary(data.review), margin, 1320, 24, ink, span, 600, 3)
    text(
      '模型分不是准确率或生成概率。0.15 及以下为弱信号，0.85 及以上为强信号（GPTTrace 约为 0.889），未经本地校准。模型不覆盖全部时段，可能误报或漏检，不替代原始标识。SSCD 仅为相似度排名。',
      margin,
      1495,
      23,
      body,
      span,
      400,
      4,
    )
  } else if (framesOnly && data.video) {
    text(data.name + '   ·   ' + data.meta, margin, 271, 23, body, span)
    text(
      (data.video.software ? 'HEVC 本地软解 · ' : '') +
        (data.video.mode === 'deep' ? '深度' : '标准') +
        '抽帧 · 仅核对所列时间点，不覆盖全部画面、语音或配乐。',
      margin,
      320,
      22,
      muted,
      span,
    )
    const start = (pageNumber - 2) * framesPerPage
    for (const [i, frame] of data.video.frames.slice(start, start + framesPerPage).entries()) {
      const top = 368 + i * 242
      const state = frameState(frame)
      const hit = state === 'detected'
      box(margin, top, span, 214, i % 2 ? '#f6f8fc' : '#f0f5ff', 12)
      const img = await thumbnail(frame.pic)
      if (img) {
        const scale = Math.min(320 / img.naturalWidth, 180 / img.naturalHeight)
        const w = img.naturalWidth * scale,
          h = img.naturalHeight * scale
        ctx.drawImage(img, 256 - w / 2, top + 107 - h / 2, w, h)
      }
      text(clock(frame.time, true), 455, top + 61, 30, ink, 250, 700)
      text(
        hit ? '已检出' : state === 'notDetected' ? '未检出' : '识别受限',
        770,
        top + 61,
        25,
        hit ? '#087356' : body,
        300,
        700,
      )
      text(
        hit
          ? 'OCR：' + frame.wm?.text + '  ·  文字分数 ' + frame.wm?.confidence + '/100'
          : state === 'notDetected'
            ? '本帧未识别到明确的 AI 声明。'
            : '此帧未完成文字识别，请人工检查。',
        455,
        top + 135,
        23,
        body,
        655,
        400,
        2,
      )
    }
  } else {
    box(margin, 252, span, 218, '#f2f6ff', 18)
    box(100, 276, 202, 170, '#ffffff', 10)
    const pic = await thumbnail(data.pic)
    if (pic) {
      const scale = Math.min(190 / pic.naturalWidth, 158 / pic.naturalHeight)
      const w = pic.naturalWidth * scale,
        h = pic.naturalHeight * scale
      ctx.drawImage(pic, 201 - w / 2, 361 - h / 2, w, h)
    } else {
      text('暂无预览', 201, 361, 20, muted, 180, 400, 1, 'center')
    }
    text(data.name, 330, 301, 29, ink, 804, 700)
    text(data.meta, 330, 348, 22, body, 804)
    text('SHA-256', 330, 395, 19, blue, 804, 700)
    // The full hash is added as selectable PDF text below.
    if (!data.sha256) text('未计算', 330, 427, 20, muted, 804)

    section('01', '检查结果', 535)
    box(margin, 575, span, 57, '#f2f5fa', 8)
    text('检查项目', 100, 604, 21, muted, 190, 700)
    text('状态', 310, 604, 21, muted, 170, 700)
    text('依据与说明', 510, 604, 21, muted, 620, 700)
    data.rows.slice(0, 5).forEach((row, index) => {
      const y = 679 + index * 95
      text(row.title, 100, y, 23, ink, 189, 700, 2)
      text(row.state, 310, y, 22, blue, 176, 700, 2)
      text(row.detail, 510, y, 19, body, 630, 400, 3)
      box(margin, y + 47, span, 1.5, '#dde4f0')
    })

    section('02', '授权核对记录', 1171)
    text('由用户填写', right, 1171, 21, muted, 250, 400, 1, 'right')
    data.rights.slice(0, 4).forEach((entry, i) => {
      const y = 1235 + i * 43
      box(81, y - 4, 9, 9, blue, 3)
      text(entry, 108, y, 23, body, span - 40)
    })

    box(margin, 1410, span, 172, '#f5f7fb', 14)
    text('备注', 102, 1446, 23, ink, 180, 700)
    text(data.note.trim() || '未填写', 102, data.note.trim() ? 1516 : 1498, 22, body, span - 52, 400, 3)
  }
  box(margin, 1621, span, 1.5, '#d7dfec')
  text('本报告仅供发布前自查，不认证版权归属，也不构成侵权或合规结论。', margin, 1665, 21, muted, span - 134)
  text(pageNumber + ' / ' + pageCount, right, 1665, 21, muted, 120, 700, 1, 'right')

  try {
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error('报告图像生成失败'))),
        'image/jpeg',
        0.97,
      )
    })
  } finally {
    canvas.width = canvas.height = 0
  }
}

export async function makePdf(data: PdfInput): Promise<Blob> {
  const image = await render(data)
  const pdf = await PDFDocument.create()
  pdf.setTitle(title)
  pdf.setCreator(brand)
  pdf.setProducer(brand)
  const page = pdf.addPage(PageSizes.A4)
  const size = page.getSize()
  const background = await pdf.embedJpg(await image.arrayBuffer())
  page.drawImage(background, { x: 0, y: 0, ...size })
  if (data.sha256) {
    const font = await pdf.embedFont(StandardFonts.Courier)
    const scale = size.width / width
    page.drawText(data.sha256, {
      font,
      size: Math.min(20, 804 / font.widthOfTextAtSize(data.sha256, 1)) * scale,
      x: 330 * scale,
      y: (1 - 434 / height) * size.height,
      color: rgb(0.1, 0.14, 0.23),
    })
  }
  const pages =
    Math.ceil((data.video?.frames.length ?? 0) / framesPerPage) +
    Number(!!data.review?.review && Object.keys(data.review.review).length > 0)
  for (let i = 0; i < pages; i++) {
    const extra = pdf.addPage(PageSizes.A4)
    const evidence = await render(data, 2 + i)
    const content = await pdf.embedJpg(await evidence.arrayBuffer())
    extra.drawImage(content, { x: 0, y: 0, ...size })
  }
  const bytes = await pdf.save()
  return new Blob([new Uint8Array(bytes)], { type: 'application/pdf' })
}
