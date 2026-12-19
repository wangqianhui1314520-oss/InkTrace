import { describe, it, expect } from 'vitest'
import { assetRegistry, auditRegistry, csv, stamp } from './registry'
import type { Asset, Audit } from './audit'

const fp = { sha256: 'a'.repeat(64), rgb: [], luminance: [], variance: 0, dHash: '' }
function asset(extra: Partial<Asset> = {}): Asset {
  return {
    id: fp.sha256,
    name: '参考图.png',
    pic: 'data:image/png;base64,AA',
    fp,
    time: Date.UTC(2026, 11, 19, 4, 5),
    ...extra,
  } as Asset
}
function record(extra: Partial<Audit> = {}): Audit {
  return {
    ...asset(),
    bytes: 2048,
    format: 'PNG',
    w: 800,
    h: 600,
    wm: { found: false, method: 'ocr' },
    label: null,
    c2pa: false,
    dst: null,
    hints: [],
    copyright: '',
    libraryCount: 0,
    matches: [],
    rights: { answers: [0, 0, 0, 0], note: '' },
    ...extra,
  } as Audit
}
const rows = (text: string) => text.replace(/^\uFEFF/, '').trimEnd().split('\r\n')
const fields = (line: string) => line.slice(1, -1).split('","')

describe('登记表导出', () => {
  it('CSV 带 BOM、CRLF，并转义引号与逗号', () => {
    const text = csv([['名称', '备注'], ['a,b', '他说"好"']])
    expect(text.startsWith('\uFEFF')).toBe(true)
    expect(text.endsWith('\r\n')).toBe(true)
    expect(rows(text)[1]).toBe('"a,b","他说""好"""')
  })

  it('文件名以公式前缀开头时不被表格软件执行', () => {
    for (const head of ['=', '+', '-', '@']) {
      expect(csv([[head + 'CMD()']])).toContain('"\'' + head + 'CMD()"')
    }
  })

  it('素材登记表区分已登记与未登记来源', () => {
    const link = 'https://www.douyin.com/video/123456780'
    const text = assetRegistry([asset({ referenceUrl: link }), asset({ id: 'b', name: '未登记.png' })])
    const lines = rows(text)
    expect(lines).toHaveLength(3)
    expect(lines[0]).toContain('来源链接')
    expect(fields(lines[1])[6]).toBe(link)
    expect(fields(lines[1])[7]).toBe('已登记')
    expect(fields(lines[2])[7]).toBe('未登记')
  })

  it('视频素材登记时长', () => {
    const text = assetRegistry([asset({ video: { duration: 6, frames: [], mode: 'standard' } })])
    const line = fields(rows(text)[1])
    expect(line[2]).toBe('视频')
    expect(line[3]).toBe('00:06')
  })

  it('作品登记表列出五项状态、授权明细与关联素材来源', () => {
    const link = 'https://www.bilibili.com/video/BV1234567890'
    const library = [asset({ referenceUrl: link })]
    const text = auditRegistry(
      [
        record({
          libraryCount: 1,
          matches: [{ id: fp.sha256, name: '参考图.png', score: 100 }],
          rights: { answers: [1, 2, 1, 3], note: '配乐已购授权' },
        }),
      ],
      library,
    )
    const line = fields(rows(text)[1])
    expect(line[7]).toBe('未检出')
    expect(line[8]).toBe('未检出')
    expect(line[11]).toBe('有疑问')
    expect(line[12]).toContain('参考图片与素材：已确认')
    expect(line[12]).toContain('生成平台使用条款：授权存疑')
    expect(line[13]).toBe('配乐已购授权')
    expect(line[14]).toBe('参考图.png（文件一致）')
    expect(line[15]).toBe(link)
  })

  it('视频作品按视频口径登记授权项', () => {
    const text = auditRegistry(
      [record({ video: { duration: 6, frames: [], mode: 'standard', timedOut: true } })],
      [],
    )
    expect(fields(rows(text)[1])[12]).toContain('配乐、音效与人声：待核对')
  })

  it('空登记仍导出表头', () => {
    expect(rows(assetRegistry([]))).toHaveLength(1)
    expect(rows(auditRegistry([], []))).toHaveLength(1)
  })

  it('导出文件名时间戳到分钟', () => {
    expect(stamp(new Date(2026, 11, 19, 9, 7).getTime())).toBe('202612190907')
  })
})