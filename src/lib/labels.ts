/**
 * File metadata only. "complete" describes the three generation-side fields,
 * not authenticity, visual watermarks, rights, or a compliance determination.
 */
export type LabelInfo = {
  producer: string
  id: string
  label: string
  carrier: string
  complete: boolean
}

// Propagation identifiers and reserved fields stay private to the export path.
type LabelRecord = LabelInfo & { payload: Record<string, unknown> | null }

const utf8 = new TextDecoder()
const maxMetadata = 1024 * 1024
const signature = [137, 80, 78, 71, 13, 10, 26, 10]
const isPng = (data: Uint8Array) => signature.every((byte, i) => data[i] === byte)
const view = (data: Uint8Array) => new DataView(data.buffer, data.byteOffset, data.length)
const tag = (data: Uint8Array, at: number) => utf8.decode(data.subarray(at, at + 4))

function field(value: unknown): string {
  if (typeof value !== 'string' || value.length > 512) return ''
  // Keep control characters and bidi overrides out of the displayed identity.
  return /[\p{Cc}\p{Cs}\u2028-\u202e\u2066-\u2069\ufffd]/u.test(value) ? '' : value.trim()
}

function parse(text: string, carrier: string): LabelRecord {
  let fields
  try {
    const json = JSON.parse(text.trim())
    fields = json?.AIGC ?? json
    if (typeof fields === 'string') fields = JSON.parse(fields)
  } catch {
    // A named but unreadable entry is different from an absent entry.
    fields = null
  }
  const producer = field(fields?.ContentProducer)
  const id = field(fields?.ProduceID)
  const label = field(fields?.Label)
  const payload = fields && typeof fields === 'object' && !Array.isArray(fields) ? fields : null
  return { producer, id, label, carrier, complete: !!producer && !!id && /^[123]$/.test(label), payload }
}

function xmlText(text: string) {
  const refs: Record<string, string> = { quot: '"', apos: "'", amp: '&', gt: '>', lt: '<' }
  return text.replace(/&(quot|apos|amp|gt|lt|#x[\da-fA-F]{1,6}|#\d{1,7});/g, (_, name: string) => {
    if (name in refs) return refs[name]
    const code = name.startsWith('#x') ? parseInt(name.slice(2), 16) : Number(name.slice(1))
    return code <= 0x10ffff ? String.fromCodePoint(code) : '\ufffd'
  })
}

/** XMP property serialized as an RDF attribute or a simple text element. */
function xmp(data: Uint8Array) {
  if (data.length > maxMetadata) return null
  const xml = utf8.decode(data).replace(/<!--[\s\S]*?-->/g, '')
  const attr = /\s(?:[\w.-]{1,64}:)?AIGC\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(xml)
  if (attr) return parse(xmlText(attr[1] ?? attr[2]), 'XMP')
  const element = /<((?:[\w.-]{1,64}:)?AIGC)(?:\s[^>]*)?>([^<]*|<!\[CDATA\[[\s\S]*?\]\]>)<\/\1\s*>/.exec(xml)
  if (!element) return null
  const body = element[2]
  return parse(body.startsWith('<![CDATA[') ? body.slice(9, -3) : xmlText(body), 'XMP')
}

