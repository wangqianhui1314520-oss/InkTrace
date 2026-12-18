import { Buffer } from 'node:buffer'
import { describe, expect, it } from 'vitest'
import { sourceLink } from './sourceLink'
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
    expect(result.origin).toEqual({ containers: ['微信封装'] })
  })
  it('普通平台视频 ID 与编码器字段不是 AIGC 声明', async () => {
    const result = await videoMetadata(movie({ comment: 'vid:example-1234', encoder: 'Lavf58' }))
    expect(result.label).toBeNull()
    expect(result).not.toHaveProperty('origin')
  })
})

describe('仅返回有据可查的来源线索', () => {
  const fields = {
    ...JSON.parse(original).AIGC,
    ContentPropagator: '分发服务-01',
    PropagateID: 'distribution-01',
    ReservedCode2: 'internal-only',
  }
  const douyin = 'https://www.douyin.com/video/7123456789012345678'
  const bilibili = 'https://www.bilibili.com/video/BV1xx411c7mD'
  const youtube = 'https://www.youtube.com/watch?v=AbCDef_12-3'
  const kuaishou = 'https://www.kuaishou.com/short-video/3abc123456xyz'

  it('初次生成时传播字段镜像不算新线索；保留工具提示', async () => {
    const result = await videoMetadata(movie({ AIGC: original, encoder: 'OpenAI' }))
    expect(result).not.toHaveProperty('origin')
    expect(result.hints).toContain('OpenAI')
  })

  it('MP4、MOV、WebM 只公开传播服务名，不公开传播编号、预留字段或扩展', async () => {
    const raw = JSON.stringify({ AIGC: { ...fields, Url: douyin } })
    for (const file of [movie({ AIGC: raw }), movie({ AIGC: raw }, undefined, true), webm(raw)]) {
      const result = await videoMetadata(file)
      expect(result.origin).toEqual({ propagator: fields.ContentPropagator })
      expect(result.raw).toBe(raw)
    }
  })

  it('非法传播字段即使均被清空也不得作为完整声明保留', async () => {
    for (const invalid of [' '.repeat(2), 'x'.repeat(513), 'bad\nvalue']) {
      const result = await videoMetadata(
        movie({ AIGC: JSON.stringify({ ...fields, ContentPropagator: invalid, PropagateID: invalid }) }),
      )
      expect(result.label?.complete).toBe(false)
      expect(result.raw).toBeUndefined()
      expect(result.origin).toBeUndefined()
    }
  })
  it('异常、冲突、缺失、超长、未知值或夹带链接的传播字段均不展示', async () => {
    for (const patch of [
      { Label: '4' },
      { ProduceID: '' },
      { ContentPropagator: null },
      { ContentPropagator: '未知' },
      { ContentPropagator: 'U n k n o w n' },
      { ContentPropagator: '名'.repeat(81) },
      { ContentPropagator: douyin },
      { ContentPropagator: '名称\u200b' },
      { PropagateID: ' ' },
      { PropagateID: '0' },
      { PropagateID: 'N/A' },
      { PropagateID: 42 },
      { PropagateID: 'x'.repeat(129) },
    ]) {
      const result = await videoMetadata(movie({ AIGC: JSON.stringify({ ...fields, ...patch }) }))
      expect(result).not.toHaveProperty('origin')
    }
    const conflict = await videoMetadata(movie({ AIGC: JSON.stringify(fields), aigc: original }))
    expect(conflict).not.toHaveProperty('origin')
  })

  it('从指定字段提取并去重 HTTPS 作品页，与封装和传播声明并存', async () => {
    const result = await videoMetadata(
      movie({
        wxMeta: '{"WXVer":1,"other":"not-for-display"}',
        AIGC: JSON.stringify(fields),
        source_url: douyin,
        comment: douyin + '/',
        description: bilibili + '/',
        purl: youtube,
        url: kuaishou,
      }),
    )
    expect(result.origin).toEqual({
      propagator: fields.ContentPropagator,
      containers: ['微信封装'],
      links: [douyin, bilibili, youtube, kuaishou],
    })
  })

  it('规范化主域、大小写和路径末尾斜杠；保留作品 ID 大小写', async () => {
    expect(sourceLink('  ' + douyin + '/  ')).toBe(douyin)
    const result = await videoMetadata(
      movie({
        webpage_url: 'HTTPS://YOUTUBE.COM/shorts/AbCDef_12-3/',
        source: 'https://bilibili.com/video/av123456',
      }),
    )
    expect(result.origin?.links).toEqual([
      'https://www.youtube.com/shorts/AbCDef_12-3',
      'https://www.bilibili.com/video/av123456',
    ])
  })

  it('不从标题、工具、版权、私有字段、载荷或普通 ID 猜测作品链接', async () => {
    const result = await videoMetadata(
      movie(
        { title: douyin, encoder: bilibili, copyright: youtube, vid: kuaishou, extension: douyin },
        box('mdat', Buffer.from('wxMeta {"WXVer":1} ' + douyin)),
      ),
    )
    expect(result).not.toHaveProperty('origin')
  })

  it.each([
    'http://www.douyin.com/video/7123456789012345678',
    'https://v.douyin.com/example/',
    'https://b23.tv/example',
    'https://youtu.be/AbCDef_12-3',
    'https://www.douyin.com.evil.test/video/7123456789012345678',
    'https://www.douyin.com@evil.test/video/7123456789012345678',
    'https://www.douyin.com:444/video/7123456789012345678',
    'https://www.douyin.com/user/7123456789012345678',
    'https://WWW.DOUYIN。COM/video/7123456789012345678',
    'https://www.douyin.com/\nvideo/7123456789012345678',
    'https://www.douyin.com/../video/7123456789012345678',
    'https://www.douyin.com/%2e%2e/video/7123456789012345678',
    'https://www.youtube.com/redirect?q=' + douyin,
    'https://www.youtube.com/watch?v=short',
    douyin + '?share_id=example',
    bilibili + '#example',
    youtube + '&t=3',
    youtube + '/',
    kuaishou + '/another-page',
    '转载自 ' + douyin,
  ])('拒绝非规范链接：%s', async (url) => {
    expect(sourceLink(url)).toBeNull()
    expect(await videoMetadata(movie({ url }))).not.toHaveProperty('origin')
  })

  it('损坏、不含有效版本或仅在其他字段提到的 wxMeta 不是封装证据', async () => {
    for (const wxMeta of ['{', '{}', '{"WXVer":0}', '{"WXVer":"abc"}', '{"WXVer":-1}', '{"WXVer":1.5}']) {
      expect(await videoMetadata(movie({ wxMeta, comment: 'wxMeta {"WXVer":1}' }))).not.toHaveProperty(
        'origin',
      )
    }
  })
})
