import {
  BlobSource,
  BufferTarget,
  Conversion,
  Input,
  MP4,
  Mp4OutputFormat,
  Output,
  QTFF,
  WEBM,
  type ConversionVideoOptions,
  type InputVideoTrack,
  type MetadataTags,
} from 'mediabunny'
import { badge } from './corners'

type StampOptions = {
  word: string
  pos: number
  metadata?: string
  signal: AbortSignal
  progress: (fraction: number) => void
}

const sizeLimit = 200 * 1024 * 1024

async function videoOptions(
  track: InputVideoTrack,
  { word, pos }: StampOptions,
): Promise<ConversionVideoOptions> {
  // Metadata-only updates keep the original video packets where MP4 playback allows.
  // VP8 in an MP4 container is not generally playable, so use AVC in that case.
  if (!word) return (await track.getCodec()) === 'vp8' ? { codec: 'avc' } : {}

  const even = (n: number) => Math.ceil(n / 2) * 2
  const w = even(await track.getDisplayWidth()),
    h = even(await track.getDisplayHeight())
  if (!w || !h || Math.max(w, h) > 4096 || w * h > 4096 * 2160)
    throw new Error('视频尺寸过大，请先缩小画面。')

  // One reusable surface per track. The conversion bakes rotation into the image
  // before calling process, so corner coordinates are in the viewer's orientation.
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d', { alpha: false })
  if (!ctx) throw new Error('浏览器未启用画布。')
  const { fs, x, y, width, height } = badge(ctx, w, h, word, pos)
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  return {
    codec: 'avc',
    width: w,
    height: h,
    fit: 'contain',
    allowTransformationMetadata: false,
    process(sample) {
      sample.draw(ctx, 0, 0, w, h)
      ctx.fillStyle = 'rgba(9,17,33,.84)'
      ctx.beginPath()
      ctx.roundRect(x, y, width, height, fs * 0.29)
      ctx.fill()
      ctx.fillStyle = 'white'
      ctx.fillText(word, x + width / 2, y + height * 0.53)
      return canvas
    },
  }
}

function tagsForMp4(tags: MetadataTags, metadata?: string): MetadataTags {
  const raw = { ...tags.raw }
  if (metadata) {
    for (const key in raw) if (/^(?:com\.apple\.quicktime\.)?aigc$/i.test(key)) delete raw[key]
    raw.AIGC = metadata
  }
  return { ...tags, raw }
}

async function verify(file: File, source: Input, metadata?: string) {
  const result = new Input({ formats: [MP4], source: new BlobSource(file) })
  try {
    const before = await source.getTracks(),
      after = await result.getTracks()
    for (const type of ['video', 'audio']) {
      const tracks = after.filter((t) => t.type === type)
      if (tracks.length !== before.filter((t) => t.type === type).length)
        throw new Error('导出前后音视频轨道数量不一致。')
      for (const track of tracks) {
        if ((await track.getFirstTimestampOrNull()) === null)
          throw new Error('导出文件含有空轨道，请检查原视频。')
      }
    }
    if (metadata && (await result.getMetadataTags()).raw?.AIGC !== metadata)
      throw new Error('视频隐式标识回读失败，请检查生成信息。')
  } finally {
    result.dispose()
  }
}

export async function stampVideo(file: File, options: StampOptions): Promise<File> {
  const { signal, progress, metadata } = options
  signal.throwIfAborted()
  if (!options.word && !metadata) throw new Error('请至少选择一种标识。')
  const input = new Input({ formats: [MP4, QTFF, WEBM], source: new BlobSource(file) })
  const target = new BufferTarget()
  // Write mdat as packets arrive instead of retaining a second copy for fast start.
  const output = new Output({
    format: new Mp4OutputFormat({ metadataFormat: 'mdta', fastStart: false }),
    target,
  })
  let conversion: Conversion | undefined,
    tooLarge = false
  const cancel = () => {
    if (conversion?.state === 'executing') void conversion.cancel().catch(() => {})
  }
  signal.addEventListener('abort', cancel, { once: true })
  target.on('write', ({ end }) => {
    if (end > sizeLimit) {
      tooLarge = true
      cancel()
    }
  })
  try {
    conversion = await Conversion.init({
      input,
      output,
      tracks: 'all',
      showWarnings: false,
      video: (track) => videoOptions(track, options),
      audio: async (track) => {
        // Keep existing packet timing for AAC/Opus. Transcode less portable
        // QuickTime/WebM audio such as PCM/Vorbis into AAC.
        const codec = await track.getCodec()
        return codec === 'aac' || codec === 'opus' ? {} : { codec: 'aac' }
      },
      tags: (tags) => tagsForMp4(tags, metadata),
    })
    signal.throwIfAborted()
    if (conversion.discardedTracks.some((t) => t.track.isAudioTrack()))
      throw new Error('浏览器不支持保留此音轨。请先转为 AAC 音频的视频后重试。')
    if (
      !conversion.isValid ||
      conversion.discardedTracks.length ||
      !conversion.utilizedTracks.some((t) => t.isVideoTrack())
    )
      throw new Error('当前浏览器无法处理此视频编码，请在新版 Chrome 或 Edge 中使用 H.264 视频。')
    let last = -1
    conversion.onProgress = (fraction) => {
      const percent = Math.min(99, Math.floor(fraction * 100))
      if (percent > last && !signal.aborted) {
        last = percent
        progress(percent / 100)
      }
    }
    await conversion.execute()
    signal.throwIfAborted()
    if (!target.buffer?.byteLength || tooLarge) throw new Error('未能生成视频。')
    const name = file.name.replace(/\.[^.]+$/, '').slice(0, 80) + '-已标识.mp4'
    const result = new File([target.buffer], name, { type: 'video/mp4' })
    await verify(result, input, metadata)
    signal.throwIfAborted()
    progress(1)
    return result
  } catch (err) {
    signal.throwIfAborted()
    if (tooLarge) throw new Error('导出视频超过 200 MB，请先缩短视频或降低分辨率。')
    if (err instanceof Error && /[\u3400-\u9fff]/.test(err.message)) throw err
    throw new Error('导出失败，请使用新版 Chrome 或 Edge，或尝试较小的 H.264 / AAC 视频。', { cause: err })
  } finally {
    signal.removeEventListener('abort', cancel)
    if (output.state !== 'finalized') await output.cancel().catch(() => {})
    input.dispose()
  }
}