function userComment(data: Uint8Array, little: boolean) {
  const prefix = utf8.decode(data.subarray(0, 8))
  let text: string
  if (prefix === 'UNICODE\0') {
    const le = data[8] === 0xff || (data[8] !== 0xfe && (data[9] === 0 || (data[8] !== 0 && little)))
    text = new TextDecoder(le ? 'utf-16le' : 'utf-16be').decode(data.subarray(8))
  } else {
    const offset = prefix === 'ASCII\0\0\0' || prefix === '\0'.repeat(8) ? 8 : 0
    text = utf8.decode(data.subarray(offset))
  }
  text = text.replace(/\0+$/, '').trim()
  if (!/^\{\s*"(?:AIGC|Label|ContentProducer|ProduceID)"\s*:/.test(text)) return null
  return parse(text, 'EXIF UserComment')
}

function exif(bytes: Uint8Array): LabelRecord | null {
  if (bytes.length > maxMetadata) return null
  const data = tag(bytes, 0) === 'Exif' ? bytes.subarray(6) : bytes
  const order = utf8.decode(data.subarray(0, 2))
  if (data.length < 8 || (order !== 'II' && order !== 'MM')) return null
  const le = order === 'II'
  const dv = view(data)
  const u16 = (at: number) => dv.getUint16(at, le)
  const u32 = (at: number) => dv.getUint32(at, le)
  if (u16(2) !== 42) return null
  // Follow IFD0 -> ExifIFD only; do not treat thumbnail metadata as the image's.
  let directory = u32(4)
  for (let depth = 0; depth < 2 && directory >= 8; depth++) {
    if (directory + 2 > data.length) break
    const count = u16(directory)
    if (directory + 2 + 12 * count > data.length) break
    let sub = 0
    for (let i = 0; i < count; i++) {
      const pos = directory + 2 + 12 * i
      const key = u16(pos)
      if (key === 0x8769) sub = u32(pos + 8)
      if (key !== 0x9286 && key !== 0x02bc) continue
      const length = u32(pos + 4)
      const offset = length <= 4 ? pos + 8 : u32(pos + 8)
      if (offset + length > data.length) continue
      const value = data.subarray(offset, offset + length)
      const result = key === 0x9286 ? userComment(value, le) : xmp(value)
      if (result) return result
    }
    directory = sub
  }
  return null
}

function jpeg(data: Uint8Array) {
  const dv = view(data)
  for (let p = 2; p + 3 < data.length && data[p] === 0xff; ) {
    while (data[p] === 0xff) p++
    const marker = data[p++]
    if (marker === 0xda || marker === 0xd9 || p + 2 > data.length) break
    if (marker === 1 || (marker >= 0xd0 && marker <= 0xd7)) continue
    const size = dv.getUint16(p)
    if (size < 2 || p + size > data.length) break
    if (marker === 0xe1) {
      const block = data.subarray(p + 2, p + size)
      const result = tag(block, 0) === 'Exif' ? exif(block) : xmp(block)
      if (result) return result
    }
    p += size
  }
  return null
}

function webp(data: Uint8Array) {
  const dv = view(data)
  const limit = dv.getUint32(4, true) + 8
  if (limit > data.length) return null
  for (let p = 12; p + 8 <= limit; ) {
    const kind = tag(data, p)
    const size = dv.getUint32(p + 4, true)
    if (p + 8 + size > limit) break
    const block = data.subarray(p + 8, p + 8 + size)
    const result = kind === 'EXIF' ? exif(block) : kind === 'XMP ' ? xmp(block) : null
    if (result) return result
    p += 8 + size + (size % 2)
  }
  return null
}

function pngText(kind: string, data: Uint8Array) {
  const end = data.subarray(0, 80).indexOf(0)
  if (end < 1) return null
  const key = utf8.decode(data.subarray(0, end))
  const direct = key === 'AIGC'
  if (!direct && key !== 'XML:com.adobe.xmp') return null
  const carrier = 'PNG ' + kind
  const unreadable = () => (direct ? parse('', carrier) : null)
  let pos = end + 1
  if (data.length > maxMetadata || kind === 'zTXt') return unreadable()
  if (kind === 'iTXt') {
    if (data[pos++] !== 0 || data[pos++] !== 0) return unreadable()
    // Skip the language tag and translated keyword.
    for (let i = 0; i < 2; i++) {
      pos = data.indexOf(0, pos) + 1
      if (!pos) return unreadable()
    }
  }
  const value = data.subarray(pos)
  return direct ? parse(utf8.decode(value), carrier) : xmp(value)
}

const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let i = 0; i < 8; i++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0)
  return value
})

