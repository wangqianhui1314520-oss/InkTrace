import { Buffer } from 'node:buffer'
import { crc32 } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { preserveLabel, readLabel, writeLabel } from './labels'

// A 1x1 PNG with no pre-existing metadata.
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
)
const array = (buffer: Uint8Array) => Uint8Array.from(buffer).buffer
const fields = { Label: '1', ContentProducer: '示例服务', ProduceID: 'ID-001' }
const json = JSON.stringify(fields)
const source = { label: '1', producer: '示例服务', id: 'ID-001', complete: true }

function pngWith(type: string, value: string) {
  const body = Buffer.from(type + value)
  const chunk = Buffer.alloc(body.length + 8)
  chunk.writeUInt32BE(body.length - 4)
  body.copy(chunk, 4)
  chunk.writeUInt32BE(crc32(body), chunk.length - 4)
  return array(Buffer.concat([png.subarray(0, 33), chunk, png.subarray(33)]))
}

function jpeg(app: Buffer) {
  const head = Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0, 0])
  head.writeUInt16BE(app.length + 2, 4)
  return array(Buffer.concat([head, app, Buffer.from([0xff, 0xd9])]))
}

function exifComment(body: string) {
  const tiff = Buffer.alloc(44)
  tiff.write('II')
  tiff.writeUInt16LE(42, 2)
  tiff.writeUInt32LE(8, 4)
  tiff.writeUInt16LE(1, 8)
  tiff.writeUInt16LE(0x8769, 10)
  tiff.writeUInt16LE(4, 12)
  tiff.writeUInt32LE(1, 14)
  tiff.writeUInt32LE(26, 18)
  tiff.writeUInt16LE(1, 26)
  tiff.writeUInt16LE(0x9286, 28)
  tiff.writeUInt16LE(7, 30)
  const comment = Buffer.concat([Buffer.from('UNICODE\0'), Buffer.from(body + '\0', 'utf16le')])
  tiff.writeUInt32LE(comment.length, 32)
  tiff.writeUInt32LE(tiff.length, 36)
  return jpeg(Buffer.concat([Buffer.from('Exif\0\0'), tiff, comment]))
}

describe('PNG metadata export', () => {
  it('writes exactly one first-issue record with a valid CRC and leaves the pixels alone', () => {
    const original = array(png)
    const producer = '星辰"创作"🎨&\\'
    const id = '00007'
    const result = writeLabel(original, producer, id)
    expect(readLabel(result.buffer)).toEqual({
      label: '1',
      producer,
      id,
      complete: true,
      carrier: 'PNG tEXt',
    })
    const output = Buffer.from(result)
    const crcAt = 41 + output.readUInt32BE(33)
    expect(output.subarray(37, 46).toString()).toBe('tEXtAIGC\0')
    expect(crc32(output.subarray(37, crcAt))).toBe(output.readUInt32BE(crcAt))
    expect(JSON.parse(output.subarray(46, crcAt).toString('latin1'))).toEqual({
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
    expect(output.subarray(crcAt + 4)).toEqual(png.subarray(33))
    expect(Buffer.from(original)).toEqual(png)
    expect(() => writeLabel(result.buffer, 'another', id)).toThrow('已有')
  })

  it('rejects broken PNG containers, empty or misleading identities', () => {
    const damaged = array(png)
    new Uint8Array(damaged)[31] ^= 1
    expect(() => writeLabel(damaged, 'A', 'B')).toThrow('PNG')
    expect(() => writeLabel(array(png), ' ', 'B')).toThrow()
    expect(() => writeLabel(array(png), 'A', 'x\u202ey')).toThrow()
  })

  it('preserves the original fields but omits private fields from reports', () => {
    const AIGC = {
      ...fields,
      Label: '3',
      ReservedCode1: 'sha-test',
      ReservedCode2: '第二个字段',
      ContentPropagator: '渠道',
      PropagateID: '123',
      Extension: { keep: true },
    }
    const original = exifComment(JSON.stringify({ AIGC }))
    const output = Buffer.from(preserveLabel(array(png), original))
    expect(JSON.parse(output.subarray(46, 41 + output.readUInt32BE(33)).toString('latin1'))).toEqual({ AIGC })
    expect(readLabel(array(output))).toEqual({ ...source, label: '3', carrier: 'PNG tEXt' })
    expect(() => preserveLabel(array(png), array(png))).toThrow()
    expect(() => preserveLabel(array(png), pngWith('tEXt', 'AIGC\0{}'))).toThrow()
    const invalid = pngWith('tEXt', 'AIGC\0' + JSON.stringify({ ...fields, PropagateID: '123' }))
    expect(() => preserveLabel(array(png), invalid)).toThrow()
  })
})

describe('AIGC metadata inspection', () => {
  it('accepts unwrapped PNG iTXt JSON and distinguishes missing from partial', () => {
    expect(readLabel(pngWith('iTXt', 'AIGC\0\0\0zh\0说明\0' + json))).toEqual({
      ...source,
      carrier: 'PNG iTXt',
    })
    expect(readLabel(pngWith('tEXt', 'AIGC\0{"Label":"3","ProduceID":"test"}'))).toMatchObject({
      label: '3',
      producer: '',
      id: 'test',
      complete: false,
    })
    expect(readLabel(pngWith('tEXt', 'AIGC\0broken'))?.complete).toBe(false)
    expect(readLabel(pngWith('tEXt', 'Comment\0' + JSON.stringify({ AIGC: fields })))).toBeNull()
    expect(readLabel(array(png))).toBeNull()
  })

  it('parses XMP attributes with entities in JPEG APP1 and elements in PNG iTXt', () => {
    const xml = '<rdf:Description TC260:AIGC="' + json.replaceAll('"', '&quot;') + '"/>'
    expect(readLabel(jpeg(Buffer.from('http://ns.adobe.com/xap/1.0/\0' + xml)))).toEqual({
      ...source,
      carrier: 'XMP',
    })
    const value = 'XML:com.adobe.xmp\0\0\0\0\0<TC260:AIGC>' + json + '</TC260:AIGC>'
    expect(readLabel(pngWith('iTXt', value))).toEqual({ ...source, carrier: 'XMP' })
  })

  it('reads a UTF-16 EXIF UserComment, but ignores unrelated comments', () => {
    expect(readLabel(exifComment(JSON.stringify({ AIGC: fields })))).toEqual({
      ...source,
      carrier: 'EXIF UserComment',
    })
    expect(readLabel(exifComment('Example: ' + json))).toBeNull()
  })

  it('skips padded RIFF chunks to find WebP XMP', () => {
    const app = Buffer.from('<TC260:AIGC>' + json + '</TC260:AIGC>')
    const header = Buffer.from('RIFF....WEBPJUNK....x\0XMP ....')
    header.writeUInt32LE(1, 16)
    header.writeUInt32LE(app.length, 26)
    const webp = Buffer.concat([header, app, Buffer.alloc(app.length % 2)])
    webp.writeUInt32LE(webp.length - 8, 4)
    expect(readLabel(array(webp))).toEqual({ ...source, carrier: 'XMP' })
  })

  it('handles truncated inputs and oversized chunk lengths without scanning random bytes', () => {
    for (let i = 0; i < png.length; i++) expect(readLabel(array(png.subarray(0, i)))).toBeNull()
    const invalid = Buffer.from(png)
    invalid.writeUInt32BE(0xffffffff, 33)
    expect(readLabel(array(invalid))).toBeNull()
    expect(readLabel(array(Buffer.from(json)))).toBeNull()
  })
})
