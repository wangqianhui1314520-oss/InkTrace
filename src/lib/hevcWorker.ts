import { HEVCDecoder, type HEVCFrame } from '@hevcjs/core/decoder'
import type { DecodeBatch } from './hevc'

const scope = self as unknown as {
  HEVCDecoderModule?: () => unknown
  onmessage: (e: MessageEvent<DecodeBatch>) => void
  postMessage: (data: ImageData[] | null, transfer?: Transferable[]) => void
}

async function loadModule() {
  const glue = new URL('/ocr/hevc-decode.js', self.location.origin).href
  const [{ default: factory }, response] = await Promise.all([
    import(/* @vite-ignore */ glue),
    fetch('/ocr/hevc-decode.wasm.txt', { mode: 'same-origin' }),
  ])
  if (!response.ok) throw Error('HEVC module unavailable')
  // Provide the decoder's factory hook with the instantiated local module.
  // Manual loading is intentional: the offline server has no WASM MIME type.
  const wasm = await WebAssembly.compile(await response.arrayBuffer())
  const module = await factory({
    instantiateWasm(imports: WebAssembly.Imports, ready: (instance: WebAssembly.Instance) => void) {
      ready(new WebAssembly.Instance(wasm, imports))
    },
  })
  scope.HEVCDecoderModule = () => module
}

function rgba(frame: HEVCFrame, color?: VideoColorSpaceInit) {
  const { width, height, y, cb, cr, chromaWidth, chromaHeight, bitDepth } = frame
  if (!width || !height || Math.max(width, height) > 4096 || width * height > 4096 * 2160)
    throw Error('Invalid HEVC dimensions')
  const image = new ImageData(width, height)
  const pixels = image.data
  const shift = bitDepth - 8
  const sd = color?.matrix === 'smpte170m' || color?.matrix === 'bt470bg'
  const full = color?.fullRange
  const scale = full ? 1 : 255 / 224
  const [r, u, v, b] = sd ? [1.402, 0.344, 0.714, 1.772] : [1.575, 0.187, 0.468, 1.856]
  for (let row = 0; row < height; row++) {
    const chromaRow = Math.floor(row * chromaHeight / height) * chromaWidth
    for (let col = 0; col < width; col++) {
      const i = row * width + col
      const j = chromaRow + Math.floor(col * chromaWidth / width)
      const luma = y[i] >> shift
      const l = full ? luma : (luma - 16) * (255 / 219)
      const a = ((cb[j] >> shift) - 128) * scale
      const c = ((cr[j] >> shift) - 128) * scale
      pixels[i * 4] = l + r * c
      pixels[i * 4 + 1] = l - u * a - v * c
      pixels[i * 4 + 2] = l + b * a
      pixels[i * 4 + 3] = 255
    }
  }
  return image
}

let decoder: HEVCDecoder | undefined
let targets: number[] = []
const pending: { time: number; duration: number }[] = []
let color: VideoColorSpaceInit | undefined

// Decode a small batch at a time; only requested frames leave this worker.
// The demuxer feeds decode order (possibly B-frames); drain yields display order.
async function decode({ init, packets, flush }: DecodeBatch) {
  if (init) {
    decoder?.destroy()
    if (!scope.HEVCDecoderModule) await loadModule()
    decoder = await HEVCDecoder.create()
    pending.length = 0
    targets = init.times
    color = init.color
    if (init.headers.length) decoder.feed(init.headers)
  }
  if (!decoder) throw Error('HEVC decoder not initialized')
  const samples: ImageData[] = []
  function accept(frames: HEVCFrame[]) {
    pending.sort((a, b) => a.time - b.time)
    for (const frame of frames) {
      const point = pending.shift()
      if (!point) throw Error('HEVC timing mismatch')
      while (targets.length && targets[0] < point.time + point.duration - 1e-6) {
        samples.push(rgba(frame, color))
        targets.shift()
      }
    }
  }
  for (const packet of packets) {
    if (!targets.length) break
    if (pending.length >= 64) throw Error('HEVC output delayed')
    pending.push({ time: packet.time, duration: packet.duration })
    decoder.feed(packet.data)
    accept(decoder.drain())
  }
  if (flush && targets.length) accept(decoder.flush())
  return samples
}

scope.onmessage = ({ data }) => {
  decode(data).then(
    (samples) => scope.postMessage(samples, samples.map((s) => s.data.buffer)),
    () => scope.postMessage(null),
  )
}

