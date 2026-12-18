import { expect, it, describe } from 'vitest'
import {
  evidenceLabel,
  evidenceScope,
  evidenceSummary,
  engines,
  parseScore,
  reviewText,
  thumbnailBatch,
  ocrReview,
} from './review'
import { summaryForModel } from './source'
import type { Audit } from './audit'

const pic = 'data:image/webp;base64,AAAA'
const r = {
  wm: { found: false, method: 'ocr' },
  video: { frames: [{ time: 0, wm: { found: false, method: 'ocr', paddle: 'checked' }, pic }], duration: 1 },
  name: 'personal-name',
  pic,
  matches: [],
  rights: { note: 'private', answers: [] },
  hints: [],
  libraryCount: 0,
} as unknown as Audit
const high = parseScore('aegis', { id: 'aegis', score: 0.91, frames: 16 })
const low = parseScore('aegis', { id: 'aegis', score: 0.01, frames: 16 })
describe('模型信号与声明证据分离', () => {
  it('视频与图片使用不同模型', () => {
    expect(engines(true)).toEqual(['trace', 'aegis', 'mars', 'sscd'])
    expect(engines(false)).toEqual(['ufd', 'sscd'])
  })
  it('GPTTrace 按公开 served 阈值分段，不套用其他分类器的阈值', () => {
    const mid = parseScore('trace', { id: 'trace', score: 0.88, frames: 16 })
    expect(evidenceLabel(mid)).toBe('信号不明确')
    expect(evidenceLabel({ ...mid, score: 1 / (1 + Math.exp(-2.0797)) })).toBe('信号不明确')
    expect(evidenceLabel({ ...mid, score: 0.89 })).toBe('生成信号较强')
    expect(evidenceLabel({ ...mid, score: 0.15 })).toBe('信号较弱')
  })
  it('两项生成模型分歧时保留原声明，不做分数平均', () => {
    const trace = parseScore('trace', { id: 'trace', score: 0.96, frames: 16 })
    const review = { trace, aegis: low }
    expect(evidenceSummary({ ...r, review })).toContain('差异')
    expect(
      evidenceSummary({
        ...r,
        review,
        label: { complete: true, label: '1', id: '1', producer: 'demo', carrier: 'MP4' },
      }),
    ).toContain('保留声明')
    expect(reviewText({ ...r, review })).toContain('GPTTrace')
  })
  it('低模型分不推翻明确文件声明', () => {
    const x = {
      ...r,
      label: { complete: true, label: '1', id: '1', producer: 'demo', carrier: 'MP4' },
      review: { aegis: low },
    }
    expect(evidenceSummary(x)).toContain('保留声明')
    expect(x.label.label).toBe('1')
  })
  it('强信号不能直接改成 AI 标签', () => {
    const x = { ...r, review: { aegis: high } }
    expect(reviewText(x)).toContain('不自动补标')
    expect(summaryForModel(x)).toEqual(summaryForModel(r))
    expect(x.wm.found).toBe(false)
  })
  it('分歧与鉴别范围单独解释', () => {
    const mars = parseScore('mars', {
      id: 'mars',
      score: 0.9,
      frames: 64,
      startTime: 0,
      endTime: 2,
      peakTime: 1,
    })
    expect(evidenceLabel(mars)).toContain('操纵')
    expect(evidenceScope(mars)).toContain('00:01.00')
    expect(evidenceSummary({ ...r, review: { aegis: low, mars } })).toContain('差异')
    expect(ocrReview(r)).toContain('PaddleOCR')
    expect(ocrReview(r)).toContain('0/1 帧')
  })
  it('未校准中段不作结论', () => expect(evidenceLabel({ ...high, score: 0.5 })).toBe('信号不明确'))
  it('小分数不四舍五入为零', () => {
    expect(reviewText({ ...r, review: { aegis: { ...low, score: 0.000047 } } })).toContain('< 0.001')
    expect(reviewText({ ...r, review: { aegis: { ...high, score: 0.99999 } } })).toContain('> 0.999')
  })
  it('失败不是低分', () => {
    expect(() => parseScore('aegis', { ...high, score: NaN })).toThrow()
    expect(() => parseScore('ufd', high)).toThrow()
    expect(() => parseScore('aegis', { ...high, frames: 0 })).toThrow()
  })
  it('SSCD 限制批量大小且不外发名字和备注', () => {
    const assets = Array.from({ length: 50 }, (_, i) => ({ ...r, id: 'ref' + i }))
    const batch = thumbnailBatch(r, assets)
    expect(batch.refs.length).toBe(40)
    expect(batch.body).not.toMatch(/personal|private|ref3/)
    const match = parseScore('sscd', { id: 'sscd', score: 1, frames: 1, queryIndex: 0, refIndex: 0 }, batch)
    expect(match.nearest?.name).toEqual(r.name)
    expect(evidenceScope(match)).toContain('40/50')
    expect(evidenceLabel(match)).not.toContain('相同文件')
    expect(() => thumbnailBatch(r, [])).toThrow()
  })
})
