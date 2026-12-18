import { accountPlatform } from './platforms'
import { findVisibleAiLabel, type OcrLine } from './visible-label'
import type { WatermarkResult } from './types'

export type PaddleLine = OcrLine & { centerY: number }
type FirstLine = OcrLine & { bbox?: { y0: number; y1: number } }

const compact = (text: string) =>
  text.normalize('NFKC').toLowerCase().replace(/[\s‐‑‒–—-]/g, '').replace(/a[l1]/g, 'ai')

// Compare only matching substrings, never veto a different declaration.
// Low-confidence text may preserve an explicit negation/account, not prove a hit.
export function lostContext(candidate: string, original: OcrLine) {
  const label = compact(candidate)
  const row = compact(original.text)
  const start = row.indexOf(label)
  if (!label || start < 0 || row.length <= label.length) return false
  if (accountPlatform(original.text)) return true
  if (original.confidence >= 70) return !findVisibleAiLabel([original]).found
  const prefix = row.slice(0, start)
  return /(?:非|并非|並非|不是|并不是|不属于|未使用|没有使用|不是由|未由|not|non|never|without|n['’]t)[:：,，]*$/.test(prefix)
}

// One worker per image/video. Keep the successful Tesseract pass even if a
// secondary model is missing, the device lacks WASM SIMD, or inference stalls.
export function paddlePass() {
  let worker: Worker | undefined
  let cancel: (() => void) | undefined
  let remaining = 3
  function dispose() {
    remaining = 0
    worker?.terminate()
    worker = undefined
    cancel?.()
  }
  async function review(
    ctx: CanvasRenderingContext2D,
    first: WatermarkResult,
    deadline: number,
    previous: FirstLine[] = [],
  ): Promise<WatermarkResult> {
    if (!remaining || !ctx.getImageData || (first.found && (first.confidence ?? 0) >= 85)) return first
    const budget = Math.min(12_000, deadline - Date.now() - 500)
    if (budget < 500) return first
    remaining--
    try {
      worker ??= new Worker(new URL('./paddle.worker.ts', import.meta.url), { type: 'module' })
      const active = worker
      const { width, height } = ctx.canvas
      const image = ctx.getImageData(0, 0, width, height)
      const lines = await new Promise<PaddleLine[] | null>((resolve) => {
        const timer = setTimeout(() => finish(null), budget)
        function finish(value: PaddleLine[] | null) {
          clearTimeout(timer)
          cancel = undefined
          active.onmessage = active.onerror = active.onmessageerror = null
          resolve(value)
        }
        cancel = () => finish(null)
        active.onmessage = ({ data }) => finish(data)
        active.onerror = active.onmessageerror = cancel
        active.postMessage(image, [image.data.buffer])
      })
      if (!lines) throw Error('Paddle unavailable')
      const second = findVisibleAiLabel(
        lines.filter((line) => !accountPlatform(line.text) && !previous.some((prior) =>
          prior.bbox && line.centerY >= prior.bbox.y0 && line.centerY <= prior.bbox.y1 &&
          lostContext(line.text, prior),
        )),
      )
      if (second.found) return { ...second, paddle: 'hit' }
      return { ...first, paddle: 'checked' }
    } catch {
      dispose()
      return { ...first, paddle: 'unavailable' }
    } finally {
      if (!remaining) dispose()
    }
  }
  return { review, dispose }
}
