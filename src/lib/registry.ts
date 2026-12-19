/** 登记表导出：把本机登记的素材来源与作品自查结果导出为可用 Excel 打开的 CSV。 */
import { type Asset, type Audit, dateText, findings, rightsLines, sizeText } from './audit'
import { clock } from './video'

// Excel 需要 BOM 才会按 UTF-8 解析中文。
const BOM = '\uFEFF'

/** 转义逗号、引号与换行；文件名可能以 = + - @ 开头，避免被表格软件当作公式执行。 */
function cell(value: string | number) {
  let text = String(value ?? '')
  if (/^[=+\-@\t\r]/.test(text)) text = "'" + text
  return '"' + text.replace(/"/g, '""') + '"'
}

export function csv(rows: (string | number)[][]) {
  return BOM + rows.map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n'
}

/** 文件名用的时间戳，精确到分钟。 */
export function stamp(time = Date.now()) {
  return dateText(time).replace(/[-: ]/g, '')
}

/** 素材来源登记表：每件参考素材一行，记录指纹与已登记的来源链接。 */
export function assetRegistry(assets: Asset[]) {
  return csv([
    ['序号', '素材名称', '类型', '时长', 'SHA-256', '登记时间', '来源链接', '来源登记状态'],
    ...assets.map((a, i) => [
      i + 1,
      a.name,
      a.video ? '视频' : '图片',
      a.video ? clock(a.video.duration) : '',
      a.fp.sha256,
      dateText(a.time),
      a.referenceUrl || '',
      a.referenceUrl ? '已登记' : '未登记',
    ]),
  ])
}

/** 作品自查登记表：每件作品一行，含五项检查状态、授权核对与关联素材的来源链接。 */
export function auditRegistry(reports: Audit[], assets: Asset[]) {
  const links = new Map(assets.map((a) => [a.id, a.referenceUrl || '']))
  return csv([
    [
      '序号',
      '作品名称',
      '自查时间',
      '类型',
      '规格',
      '文件大小',
      'SHA-256',
      '显式标识',
      '隐式标识',
      '内容凭证',
      '相似作品',
      '版权授权',
      '授权核对明细',
      '授权备注',
      '关联素材',
      '素材来源链接',
    ],
    ...reports.map((r, i) => {
      const rows = findings(r)
      const urls = r.matches.map((m) => m.referenceUrl || links.get(m.id) || '').filter(Boolean)
      return [
        i + 1,
        r.name,
        dateText(r.time),
        r.video ? '视频' : '图片',
        r.w + ' × ' + r.h + ' px',
        sizeText(r.bytes),
        r.fp.sha256,
        rows[0].state,
        rows[1].state,
        rows[2].state,
        rows[3].state,
        rows[4].state,
        rightsLines(r.rights, !!r.video).join('；'),
        r.rights.note,
        r.matches.map((m) => m.name + '（' + (m.score === 100 ? '文件一致' : m.score + ' 分') + '）').join('；'),
        Array.from(new Set(urls)).join('；'),
      ]
    }),
  ])
}