function crc32(bytes: Uint8Array) {
  let crc = 0xffffffff
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

function inspectPng(data: Uint8Array, writing = false) {
  if (!isPng(data)) return null
  const dv = view(data)
  let found: LabelRecord | null = null
  let pixels = false
  for (let p = 8; p + 12 <= data.length; ) {
    const size = dv.getUint32(p)
    const kind = tag(data, p + 4)
    const end = p + 8 + size
    if (end + 4 > data.length) return null
    if (p === 8 && (kind !== 'IHDR' || size !== 13 || !dv.getUint32(16) || !dv.getUint32(20))) return null
    const block = data.subarray(p + 8, end)
    const meta =
      kind === 'eXIf' ? exif(block) : ['tEXt', 'iTXt', 'zTXt'].includes(kind) ? pngText(kind, block) : null
    if ((writing || meta) && crc32(data.subarray(p + 4, end)) !== dv.getUint32(end)) {
      if (writing) return null
      if (meta) meta.complete = false
    }
    if (meta) {
      if (found)
        found.complete = false // More than one source record: review manually.
      else found = meta
    }
    if (kind === 'IDAT' && size) pixels = true
    if (kind === 'IEND') return size === 0 && pixels && end + 4 === data.length ? { found } : null
    p = end + 4
  }
  return null
}

function readRecord(bytes: ArrayBuffer): LabelRecord | null {
  const data = new Uint8Array(bytes)
  if (isPng(data)) return inspectPng(data)?.found ?? null
  if (data[0] === 0xff && data[1] === 0xd8) return jpeg(data)
  if (tag(data, 0) === 'RIFF' && tag(data, 8) === 'WEBP') return webp(data)
  return null
}

/** Read only declared metadata containers; never search encoded pixels for JSON. */
export function readLabel(bytes: ArrayBuffer): LabelInfo | null {
  const record = readRecord(bytes)
  if (!record) return null
  const { producer, id, label, carrier, complete } = record
  return { producer, id, label, carrier, complete }
}

function embed(png: ArrayBuffer, fields: Record<string, unknown>): Uint8Array<ArrayBuffer> {
  const source = new Uint8Array(png)
  const info = inspectPng(source, true)
  if (!info) throw new Error('PNG 格式或校验码异常，请重新导出图片。')
  if (info.found) throw new Error('图片已有 AIGC 标识，请保留原始记录。')
  const payload = JSON.stringify({ AIGC: fields })
  // tEXt is Latin-1. JSON escapes preserve Chinese and surrogate pairs across readers.
  const ascii = payload.replace(
    /[\u007f-\uffff]/g,
    (s) => '\\u' + s.charCodeAt(0).toString(16).padStart(4, '0'),
  )
  const text = new TextEncoder().encode('tEXtAIGC\0' + ascii)
  if (text.length - 4 > maxMetadata) throw new Error('原始标识过大，请人工核对。')
  const output = new Uint8Array(source.length + text.length + 8)
  const dv = view(output)
  const pos = 33 // immediately after IHDR, before IDAT
  output.set(source.subarray(0, pos))
  dv.setUint32(pos, text.length - 4)
  output.set(text, pos + 4)
  dv.setUint32(pos + 4 + text.length, crc32(text))
  output.set(source.subarray(pos), pos + 8 + text.length)
  return output
}

/** For a freshly rendered PNG. Never alter the original or overwrite its provenance. */
export function writeLabel(png: ArrayBuffer, producer: string, id: string): Uint8Array<ArrayBuffer> {
  producer = field(producer)
  id = field(id)
  if (!producer || !id) throw new Error('请填写有效的生成服务提供者和内容编号。')
  // GB 45438-2025 Appendix E: on first issue, propagation mirrors production.
  return embed(png, {
    Label: '1',
    ContentProducer: producer,
    ProduceID: id,
    ReservedCode1: '',
    ContentPropagator: producer,
    PropagateID: id,
    ReservedCode2: '',
  })
}

/** Copy the source declaration, not a guarantee that a signature survives rendering. */
export function preserveLabel(png: ArrayBuffer, original: ArrayBuffer): Uint8Array<ArrayBuffer> {
  const record = readRecord(original)
  if (!record?.complete || !record.payload) throw new Error('原图标识缺失或不完整，请人工核对。')
  const fields = record.payload
  for (const key of ['ReservedCode1', 'ReservedCode2', 'ContentPropagator', 'PropagateID']) {
    if (key in fields && typeof fields[key] !== 'string') throw new Error('原图标识字段格式异常。')
  }
  if (!!field(fields.ContentPropagator) !== !!field(fields.PropagateID)) {
    throw new Error('原图传播信息不完整，请人工核对。')
  }
  return embed(png, fields)
}
