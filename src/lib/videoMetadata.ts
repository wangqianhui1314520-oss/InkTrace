import { BlobSource, EncodedPacketSink, Input, MP4, QTFF, WEBM } from 'mediabunny'
import { isAiDst } from './detect/formats'
import { GEN_SIGNATURES } from './detect/signatures'
import type { LabelInfo } from './labels'

type VideoMetadata = {
  label: LabelInfo | null
  /** Original fields for remuxing only. Keep out of the report and history. */
  raw?: string
  c2pa: boolean
  dst: string | null
  hints: string[]
  copyright: string
}

const limit = 1024 * 1024
const decoder = new TextDecoder()

function field(value: unknown): string {
  if (typeof value !== 'string' || value.length > 512) return ''
  return /[\p{Cc}\p{Cs}\u2028-\u202e\u2066-\u2069\ufffd]/u.test(value) ? '' : value.trim()
}

export function makeVideoLabel(producer: string, id: string) {
  producer = field(producer)
  id = field(id)
  if (!producer || !id) throw new Error('请填写有效的生成服务提供者和内容编号。')
  return JSON.stringify({
    AIGC: {
      Label: '1',
      ContentProducer: producer,
      ProduceID: id,
      ReservedCode1: '',
      ContentPropagator: producer,
      PropagateID: id,
      ReservedCode2: '',
    },
  })
}

function decodeTag(value: unknown) {
  if (typeof value === 'string' && value.length <= limit) return value
  if (value instanceof Uint8Array && value.byteLength <= limit) return decoder.decode(value)
  return ''
}

function readTag(value: unknown, carrier: string): Pick<VideoMetadata, 'label' | 'raw'> {
  const raw = decodeTag(value).replace(/\0+$/, '').trim()
  let fields
  try {
    const record = JSON.parse(raw)
    fields = record?.AIGC ?? record
    if (typeof fields === 'string') fields = JSON.parse(fields)
  } catch {
    fields = null
  }
  const producer = field(fields?.ContentProducer)
  const id = field(fields?.ProduceID)
  const label = field(fields?.Label)
  const validExtras = ['ContentPropagator', 'PropagateID', 'ReservedCode1', 'ReservedCode2'].every(
    (key) => fields?.[key] === undefined || typeof fields[key] === 'string',
  )
  const paired = Boolean(field(fields?.ContentPropagator)) === Boolean(field(fields?.PropagateID))
  const complete = !!producer && !!id && /^[123]$/.test(label) && validExtras && paired
  return { label: { producer, id, label, carrier, complete }, ...(complete ? { raw } : {}) }
}

// ISO BMFF ContentProvenanceBox: version/flags follow the extended type, then a null-terminated purpose.
// https://spec.c2pa.org/specifications/specifications/2.4/specs/C2PA_Specification.html
const c2paUuid = [
  0xd8, 0xfe, 0xc3, 0xd6, 0x1b, 0x0e, 0x48, 0x3c, 0x92, 0x97, 0x58, 0x28, 0x87, 0x7e, 0xc4, 0x81,
]

async function manifestText(file: File) {
  // Jump by declared lengths, not string matching in encoded picture/audio data.
  let pos = 0
  for (let i = 0; i < 128 && pos + 8 <= file.size; i++) {
    const head = new DataView(await file.slice(pos, pos + 16).arrayBuffer())
    const type = decoder.decode(new Uint8Array(head.buffer, 4, 4))
    let size = head.getUint32(0) || file.size - pos
    const header = size === 1 ? 16 : 8
    if (head.byteLength < header) break
    if (header === 16) size = Number(head.getBigUint64(8))
    if (size < header || size > file.size - pos) break
    if (type === 'uuid' || type === 'c2pa') {
      const start = pos + header
      const prefix = new Uint8Array(await file.slice(start, Math.min(start + 29, pos + size)).arrayBuffer())
      const manifest =
        type === 'c2pa' ||
        (c2paUuid.every((v, k) => prefix[k] === v) && decoder.decode(prefix.subarray(20)) === 'manifest\0')
      if (manifest) return file.slice(start, Math.min(start + limit, pos + size)).text()
    }
    pos += size
  }
  return null
}

