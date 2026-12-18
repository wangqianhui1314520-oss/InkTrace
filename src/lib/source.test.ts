import { describe, it, expect } from 'vitest'
import { localAnswer, summaryForModel, trace, referenceView } from './source'
import type { Audit } from './audit'
function demo(extra: Partial<Audit> = {}) {
  return {
    name: 'private-name.mp4',
    rights: { note: 'private notes', answers: [0, 0, 0, 0] },
    hints: [],
    wm: { found: false, method: 'ocr' },
    libraryCount: 0,
    matches: [],
    label: null,
    video: {
      duration: 6,
      frames: [{ time: 1.25, wm: { method: 'ocr', found: false, platforms: ['抖音'] } }],
    },
    ...extra,
  } as Audit
}
const record = {
  label: '1',
  producer: '1234567890EXAMPLE',
  id: 'personal_id',
  complete: true,
  carrier: 'MP4',
}
const link = 'https://www.douyin.com/video/123456780'
describe('来源证据与隐私边界', () => {
  it('传播水印不证明作者或 AI', () => {
    const d = demo()
    expect(trace(d).summary).toMatch(/抖音.*传播/)
    expect(localAnswer('这个视频从哪来？', d)).toContain('00:01.25')
    expect(summaryForModel(d)).toMatchObject({ text: '未检出', platforms: ['抖音'], hits: 0 })
  })
  it('生成代码不反推机构，微信容器不代表在微信制作', () => {
    const d = demo({
      video: { duration: 6, frames: [] },
      origin: { containers: ['微信封装'] },
      label: record,
    })
    const answer = localAnswer('谁发布的', d)
    expect(answer).toContain('尚未映射')
    expect(answer).toContain('微信封装')
    expect(answer).toContain('画面未检查')
  })
  it('只有规范链接可显示，区分手动登记与文件来源', () => {
    const d = demo({
      origin: { links: ['javascript:evil', 'https://example.org/', link] },
      matches: [{ name: 'ref', id: 'fake', score: 100, referenceUrl: link }],
    })
    expect(
      trace(d)
        .list.filter((x) => x.url)
        .map((x) => x.title),
    ).toEqual(['文件内作品链接', '本地文件一致'])
    expect(trace(d).caveat).toContain('尚未核实')
  })
  it('相似画面有链接也不作为确证', () => {
    const d = demo({ matches: [{ id: 'ref', name: 'ref', score: 96, referenceUrl: link }] })
    expect(trace(d).list[0].note).toContain('不能据此认定')
    expect(trace(d).summary).not.toContain('相同文件')
  })
  it('云端上下文只含白名单枚举与计数', () => {
    const d = demo({
      origin: { links: [link], propagator: 'private channel' },
      matches: [{ id: 'private', score: 100, name: 'private' }],
      label: record,
      hints: ['private'],
    })
    const summary = summaryForModel(d)
    expect(summary).toMatchObject({
      kind: '视频',
      label: '声明生成',
      producer: '代码',
      match: '相同文件',
      links: 1,
    })
    expect(JSON.stringify(summary)).not.toMatch(/private|123456|personal|EXAMPLE|http/i)
  })
  it('未选作品及低置信情况不作鉴定', () => {
    expect(localAnswer('哪里来的？', null)).toContain('先在')
    expect(summaryForModel(null)).toEqual({ kind: '未选择' })
    expect(summaryForModel(demo({ label: { ...record, label: '3' } }))).toMatchObject({ label: '疑似' })
    expect(localAnswer('准确率100%吗', demo())).toContain('不能保证')
  })
  it('未解码且仅比对哈希时向模型传达限制', () => {
    const r = demo({ video: { duration: 6, frames: [] }, libraryCount: 1 })
    expect(summaryForModel(r)).toMatchObject({ match: '仅哈希未命中', frames: 0, hits: 0 })
  })
  it('历史显示读取当前素材登记，不保留已删除的链接', () => {
    const r = demo({ matches: [{ id: 'ref', name: 'ref', score: 100 }] })
    const view = referenceView(r, [{ ...demo(), id: 'ref', referenceUrl: link }])!
    expect(trace(view).list[0].url).toBe(link)
    expect(r.matches[0].referenceUrl).toBeUndefined()
    expect(trace(referenceView(view, [])!).list[0].url).toBeUndefined()
    expect(localAnswer('视频来自哪个平台', view)).toContain('登记链接')
  })
  it('旧历史无 origin、platforms 不抛错', () => {
    const d = demo({ video: undefined })
    expect(trace(d).list).toEqual([])
    expect(summaryForModel(d)).toMatchObject({ kind: '图片', platforms: [] })
  })
})
