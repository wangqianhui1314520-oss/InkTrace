import { videoOcr } from './detect/watermark'
import { visibleLabelState } from './detect/visible-label'
import type { WatermarkResult } from './detect/types'
import { fromGrid, sha256, type Fingerprint } from './similarity'

export const videoAccept = 'video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm'
export const videoLimit = 200
export const isVideo = (f: File) => f.type.startsWith('video/') || /\.(mp4|mov|webm)$/i.test(f.name)
export type Frame = { time: number; pic: string; fp: Fingerprint; wm?: WatermarkResult }
export type VideoMode = 'standard' | 'deep'
export type VideoInfo = {
  duration: number
  frames: Frame[]
  mode?: VideoMode
  software?: boolean
  timedOut?: boolean
}
export type Progress = (label: string) => void

export function clock(t: number, precision = false) {
  const n = Math.round(t * 100)
  return (
    Math.floor(n / 6000)
      .toString()
      .padStart(2, '0') +
    ':' +
    Math.floor((n % 6000) / 100)
      .toString()
      .padStart(2, '0') +
    (precision ? '.' + (n % 100).toString().padStart(2, '0') : '')
  )
}

export function sampleTimes(duration: number, mode: VideoMode = 'standard') {
  if (!Number.isFinite(duration) || duration <= 0) throw new Error('无法读取视频时长，请检查文件是否完整。')
  const end = Math.max(0, duration - 0.06)
  const times = [0]
  for (const t of [duration * 0.1, duration * 0.5, duration * 0.9, end]) {
    const time = Math.min(t, end)
    if (time - times[times.length - 1] >= 0.05) times.push(time)
  }
  if (mode === 'deep') {
    // Keep all standard timestamps, then fill the gaps symmetrically. The two
    // extra near-edge probes stay within the first/last 0.5s on long videos.
    const edge = Math.min(duration / 40, 0.5)
    const offsets = [edge, ...[5, 15, 20, 25, 31.25, 37.5, 43.75].map((p) => (duration * p) / 100)]
    for (const offset of offsets) {
      for (const t of [offset, duration - offset]) {
        if (t <= end && times.every((other) => Math.abs(other - t) >= 0.05)) times.push(t)
      }
    }
    times.sort((a, b) => a - b)
  }
  return times
}

export function videoFormat(header: Uint8Array) {
  if (header.length < 12) return null
  const tag = (offset: number) => String.fromCharCode(...header.subarray(offset, offset + 4))
  if (tag(4) === 'ftyp') {
    if (tag(8) === 'qt  ') return 'MOV'
    if (!/^(avif|avis|heic|mif1|heix|M4A )$/.test(tag(8))) return 'MP4'
  }
  if (tag(0) === '\x1a\x45\xdf\xa3' && new TextDecoder().decode(header).includes('webm')) return 'WebM'
  return null
}

const decodeError = '视频解码失败，请确认文件完整，或转成浏览器支持的 H.264 MP4 后重试。'
export class VideoTimeoutError extends Error {}
export class VideoDecodeError extends Error {
  constructor(cause?: unknown) {
    super(decodeError, { cause })
    this.name = 'VideoDecodeError'
  }
}
function waitFor(
  video: HTMLVideoElement,
  event: 'loadeddata' | 'seeked',
  signal: AbortSignal,
  trigger: () => void,
) {
  signal.throwIfAborted()
  return new Promise<void>((resolve, reject) => {
    const guard = window.setTimeout(fail, 18000)
    function end() {
      clearTimeout(guard)
      video.removeEventListener(event, done)
      video.removeEventListener('error', fail)
      signal.removeEventListener('abort', fail)
    }
    function done() {
      end()
      resolve()
    }
    function fail() {
      end()
      reject(signal.aborted ? signal.reason : new VideoDecodeError())
    }
    video.addEventListener(event, done)
    video.addEventListener('error', fail)
    signal.addEventListener('abort', fail)
    try {
      trigger()
    } catch {
      fail()
    }
  })
}

// Some browser APIs (Blob.arrayBuffer, crypto.subtle.digest) cannot be stopped.
// Stop waiting immediately on cancel, and never continue to the next stage.
function interruptible<T>(job: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason)
    if (signal.aborted) abort()
    else signal.addEventListener('abort', abort, { once: true })
    job.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}

async function getDuration(video: HTMLVideoElement, file: File, signal: AbortSignal) {
  if (Number.isFinite(video.duration) && video.duration > 0) return video.duration
  // Browser recorder files (notably WebM) may omit Duration.
  const { Input, BlobSource, ALL_FORMATS } = await interruptible(import('mediabunny'), signal)
  signal.throwIfAborted()
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS })
  try {
    return await interruptible(input.computeDuration(), signal)
  } finally {
    input.dispose()
  }
}

function capture(video: HTMLVideoElement | HTMLCanvasElement, time: number, hash: string): Frame {
  const thumb = document.createElement('canvas')
  const width = 'videoWidth' in video ? video.videoWidth : video.width
  const height = 'videoHeight' in video ? video.videoHeight : video.height
  const scale = Math.min(1, 320 / Math.max(width, height))
  thumb.width = Math.max(1, Math.round(width * scale))
  thumb.height = Math.max(1, Math.round(height * scale))
  const small = document.createElement('canvas')
  small.width = small.height = 9
  const ctx = thumb.getContext('2d'),
    grid = small.getContext('2d')
  if (!ctx || !grid) throw Error('浏览器未启用画布，无法提取视频帧。')
  ctx.imageSmoothingQuality = grid.imageSmoothingQuality = 'high'
  ctx.drawImage(video, 0, 0, thumb.width, thumb.height)
  grid.drawImage(thumb, 0, 0, 9, 9)
  return {
    time,
    pic: thumb.toDataURL('image/webp', 0.85),
    fp: fromGrid(hash, grid.getImageData(0, 0, 9, 9).data),
  }
}

