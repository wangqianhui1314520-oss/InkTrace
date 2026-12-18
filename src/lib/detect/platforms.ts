import type { Worker } from 'tesseract.js'
import type { OcrLine } from './visible-label'

type Box = { x0: number; y0: number; x1: number; y1: number }
type Line = OcrLine & { bbox?: Box }

function compact(text: string) {
  return text.normalize('NFKC').replace(/[\s\u200b-\u200d\ufeff]/g, '').replaceAll('號', '号')
}

// Exact branded account stamps, not standalone logos, handles or mentions.
// The only values returned are fixed platform names; never retain the OCR text.
export function accountPlatform(text: string) {
  if (text.length > 128) return
  const s = compact(text)
  const account = /^(抖音|快手|小红书|哔哩哔哩|微信视频)号:@?[a-z0-9_][a-z0-9_.-]{2,31}$/i.exec(s)
  if (account) return account[1] === '微信视频' ? '微信视频号' : account[1]
  if (/^TikTok:?@[a-z0-9_][a-z0-9_.]{2,31}$/i.test(s)) return 'TikTok'
}

function platform(line: OcrLine, searchCard: boolean) {
  if (!(line.confidence >= 70 && line.confidence <= 100) || line.text.length > 128) return
  const account = accountPlatform(line.text)
  if (account) return account
  const s = compact(line.text)
  if (!searchCard || /[不非没勿别?]|教程|如何|禁止|无法/.test(s)) return
  return /^.{0,2}(抖音|快手|小红书|哔哩哔哩)搜索.{0,16}$/.exec(s)?.[1]
}

function inCorner(box: Box, w: number, h: number) {
  return (box.x0 < w * 0.22 || box.x1 > w * 0.78) && (box.y0 < h * 0.23 || box.y1 > h * 0.77)
}

// Only a matching separate search field + lower prompt can count as an end
// card. One line that merely tells viewers to search is not enough.
function searchField(lines: Line[], h: number) {
  return lines.some((l) => l.bbox && l.bbox.y1 < h * 0.75 && l.confidence >= 80 && compact(l.text) === '搜索')
}

export async function scanPlatforms(
  worker: Worker,
  context: CanvasRenderingContext2D,
  lines: Line[],
): Promise<string[]> {
  const { width: w, height: h } = context.canvas
  const hits = new Set<string>()
  const search = searchField(lines, h)
  let candidate: { box: Box; prompt: boolean } | undefined
  for (const line of lines) {
    if (!line.bbox || line.text.length > 128) continue
    const box = line.bbox
    const s = compact(line.text)
    const prompt = search && box.y0 >= h * 0.6 && /(?:音|手|书|哩)搜索/.test(s)
    if (!prompt && !inCorner(box, w, h)) continue
    const hit = platform(line, prompt)
    if (hit) hits.add(hit)
    if (candidate || line.confidence < 40) continue
    // Light text on moving backgrounds can break the brand into a separate
    // line. A shape or number only triggers a retry, never a platform finding.
    if (prompt || /^(?:.{1,8}:)?[0-9]{5,24}.{0,2}$/.test(s)) candidate = { box, prompt }
  }
  if (hits.size || !candidate) return [...hits]

  // One small high-contrast reread at most, on the same worker. No retries
  // for blank frames, unstructured text, or an already-confirmed platform.
  const { box, prompt } = candidate
  const left = Math.max(0, box.x0 - w * 0.12)
  const top = Math.max(0, box.y0 - 8)
  const width = Math.min(w, box.x1 + w * 0.01) - left
  const height = Math.min(h, box.y1 + 8) - top
  if (!(width > 0 && height > 0 && height <= h * 0.16)) return []
  const scale = Math.min(prompt ? 1.5 : 1, 1280 / width, 240 / height)
  const stripe = document.createElement('canvas')
  stripe.width = Math.round(width * scale + 24)
  stripe.height = Math.round(height * scale + 24)
  const ctx = stripe.getContext('2d')
  if (!ctx) return []
  ctx.fillStyle = 'white'
  ctx.fillRect(0, 0, stripe.width, stripe.height)
  ctx.filter = 'invert(1) contrast(2)'
  ctx.drawImage(context.canvas, left, top, width, height, 12, 12, stripe.width - 24, stripe.height - 24)
  const { PSM } = await import('tesseract.js')
  try {
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_LINE })
    const { data } = await worker.recognize(stripe, {}, { text: true })
    const hit = platform(data, prompt)
    return hit ? [hit] : []
  } finally {
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT })
  }
}
