import { Buffer } from 'node:buffer'
import { describe, expect, it } from 'vitest'
import { makeVideoLabel, videoMetadata } from './videoMetadata'

// Minimal containers without codecs exercise the actual demuxer on every unit test run.
function word(n: number) {
  const b = Buffer.alloc(4)
  b.writeUInt32BE(n)
  return b
}
function box(type: string | Buffer, ...body: Buffer[]) {
  const data = Buffer.concat([typeof type === 'string' ? Buffer.from(type) : type, ...body])
  return Buffer.concat([word(data.length + 4), data])
}
function movie(tags: Record<string, string>, additional = Buffer.alloc(0), mov = false) {
  const hd = Buffer.alloc(100)
  hd.writeUInt32BE(1000, 12)
  const entries = Object.entries(tags)
  const keys = box(
    'keys',
    word(0),
    word(entries.length),
    ...entries.map(([key]) => box('mdta', Buffer.from(key))),
  )
  const items = box(
    'ilst',
    ...entries.map(([, value], i) => box(word(i + 1), box('data', word(1), word(0), Buffer.from(value)))),
  )
  const meta = box('meta', mov ? Buffer.alloc(0) : word(0), keys, items)
  const data = Buffer.concat([
    box('ftyp', Buffer.from(mov ? 'qt  ' : 'isom'), word(0)),
    additional,
    box('moov', box('mvhd', hd), box('udta', meta)),
  ])
  return new File([data], mov ? 'test.mov' : 'test.mp4')
}
function webm(raw: string) {
  function element(id: string, ...body: Buffer[]) {
    const payload = Buffer.concat(body)
    const size = Buffer.alloc(2)
    size.writeUInt16BE(0x4000 + payload.length)
    return Buffer.concat([Buffer.from(id, 'hex'), size, payload])
  }
  const header = element('1a45dfa3', element('4282', Buffer.from('webm')))
  const simple = element('67c8', element('45a3', Buffer.from('AIGC')), element('4487', Buffer.from(raw)))
  const segment = element('18538067', element('1254c367', element('7373', simple)))
  return new File([header, segment], 'test.webm')
}
const original = makeVideoLabel('  测试服务 ', ' demo-id ')
describe('视频标识', () => {
  it('首次写入七个字段；过滤空白和控制符', () => {
    expect(JSON.parse(original)).toEqual({
      AIGC: {
        Label: '1',
        ContentProducer: '测试服务',
        ProduceID: 'demo-id',
        ContentPropagator: '测试服务',
        PropagateID: 'demo-id',
        ReservedCode1: '',
        ReservedCode2: '',
      },
    })
    expect(() => makeVideoLabel(' ', '编号')).toThrow()
    expect(() => makeVideoLabel('服务', '编号\u202e')).toThrow()
  })
  it('MP4 mdta 和 WebM SimpleTag 均能读取，并保留原扩展和传播字段', async () => {
    const raw = JSON.stringify({
      AIGC: { ...JSON.parse(original).AIGC, ReservedCode1: 'secret', PropagateID: '42', Extension: 'extra' },
    })
    for (const file of [movie({ AIGC: raw }), webm(raw)]) {
      const result = await videoMetadata(file)
      expect(result.raw).toBe(raw)
      expect(result.label).toMatchObject({ producer: '测试服务', id: 'demo-id', label: '1', complete: true })
      expect(JSON.stringify(result.label)).not.toContain('secret')
    }
  })
  it('MOV 无 version/flags，可识别无外层包装的声明和工具线索', async () => {
    const data = await videoMetadata(
      movie(
        { aigc: JSON.stringify(JSON.parse(original).AIGC), encoder: 'OpenAI', copyright: 'Studio' },
        undefined,
        true,
      ),
    )
    expect(data.label?.complete).toBe(true)
    expect(data.hints).toContain('OpenAI')
    expect(data.copyright).toBe('Studio')
  })
  it('标签损坏、冲突、字段不成对时提示复核，不供导出', async () => {
    const inputs: Record<string, string>[] = [
      { AIGC: '{' },
      { AIGC: '{"Label":"1"}' },
      { AIGC: original, aigc: original },
      { AIGC: original.replace('"PropagateID":"demo-id"', '"PropagateID":""') },
    ]
    for (const tags of inputs) {
      const res = await videoMetadata(movie(tags))
      expect(res.label?.complete).toBe(false)
      expect(res.raw).toBeUndefined()
    }
  })
  it('忽略媒体数据和标题中的假标签、来源及工具名', async () => {
    const data = await videoMetadata(
      movie({ title: 'OpenAI C2PA ' + original }, box('mdat', Buffer.from('c2pa.claim ' + original))),
    )
    expect(data).toEqual({ label: null, c2pa: false, dst: null, hints: [], copyright: '' })
  })
  it('只将顶级 C2PA manifest UUID 当作凭证线索，不把它当作 AIGC 标签', async () => {
    const uuid = Buffer.from('d8fec3d61b0e483c92975828877ec481', 'hex')
    const payload = Buffer.from(
      'digitalSourceType https://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia',
    )
    const data = await videoMetadata(
      movie({}, box('uuid', uuid, word(0), Buffer.from('manifest\0'), Buffer.alloc(8), payload)),
    )
    expect(data).toMatchObject({ c2pa: true, label: null, dst: 'trainedAlgorithmicMedia' })
    expect(
      (await videoMetadata(movie({}, box('uuid', Buffer.alloc(16), word(0), Buffer.from('manifest\0')))))
        .c2pa,
    ).toBe(false)
  })
  it('容器解析失败与未检出不同', async () => {
    await expect(videoMetadata(new File(['broken'], 'test.mp4'))).rejects.toThrow('视频容器解析失败')
  })
})

describe('短视频二次封装', () => {
  it('微信转存类结构：mdta/AIGC 内为直接 JSON，传播字段均空', async () => {
    const raw = JSON.stringify({
      Label: '1',
      ContentProducer: 'PRODUCER-01',
      ProduceID: 'ID-01',
      ContentPropagator: '',
      PropagateID: '',
      ReservedCode1: '',
      ReservedCode2: '',
    })
    const result = await videoMetadata(movie({ wxMeta: '{"WXVer":123}', AIGC: raw, encoder: 'Lavf58' }))
    expect(result.label).toMatchObject({ label: '1', producer: 'PRODUCER-01', id: 'ID-01', complete: true })
    expect(result.raw).toBe(raw)
  })
  it('普通平台视频 ID 与编码器字段不是 AIGC 声明', async () => {
    expect((await videoMetadata(movie({ comment: 'vid:example-1234', encoder: 'Lavf58' }))).label).toBeNull()
  })
})