export async function readVideo(
  file: File,
  request: AbortSignal,
  progress?: Progress,
  mode: VideoMode = 'standard',
) {
  request.throwIfAborted()
  if (file.size > videoLimit * 1024 * 1024) throw Error('视频超过 200 MB，请选择较小的视频。')
  // One deadline covers the entire scan, not a fresh allowance per frame.
  const controller = new AbortController()
  const cancel = () => controller.abort(request.reason)
  const timer = setTimeout(
    () => controller.abort(new VideoTimeoutError('视频检查超过 3 分钟，请缩短视频或使用标准模式重试。')),
    180000,
  )
  request.addEventListener('abort', cancel, { once: true })
  try {
    return await scan(file, controller.signal, mode, progress)
  } finally {
    clearTimeout(timer)
    request.removeEventListener('abort', cancel)
  }
}

async function scan(file: File, signal: AbortSignal, mode: VideoMode, progress?: Progress) {
  const format = videoFormat(new Uint8Array(await interruptible(file.slice(0, 512).arrayBuffer(), signal)))
  signal.throwIfAborted()
  if (!format) throw Error('视频格式不匹配，请选择 MP4、MOV 或 WebM 文件。')
  try {
    return await scanNative(file, signal, mode, format, progress)
  } catch (error) {
    signal.throwIfAborted()
    if (!(error instanceof VideoDecodeError) || format === 'WebM' || file.size < 32) throw error
  }
  const ocr = progress ? videoOcr(signal) : null
  try {
    const { readHevc } = await interruptible(import('./hevc'), signal)
    const frames: Frame[] = []
    let hash = ''
    const result = await interruptible(
      readHevc(
        file,
        signal,
        (duration) => {
          progress?.('正在使用本地 HEVC 软件解码…')
          return sampleTimes(duration, mode)
        },
        async (canvas, time, count) => {
          progress?.('正在检查第 ' + (frames.length + 1) + ' / ' + count + ' 帧 · ' + clock(time, true))
          signal.throwIfAborted()
          if (!hash) hash = await interruptible(sha256(file), signal)
          const frame = capture(canvas, time, hash)
          if (ocr) frame.wm = await ocr.read(canvas, time)
          signal.throwIfAborted()
          frames.push(frame)
        },
      ),
      signal,
    )
    const { w, h, duration } = result
    const video: VideoInfo = { duration, frames, mode, software: true }
    return { w, h, format, video, fp: frames[0].fp, pic: frames[0].pic }
  } catch (error) {
    signal.throwIfAborted()
    throw new VideoDecodeError(error)
  } finally {
    ocr?.dispose()
  }
}

async function scanNative(
  file: File,
  signal: AbortSignal,
  mode: VideoMode,
  format: string,
  progress?: Progress,
) {
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  video.preload = 'auto'
  const url = URL.createObjectURL(file)
  const frames: Frame[] = []
  const ocr = progress ? videoOcr(signal) : null
  try {
    progress?.('正在解析视频与文件指纹…')
    await waitFor(video, 'loadeddata', signal, () => {
      video.src = url
    })
    const w = video.videoWidth,
      h = video.videoHeight
    if (!w || !h) throw new VideoDecodeError()
    if (Math.max(w, h) > 4096 || w * h > 4096 * 2160) throw Error('视频分辨率过高，请使用 4K 或以下的视频。')
    const duration = await getDuration(video, file, signal)
    const times = sampleTimes(duration, mode)
    signal.throwIfAborted()
    const hash = await interruptible(sha256(file), signal)
    for (const time of times) {
      signal.throwIfAborted()
      progress?.('正在检查第 ' + (frames.length + 1) + ' / ' + times.length + ' 帧 · ' + clock(time, true))
      signal.throwIfAborted()
      if (time > 0)
        await waitFor(video, 'seeked', signal, () => {
          video.currentTime = time
        })
      if (video.readyState < 2) throw new VideoDecodeError()
      const frame = capture(video, time, hash)
      if (ocr) frame.wm = await ocr.read(video, time)
      signal.throwIfAborted()
      frames.push(frame)
    }
    const primary = frames[0]
    const info: VideoInfo = { duration, frames, mode }
    return { w, h, format, video: info, fp: primary.fp, pic: primary.pic }
  } finally {
    ocr?.dispose()
    video.removeAttribute('src')
    video.load()
    URL.revokeObjectURL(url)
  }
}

export function frameState(f: Frame) {
  return visibleLabelState(f.wm ?? null)
}

export function frameSummary(frames: Frame[]) {
  const hits = frames.filter((f) => frameState(f) === 'detected')
  const limited = frames.filter((f) => !['notDetected', 'detected'].includes(frameState(f))).length
  const wm: WatermarkResult = hits[0]?.wm ?? {
    method: 'ocr',
    found: false,
    error: limited > 0 || !frames.length,
  }
  return { wm, hits, limited }
}
