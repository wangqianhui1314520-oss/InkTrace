import { BlobSource, Input, MP4, QTFF, EncodedPacketSink, type EncodedPacket } from 'mediabunny'
import { hevcConfig } from './hevcNalu'

export type DecodeBatch = {
  init?: { times: number[]; headers: Uint8Array; color?: VideoColorSpaceInit }
  packets: { data: Uint8Array; time: number; duration: number }[]
  flush?: boolean
}

function send(worker: Worker, batch: DecodeBatch, signal: AbortSignal) {
  signal.throwIfAborted()
  return new Promise<ImageData[]>((resolve, reject) => {
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    const fail = () => {
      signal.removeEventListener('abort', abort)
      reject(Error('HEVC decode failed'))
    }
    worker.onerror = worker.onmessageerror = fail
    worker.onmessage = ({ data }: MessageEvent<ImageData[] | null>) => {
      signal.removeEventListener('abort', abort)
      if (!data) fail()
      else resolve(data)
    }
    worker.postMessage(batch, batch.packets.map((p) => p.data.buffer))
  })
}

function checkSize(w: number, h: number) {
  if (!(w > 0 && h > 0 && Math.max(w, h) <= 4096 && w * h <= 4096 * 2160)) throw Error('Invalid HEVC size')
}

export async function readHevc(
  file: File,
  signal: AbortSignal,
  getTimes: (duration: number) => number[],
  sample: (canvas: HTMLCanvasElement, time: number, count: number) => Promise<void>,
) {
  signal.throwIfAborted()
  const input = new Input({ source: new BlobSource(file), formats: [MP4, QTFF] })
  let worker: Worker | undefined
  const close = () => {
    worker?.terminate()
    worker = undefined
    input.dispose()
  }
  signal.addEventListener('abort', close, { once: true })
  try {
    const track = await input.getPrimaryVideoTrack()
    if (!track || await track.getCodec() !== 'hevc') throw Error('Not HEVC')
    const cfg = await track.getDecoderConfig()
    if (!cfg?.description) throw Error('Missing hvcC')
    const config = hevcConfig(new Uint8Array(cfg.description as ArrayBuffer))
    const w = await track.getDisplayWidth(), h = await track.getDisplayHeight()
    checkSize(w, h)
    checkSize(await track.getCodedWidth(), await track.getCodedHeight())
    const rotation = await track.getRotation()
    const flip = await track.getFlip()
    const start = await track.getFirstTimestamp()
    const duration = (await track.computeDuration()) - start
    const times = getTimes(duration)
    const sink = new EncodedPacketSink(track)
    const groups = new Map<number, { key: EncodedPacket; times: number[] }>()
    for (const t of times) {
      const key = await sink.getKeyPacket(start + t)
      if (!key) throw Error('Missing HEVC keyframe')
      if (!groups.has(key.timestamp)) groups.set(key.timestamp, { key, times: [] })
      groups.get(key.timestamp)!.times.push(start + t)
    }
    const raw = document.createElement('canvas')
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) throw Error('Canvas unavailable')
    ctx.translate(w / 2, h / 2)
    ctx.rotate(rotation * Math.PI / 180)
    if (flip) ctx.scale(-1, 1)
    const dw = rotation % 180 ? h : w, dh = rotation % 180 ? w : h
    signal.throwIfAborted()
    worker = new Worker(new URL('./hevcWorker.ts', import.meta.url), { type: 'module' })
    let packets = 0, index = 0
    // Seek once per distinct keyframe, not once per requested frame. Keep only
    // one small in-flight batch and apply backpressure until OCR has finished.
    for (const group of groups.values()) {
      let batch: DecodeBatch = {
        init: { headers: config.headers, color: cfg.colorSpace, times: group.times },
        packets: [],
      }
      let remaining = group.times.length
      async function consume(flush = false) {
        const images = await send(worker!, { ...batch, flush }, signal)
        batch = { packets: [] }
        for (const image of images) {
          signal.throwIfAborted()
          raw.width = image.width
          raw.height = image.height
          raw.getContext('2d')!.putImageData(image, 0, 0)
          ctx!.drawImage(raw, -dw / 2, -dh / 2, dw, dh)
          await sample(canvas, times[index++], times.length)
          remaining--
        }
      }
      for await (const packet of sink.packets(group.key)) {
        signal.throwIfAborted()
        if (++packets > 3600) throw Error('HEVC decode limit')
        if (packet.timestamp < group.key.timestamp) continue
        batch.packets.push({ data: config.packet(packet.data), time: packet.timestamp, duration: packet.duration })
        if (batch.packets.length === 8) await consume()
        if (!remaining) break
      }
      if (remaining) await consume(true)
      if (remaining) throw Error('Incomplete HEVC stream')
    }
    return { w, h, duration }
  } finally {
    signal.removeEventListener('abort', close)
    close()
  }
}

