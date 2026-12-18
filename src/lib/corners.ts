// InkTrace: inspect dark caption panels only as a second pass after full-frame OCR.
// A candidate still requires a recognized declaration and the same confidence threshold.
import type { Worker } from 'tesseract.js'
import { findVisibleAiLabel } from './detect/visible-label'

export function badge(ctx: CanvasRenderingContext2D, w: number, h: number, word: string, pos: number) {
  const unit = Math.min(w, h)
  const fs = Math.max(1, Math.round(unit * 0.06))
  ctx.font = '600 ' + fs + 'px Arial, "Microsoft YaHei", sans-serif'
  const width = Math.ceil(ctx.measureText(word).width + fs * 0.87)
  const height = Math.round(fs * 1.58),
    pad = Math.round(unit * 0.031)
  const x = pos % 2 === 0 ? w - width - pad : pad,
    y = pos < 2 ? h - height - pad : pad
  return { fs, x, y, width, height }
}

function excerpt(ctx: CanvasRenderingContext2D, w: number, h: number, pos: number, word: string) {
  const { x, y, width, height } = badge(ctx, w, h, word, pos)
  const margin = Math.round(height * 0.08)
  const sw = width - margin * 2,
    sh = height - margin * 2
  const { data } = ctx.getImageData(x + margin, y + margin, sw, sh)
  let bright = 0,
    border = 0,
    lightBorder = 0
  for (let i = 0; i < data.length; i += 4) {
    const offset = i / 4,
      col = offset % sw,
      row = Math.floor(offset / sw)
    if (data[i + 3] < 190) return
    const value = (data[i] + data[i + 1] * 2 + data[i + 2]) / 4
    if (row === 0 || row === sh - 1 || col === 0 || col === sw - 1) {
      border++
      if (value > 100) lightBorder++
    }
    if (value > 165) bright++
  }
  if (lightBorder > border * 0.05 || bright < sw * sh * 0.045 || bright > sw * sh * 0.52) return
  const stripe = document.createElement('canvas')
  stripe.width = sw + 2 * margin
  stripe.height = sh + 2 * margin
  const out = stripe.getContext('2d')!
  out.fillStyle = 'white'
  out.fillRect(0, 0, width, height)
  out.filter = 'invert(1) contrast(1.8)'
  out.drawImage(ctx.canvas, x + margin, y + margin, sw, sh, margin, margin, sw, sh)
  return { stripe, left: x + margin, top: y + margin, right: x + margin + sw, bottom: y + margin + sh }
}

export async function scanCorners(
  worker: Worker,
  ctx: CanvasRenderingContext2D,
  accept?: (text: string, box: { left: number; top: number; right: number; bottom: number }) => boolean,
) {
  if (!ctx.canvas || !ctx.getImageData) return
  const { width: w, height: h } = ctx.canvas
  if (Math.min(w, h) < 200) return
  for (const pos of [0, 1, 2, 3]) {
    for (const word of ['AI-generated', 'AI 生成']) {
      const strip = excerpt(ctx, w, h, pos, word)
      if (!strip) continue
      const { data } = await worker.recognize(strip.stripe, {}, { blocks: true, text: true })
      const lines = (data.blocks ?? []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines))
      const result = findVisibleAiLabel(lines)
      if (result.found && result.text && (!accept || accept(result.text, strip))) return result
      // Do not narrow an apparent longer caption: skipping a negation would change its meaning.
      break
    }
  }
}