export async function videoMetadata(file: File): Promise<VideoMetadata> {
  const input = new Input({ source: new BlobSource(file), formats: [MP4, QTFF, WEBM] })
  try {
    const format = await input.getFormat()
    const carrier = format === WEBM ? 'WebM SimpleTag' : format === QTFF ? 'MOV AIGC' : 'MP4 AIGC'
    const tags = (await input.getMetadataTags()).raw ?? {}
    let record: Pick<VideoMetadata, 'label' | 'raw'> = { label: null }
    let copyright = ''
    const tools: string[] = []
    for (const [key, value] of Object.entries(tags)) {
      if (/^(?:com\.apple\.quicktime\.)?aigc$/i.test(key)) {
        // Multiple differently named declarations are ambiguous, so never silently remux just one.
        record = readTag(record.label ? null : value, carrier)
      } else if (/^(?:copyright|©cpy|cprt|com\.apple\.quicktime\.copyright)$/i.test(key)) {
        copyright ||= field(decodeTag(value))
      } else if (
        /^(?:encoder|software|©too|writing_application|com\.apple\.quicktime\.software)$/i.test(key)
      ) {
        tools.push(field(decodeTag(value)))
      }
    }
    if (record.label?.producer) tools.push(record.label.producer)
    const hints = new Set<string>()
    for (const [pattern, name] of GEN_SIGNATURES) {
      if (!name.startsWith('C2PA ') && tools.some((tool) => tool.includes(pattern))) hints.add(name)
    }
    const manifest = format === WEBM ? null : await manifestText(file)
    const offset = manifest?.indexOf('digitalSourceType') ?? -1
    const dst =
      offset < 0
        ? null
        : (manifest!
            .slice(offset, offset + 220)
            .match(
              /compositeWithTrainedAlgorithmicMedia|trainedAlgorithmicMedia|algorithmicallyEnhanced|algorithmicMedia|dataDrivenMedia|digitalCaptured|digitalCapture|compositeCapture|screenCapture|virtualRecording|negativeFilm|positiveFilm|softwareImage|digitalArt|print/,
            )?.[0] ?? null)
    if (isAiDst(dst)) hints.add('C2PA ' + dst)
    return { ...record, c2pa: manifest !== null, dst, hints: [...hints], copyright }
  } catch (cause) {
    throw new Error('视频容器解析失败，请检查文件是否完整、格式是否受支持。', { cause })
  } finally {
    input.dispose()
  }
}

// An audio-only playback fallback is common for HEVC in browsers. Do not let
// a missing decoder hide the original file's declaration. Reject audio-only
// inputs and empty sample tables rather than reporting an empty video as clean.
export async function containerSummary(file: File) {
  const input = new Input({ source: new BlobSource(file), formats: [MP4, QTFF, WEBM] })
  try {
    const track = await input.getPrimaryVideoTrack()
    if (!track) return null
    const [w, h, duration, format, packet] = await Promise.all([
      track.getDisplayWidth(),
      track.getDisplayHeight(),
      track.getDurationFromMetadata(),
      input.getFormat(),
      new EncodedPacketSink(track).getFirstPacket(),
    ])
    if (
      !packet?.data.length ||
      !duration ||
      duration <= 0 ||
      !Number.isFinite(duration) ||
      !w ||
      !h ||
      Math.max(w, h) > 4096 ||
      w * h > 4096 * 2160
    )
      return null
    return { w, h, duration, format: format === WEBM ? 'WebM' : format === QTFF ? 'MOV' : 'MP4' }
  } catch {
    return null
  } finally {
    input.dispose()
  }
}
