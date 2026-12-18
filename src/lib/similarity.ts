const SIDE = 9
const N = SIDE * SIDE
export const NEAR_THRESHOLD = 85

// Plain fields keep a batch of fingerprints serializable without the original files.
export type Fingerprint = {
  sha256: string
  rgb: number[]
  luminance: number[]
  variance: number
  dHash: string
}

type Match = { score: number; kind: 'exact' | 'near' | 'other' }

/** Build a two-axis difference hash and retain the coarse colour layout.
 * Input is the 9 × 9 RGBA grid, composited on white by the browser. */
export function fromGrid(sha256: string, pixels: Uint8ClampedArray): Fingerprint {
  if (pixels.length !== N * 4) throw new Error('图片采样尺寸不正确')
  const rgb: number[] = []
  const luminance: number[] = []
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i],
      g = pixels[i + 1],
      b = pixels[i + 2]
    rgb.push(r, g, b)
    luminance.push(Math.round(0.299 * r + 0.587 * g + 0.114 * b))
  }
  // Ignore tiny gradient changes caused by recompression in otherwise flat areas.
  const direction = (delta: number) => (delta > 4 ? '+' : delta < -4 ? '-' : '.')
  let dHash = ''
  for (let i = 0; i < N; i++) {
    if (i % SIDE !== 0) dHash += direction(luminance[i] - luminance[i - 1])
    if (i >= SIDE) dHash += direction(luminance[i] - luminance[i - SIDE])
  }
  const mean = luminance.reduce((sum, x) => sum + x, 0) / N
  const centered = luminance.map((x) => x - mean)
  const variance = centered.reduce((sum, x) => sum + x * x, 0) / N
  return { sha256, rgb, luminance: centered, variance, dHash }
}

export function compare(a: Fingerprint, b: Fingerprint): Match {
  if (a.sha256 && a.sha256 === b.sha256) return { score: 100, kind: 'exact' }
  // Flat swatches share identical difference hashes; only trust byte matches for them.
  if (Math.min(a.variance, b.variance) < 25) return { score: 0, kind: 'other' }

  // Absolute rather than squared error keeps a small corner label from
  // overwhelming the rest of an otherwise unchanged image.
  let contrast = 0,
    difference = 0,
    error = 0,
    changed = 0
  for (let i = 0; i < N; i++) {
    contrast += Math.abs(a.luminance[i]) + Math.abs(b.luminance[i])
    difference += Math.abs(a.luminance[i] - b.luminance[i])
  }
  for (let i = 0; i < N * 3; i++) error += Math.abs(a.rgb[i] - b.rgb[i])
  for (let i = 0; i < a.dHash.length; i++) {
    if (a.dHash[i] === b.dHash[i]) continue
    changed += a.dHash[i] === '.' || b.dHash[i] === '.' ? 0.5 : 1
  }

  // A ranking heuristic, not a probability. Reserve 100 for identical file hashes.
  const structure = Math.max(0, 1 - difference / contrast)
  const colour = Math.max(0, 1 - error / (N * 3 * 80))
  const edges = 1 - changed / a.dHash.length
  const score = Math.min(99, Math.round(45 * structure + 30 * colour + 25 * edges))
  return { score, kind: score >= NEAR_THRESHOLD ? 'near' : 'other' }
}

function canvas(width: number, height: number) {
  const element = document.createElement('canvas')
  element.width = width
  element.height = height
  const ctx = element.getContext('2d')
  if (!ctx) throw new Error('浏览器未启用图片处理功能')
  ctx.imageSmoothingQuality = 'high'
  return ctx
}

async function decode(file: File) {
  const bitmap = await createImageBitmap(file)
  try {
    const scale = Math.min(1, 320 / Math.max(bitmap.width, bitmap.height))
    const width = Math.max(1, Math.round(bitmap.width * scale))
    const height = Math.max(1, Math.round(bitmap.height * scale))
    const ctx = canvas(width, height)
    ctx.drawImage(bitmap, 0, 0, width, height)
    return ctx.canvas
  } finally {
    bitmap.close()
  }
}

// Concurrent thumb() and fingerprint() share a decode, not a permanent pixel cache.
const pending = new WeakMap<File, Promise<HTMLCanvasElement>>()
function preview(file: File) {
  const existing = pending.get(file)
  if (existing) return existing
  const task = decode(file).finally(() => pending.delete(file))
  pending.set(file, task)
  return task
}

export async function thumb(file: File): Promise<string> {
  return (await preview(file)).toDataURL('image/webp', 0.85)
}

export async function sha256(file: File) {
  if (!globalThis.crypto?.subtle) throw new Error('请通过 HTTPS 或 localhost 打开，以启用 SHA-256 校验')
  const hash = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export async function fingerprint(file: File): Promise<Fingerprint> {
  const [digest, image] = await Promise.all([sha256(file), preview(file)])
  const ctx = canvas(SIDE, SIDE)
  ctx.fillStyle = 'white'
  ctx.fillRect(0, 0, SIDE, SIDE)
  ctx.drawImage(image, 0, 0, SIDE, SIDE)
  return fromGrid(digest, ctx.getImageData(0, 0, SIDE, SIDE).data)
}
