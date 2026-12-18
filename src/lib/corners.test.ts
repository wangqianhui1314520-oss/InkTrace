import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Worker } from 'tesseract.js'
import { scanCorners } from './corners'

afterEach(() => vi.unstubAllGlobals())

function fixture(text: string, confidence: number, panel: boolean) {
  // A dark border with a light center region is only a trigger for OCR.
  const ctx = {
    canvas: { width: 1200, height: 800 },
    measureText: () => ({ width: 170 }),
    getImageData(_x: number, _y: number, w: number, h: number) {
      const data = new Uint8ClampedArray(w * h * 4).fill(255)
      if (panel)
        for (let j = 0; j < h; j++)
          for (let i = 0; i < w; i++) {
            if (i > w * 0.25 && i < w * 0.75 && j > h * 0.3 && j < h * 0.7) continue
            data.fill(20, 4 * (j * w + i), 4 * (j * w + i) + 3)
          }
      return { data }
    },
  } as unknown as CanvasRenderingContext2D
  vi.stubGlobal('document', {
    createElement: () => ({ getContext: () => ({ fillRect() {}, drawImage() {} }) }),
  })
  const recognize = vi.fn(async () => ({
    data: { blocks: [{ paragraphs: [{ lines: [{ text, confidence }] }] }] },
  }))
  return { ctx, recognize, worker: { recognize } as unknown as Worker }
}
describe('角标复查的证据门槛', () => {
  it('浅色画面无角标时不触发二次识别', async () => {
    const { ctx, worker, recognize } = fixture('AI 生成', 97, false)
    expect(await scanCorners(worker, ctx)).toBeUndefined()
    expect(recognize).not.toHaveBeenCalled()
  })
  it.each([
    ['AI 生成', 69],
    ['非 AI 生成', 95],
    ['AI', 98],
    ['版权声明', 95],
  ] as const)('不凭形状或低分文字作出结论：%s', async (text, confidence) => {
    const { ctx, worker } = fixture(text, confidence, true)
    expect(await scanCorners(worker, ctx)).toBeUndefined()
  })
  it('只接受明确声明', async () => {
    const { ctx, worker } = fixture('AI-generated', 95, true)
    expect(await scanCorners(worker, ctx)).toMatchObject({ found: true, method: 'ocr', confidence: 95 })
  })
})
