// PP-OCRv5 mobile (PaddlePaddle) via ONNX Runtime Web, in an isolated worker.
// Horizontal captions only: preserve the whole row, including possible qualifiers.
import type { InferenceSession } from 'onnxruntime-web'
import type { OcrLine } from './visible-label'
import type { PaddleLine } from './paddle'

const root = new URL('/paddle/', self.location.origin).href
async function load() {
  const ort: typeof import('onnxruntime-web') = await import(/* @vite-ignore */ root + 'ort.wasm.min.mjs')
  ort.env.logLevel = 'error'
  ort.env.wasm.numThreads = 1
  ort.env.wasm.wasmPaths = root
  const session = (name: string) =>
    ort.InferenceSession.create(root + name + '.onnx', { executionProviders: ['wasm'], logSeverityLevel: 3 })
  const det = await session('det')
  // Most unlabelled frames need detection only. Do not load the 16 MB
  // recognizer until the detector actually sees a line.
  async function loadRecognizer() {
    const rec = await session('rec')
    const dict: string[] = await (await fetch(root + 'dict.json')).json()
    return { rec, dict }
  }
  let rec: ReturnType<typeof loadRecognizer> | undefined
  return { ort, det, recognizer: () => (rec ??= loadRecognizer()) }
}
let models: ReturnType<typeof load> | undefined

// DB probability map -> horizontal extents. Do not crop a sentence down to
// a positive fragment or concatenate widely separated fragments as evidence.
function rows(map: Float32Array, w: number, h: number) {
  const regions = []
  let top = 0,
    left = w,
    right = -1,
    hits = 0,
    score = 0
  for (let y = 0; y <= h; y++) {
    let count = 0
    for (let x = 0; y < h && x < w; x++) {
      const p = map[y * w + x]
      if (p <= 0.3) continue
      score += p
      left = Math.min(x, left)
      right = Math.max(x, right)
      count++
    }
    if (count) {
      hits += count
      continue
    }
    const size = y - top
    if (size >= 4 && right - left > size && score >= 0.6 * hits) {
      let gap = 0,
        longest = 0
      for (let x = left; x <= right; x++) {
        gap++
        for (let i = top; i < y; i++)
          if (map[i * w + x] > 0.3) {
            gap = 0
            break
          }
        longest = Math.max(longest, gap)
      }
      if (longest < size * 2) {
        const x0 = Math.max(0, left - size)
        const x1 = Math.min(w, right + size + 1)
        const y0 = Math.max(0, top - 0.53 * size)
        const y1 = Math.min(h, y + 0.53 * size)
        regions.push({ x0, y0, w: x1 - x0, h: y1 - y0, edge: Math.min(top, h - y) })
      }
    }
    top = y + 1
    left = w
    right = -1
    hits = score = 0
  }
  // Bound memory and time even on screenshots with many text rows.
  return regions.sort((a, b) => a.edge - b.edge).slice(0, 8)
}

// Greedy CTC decoding: skip blank and collapse adjacent duplicates.
function decode(data: Float32Array, dict: string[]): OcrLine {
  let text = '',
    previous = 0,
    score = 0,
    count = 0
  for (let offset = 0; offset < data.length; offset += dict.length) {
    let index = 0
    for (let i = 1; i < dict.length; i++) if (data[offset + i] > data[offset + index]) index = i
    if (index && index !== previous) {
      text += dict[index]
      score += data[offset + index]
      count++
    }
    previous = index
  }
  return { text, confidence: count ? (100 * score) / count : 0 }
}

async function read(image: ImageData) {
  const { ort, det, recognizer } = await (models ??= load())
  const source = new OffscreenCanvas(image.width, image.height)
  source.getContext('2d')!.putImageData(image, 0, 0)
  const scale = Math.min(1, 960 / Math.max(image.width, image.height))
  const units = (v: number) => Math.max(1, Math.round((v * scale) / 32)) * 32
  const w = units(image.width),
    h = units(image.height)
  const sx = image.width / w,
    sy = image.height / h
  async function infer(
    session: InferenceSession,
    width: number,
    height: number,
    box = { x0: 0, y0: 0, w, h },
  ) {
    const target = new OffscreenCanvas(width, height)
    const ctx = target.getContext('2d')!
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, width, height)
    ctx.drawImage(source, box.x0 * sx, box.y0 * sy, box.w * sx, box.h * sy, 0, 0, width, height)
    const { data } = ctx.getImageData(0, 0, width, height)
    // Model inputs are BGR, channel-first. Recognition pads normalized pixels with zero.
    const stride = session === det ? width : Math.max(320, width)
    const plane = stride * height
    const pixels = new Float32Array(3 * plane)
    const mean = session === det ? [0.485, 0.456, 0.406] : [0.5, 0.5, 0.5]
    const std = session === det ? [0.229, 0.224, 0.225] : [0.5, 0.5, 0.5]
    for (let c = 0; c < 3; c++)
      for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++)
          pixels[c * plane + y * stride + x] = (data[4 * (y * width + x) + 2 - c] / 255 - mean[c]) / std[c]
    const input = new ort.Tensor('float32', pixels, [1, 3, height, stride])
    const outputs = await session.run({ [session.inputNames[0]]: input })
    const result = outputs[session.outputNames[0]]
    const values = result.data
    if (!(values instanceof Float32Array)) throw Error('Unexpected OCR output type')
    return { data: values, dims: result.dims }
  }
  const map = await infer(det, w, h)
  if (map.data.length !== w * h) throw Error('Unexpected detection dimensions')
  const lines: PaddleLine[] = []
  for (const box of rows(map.data, w, h)) {
    const { rec, dict } = await recognizer()
    const width = Math.min(960, Math.ceil((48 * box.w * sx) / (box.h * sy)))
    const output = await infer(rec, width, 48, box)
    if (output.dims[2] !== dict.length) throw Error('Invalid recognition dictionary')
    const line = decode(output.data, dict)
    if (line.text) lines.push({ ...line, centerY: (box.y0 + box.h / 2) * sy })
  }
  return lines
}

self.onmessage = async ({ data }: MessageEvent<ImageData>) => {
  try {
    self.postMessage(await read(data))
  } catch {
    self.postMessage(null)
  }
}
