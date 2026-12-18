import { describe, it, expect } from 'vitest'
import { findings, type Audit, audit } from './audit'
const report = (value: string, timedOut = false) =>
  ({
    label: {
      complete: ['1', '2', '3'].includes(value),
      label: value,
      id: '123',
      producer: 'source',
      carrier: 'MP4 AIGC',
    },
    wm: { found: false, method: 'ocr', error: true },
    matches: [],
    hints: [],
    rights: { answers: [0, 0, 0, 0], note: '' },
    video: { duration: 10, frames: [], timedOut },
    libraryCount: 1,
  }) as unknown as Audit
describe('声明与检查覆盖范围分开判定', () => {
  it.each([
    ['1', '已检出', '声明为'],
    ['2', '待复核', '可能'],
    ['3', '待复核', '疑似'],
    ['4', '待复核', '标识值异常'],
  ])('Label=%s', (value, status, meaning) => {
    const rows = findings(report(value))
    expect(rows[1].state).toBe(status)
    expect(rows[1].detail).toContain(meaning)
    expect(rows[0].state).toBe('识别受限')
    expect(rows[3].state).toBe('受限')
  })
  it('超时而不是阴性', () => {
    const rows = findings(report('1', true))
    expect(rows[0].summary).toContain('超时')
    expect(rows[1].state).toBe('已检出')
  })
  it('先拒绝超限视频，不读内容', async () => {
    await expect(
      audit({ name: 'big.mp4', type: 'video/mp4', size: 200 * 1024 * 1024 + 1 } as File, []),
    ).rejects.toThrow('200 MB')
  })
})
