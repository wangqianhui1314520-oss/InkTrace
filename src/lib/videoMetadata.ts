import { BlobSource, EncodedPacketSink, Input, MP4, QTFF, WEBM } from 'mediabunny'
import { isAiDst } from './detect/formats'
import { GEN_SIGNATURES } from './detect/signatures'
import type { LabelInfo } from './labels'
import { sourceLink } from './sourceLink'

/** File declarations only. Neither a service name nor a wrapper proves first publication. */
export type VideoOrigin = {
  propagator?: string
  links?: string[]
  containers?: string[]
}

type VideoMetadata = {
  label: LabelInfo | null
  /** Original fields for remuxing only. Keep out of the report and history. */
  raw?: string
  origin?: VideoOrigin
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

// Restrict the public hint to a service name/code. Never expose PropagateID or reserved data.
function knownField(value: string, max: number) {
  if (value.length > max || !/^[\p{L}\p{N}][\p{L}\p{N} ._·（）()&+-]*$/u.test(value)) return false
  const key = value.normalize('NFKC').replace(/[ ._-]/g, '')
  return !/^(?:0+|na|unknown|null|none|undefined|unspecified|未知|不详|不明|无|暂无|未填(?:写)?|未提供|未指定|未知平台|未知服务商)$/i.test(
    key,
  )
}

type Declaration = Pick<VideoMetadata, 'label' | 'raw' | 'origin'>

function readTag(value: unknown, carrier: string): Declaration {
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
  const propagator = field(fields?.ContentPropagator)
  const propagationId = field(fields?.PropagateID)
  const emptyPair = !fields?.ContentPropagator && !fields?.PropagateID
  const paired = emptyPair || (!!propagator && !!propagationId)
  const complete = !!producer && !!id && /^[123]$/.test(label) && validExtras && paired
  const result: Declaration = { label: { producer, id, label, carrier, complete } }
  if (complete) {
    result.raw = raw
    // The first write mirrors both producer fields, not a separate distribution event.
    if (
      (propagator !== producer || propagationId !== id) &&
      knownField(propagator, 80) &&
      knownField(propagationId, 128)
    ) {
      result.origin = { propagator }
    }
  }
  return result
}

function hasWechatWrapper(value: unknown) {
  const text = decodeTag(value)
  if (!text || text.length > 4096) return false
  try {
    const version = JSON.parse(text)?.WXVer
    return Number.isInteger(version) && version > 0 && version <= 0xffffffff
  } catch {
    return false
  }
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
    let record: Declaration = { label: null }
    const links = new Set<string>()
    let wechat = false
    let copyright = ''
    const tools: string[] = []
    for (const [key, value] of Object.entries(tags)) {
      if (/^(?:com\.apple\.quicktime\.)?aigc$/i.test(key)) {
        // Multiple differently named declarations are ambiguous, so never silently remux just one.
        record = readTag(record.label ? null : value, carrier)
      } else if (/^wxMeta$/i.test(key)) {
        wechat ||= hasWechatWrapper(value)
      } else if (
        links.size < 4 &&
        /^(?:url|purl|source|source_url|webpage_url|comment|description|©cmt|com\.apple\.quicktime\.(?:comment|description))$/i.test(
          key,
        )
      ) {
        const link = sourceLink(decodeTag(value))
        if (link) links.add(link)
      } else if (/^(?:copyright|©cpy|cprt|com\.apple\.quicktime\.copyright)$/i.test(key)) {
        copyright ||= field(decodeTag(value))
      } else if (
        /^(?:encoder|software|©too|writing_application|com\.apple\.quicktime\.software)$/i.test(key)
      ) {
        tools.push(field(decodeTag(value)))
      }
    }
    if (links.size || wechat) {
      const origin = (record.origin ??= {})
      if (links.size) origin.links = [...links]
      if (wechat) origin.containers = ['微信封装']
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
