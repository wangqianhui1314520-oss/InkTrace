import type { Asset, Audit } from './audit'
import { clock } from './video'
import { visibleLabelState } from './detect/visible-label'
import limits from './model-thresholds.json'

const traceStrong = 1 / (1 + Math.exp(-limits.traceServedLogit))
const strong = (e: Evidence) => (e.id === 'trace' ? e.score > traceStrong : e.score >= limits.strong)
const weak = (e: Evidence) => e.score <= limits.weak

export const names = {
  trace: 'GPTTrace v8',
  aegis: 'AEGIS',
  mars: 'MARS',
  ufd: 'UniversalFakeDetect',
  sscd: 'SSCD',
}
export type Model = keyof typeof names
export type Scores = Partial<Record<Model, Evidence>>
export type Evidence = {
  id: Model
  score: number
  frames: number
  startTime?: number
  endTime?: number
  peakTime?: number
  nearest?: { name: string; queryTime?: number; refTime?: number; assets: number; total: number }
}
export const titles: Record<Model, string> = {
  trace: '生成特征 · 双速抽帧',
  aegis: '生成特征 · 时序复核',
  mars: '合成与篡改特征',
  ufd: '图片生成特征',
  sscd: '素材库相似度',
}
export function engines(video: boolean): Model[] {
  return video ? ['trace', 'aegis', 'mars', 'sscd'] : ['ufd', 'sscd']
}
export function ocrReview(r: Audit) {
  const rows = r.video ? r.video.frames.map((f) => f.wm) : [r.wm]
  const count = rows.filter((v) => v?.paddle === 'hit' || v?.paddle === 'checked').length
  const hits = rows.filter((v) => visibleLabelState(v ?? null) === 'detected').length
  const overview = r.video ? '画面声明 ' + hits + '/' + rows.length + ' 帧 · ' : ''
  const bad = rows.some((v) => v?.paddle === 'unavailable')
  if (!count && !bad) return r.video && !rows.length ? '未解码画面' : '本次未启用二次识别'
  return (
    overview +
    (count ? 'PaddleOCR 复读 ' + count + (r.video ? ' 帧。' : ' 幅。') : '') +
    (bad ? '部分复读未完成，保留首读结果。' : '')
  )
}
export function evidenceLabel(e: Evidence) {
  if (e.id === 'sscd') return '最接近的参考画面'
  if (strong(e)) return e.id === 'mars' ? '操纵信号较强' : '生成信号较强'
  if (weak(e)) return '信号较弱'
  return '信号不明确'
}
export function evidenceScope(e: Evidence) {
  if (e.id === 'ufd') return '中心 224 × 224 像素，可能漏检插画和新型生成图'
  if (e.id === 'sscd') {
    const m = e.nearest
    if (!m) return '只对照本机缩略图'
    const time = (t?: number) => (t === undefined ? '' : ' ' + clock(t, true))
    return (
      '已比对 ' +
      m.assets +
      '/' +
      m.total +
      ' 份素材 · 当前画面' +
      time(m.queryTime) +
      ' ↔ ' +
      m.name +
      time(m.refTime) +
      '。排名第一也可能不相关。'
    )
  }
  const range =
    e.startTime !== undefined && e.endTime !== undefined
      ? clock(e.startTime, true) + ' – ' + clock(e.endTime, true)
      : '视频中段抽样'
  return (
    range +
    ' · ' +
    e.frames +
    (e.id === 'trace' ? ' 帧 · 取逐帧输出的中位数' : ' 帧') +
    (e.peakTime === undefined ? '' : ' · 正向贡献最高 ' + clock(e.peakTime, true))
  )
}
export function evidenceSummary(r: Audit) {
  const s = r.review ?? {}
  const generators = (r.video ? [s.trace, s.aegis] : [s.ufd]).filter((v): v is Evidence => !!v)
  const seen = visibleLabelState(r.wm) === 'detected' || (r.label?.complete && r.label.label === '1')
  const hasStrong = generators.some(strong)
  const hasWeak = generators.some(weak)
  if (hasStrong && hasWeak)
    return '两项生成模型的信号差异较大。' + (seen ? '保留声明，' : '不自动补标，') + '请核对原件与创作记录。'
  if (seen && hasWeak) return '文件已有 AI 声明，但有模型信号较弱。保留声明，核对原始导出记录。'
  if (s.mars && ((hasStrong && weak(s.mars)) || (strong(s.mars) && hasWeak)))
    return '模型信号差异较大。整段生成和局部篡改是不同问题，请复查抽样片段。'
  if (!seen && hasStrong) return '未读到肯定的 AI 声明，但抽样中有较强生成信号。请核对原件，不自动补标。'
  if (s.mars && strong(s.mars)) return '检测到较强操纵信号，可能涉及局部修改；不代表整段由 AI 生成。'
  if (generators.length || s.mars) return '仅检查抽样区域。弱信号不等于实拍，强信号也不能证明作者或来源。'
  return '相似画面只用于找回可能相关的参考素材，不认定复制、首发或授权。'
}
export function scoreText(e: Evidence) {
  const x = e.score.toFixed(3)
  if (e.id === 'sscd') return '余弦 ' + x
  if (e.score > 0 && e.score < 0.001) return '模型分 < 0.001'
  if (e.score < 1 && e.score > 0.999) return '模型分 > 0.999'
  return '模型分 ' + x
}
export function reviewText(r: Audit) {
  if (!r.review) return ''
  return [
    ...Object.values(r.review).map((e) => names[e.id] + ' · ' + scoreText(e) + ' · ' + evidenceLabel(e)),
    evidenceSummary(r),
    '模型分不是生成概率或准确率。',
  ].join('\n')
}
type Thumb = { pic: string; time?: number; name: string; id: string }
function select(asset: Asset, count: number): Thumb[] {
  const raw = asset.video ? asset.video.frames : [{ pic: asset.pic, time: undefined }]
  const items = raw.filter((f) => /^data:image\/(png|webp|jpeg);base64,/.test(f.pic))
  const sample =
    items.length <= count
      ? items
      : Array.from(
          { length: count },
          (_, i) =>
            items[
              count === 1 ? Math.floor(items.length / 2) : Math.round((i * (items.length - 1)) / (count - 1))
            ],
        )
  return sample.map((f) => ({ pic: f.pic, time: f.time, name: asset.name, id: asset.id }))
}
export function thumbnailBatch(r: Audit, library: Asset[]) {
  const query = select(r, 8)
  const sets = library.slice(0, 40).map((a) => select(a, 5))
  const refs: Thumb[] = []
  for (let i = 0; i < 5; i++) for (const set of sets) if (set[i] && refs.length < 40) refs.push(set[i])
  if (!query.length || !refs.length) throw Error('请添加能解码的参考素材，并确认当前作品有可用画面。')
  return {
    query,
    refs,
    total: library.length,
    body: JSON.stringify({ query: query.map((x) => x.pic), refs: refs.map((x) => x.pic) }),
  }
}
export function parseScore(
  id: Model,
  value: Evidence & { queryIndex?: number; refIndex?: number },
  batch?: ReturnType<typeof thumbnailBatch>,
): Evidence {
  if (
    !value ||
    value.id !== id ||
    !Number.isFinite(value.score) ||
    value.score > 1 ||
    value.score < (id === 'sscd' ? -1 : 0) ||
    !Number.isInteger(value.frames) ||
    value.frames < 1 ||
    value.frames > 64
  )
    throw Error('模型未返回有效结果。')
  const result: Evidence = { id, score: value.score, frames: value.frames }
  if (id === 'sscd') {
    const query = batch?.query[value.queryIndex ?? -1]
    const ref = batch?.refs[value.refIndex ?? -1]
    if (!query || !ref || !batch) throw Error('相似画面索引无效。')
    result.nearest = {
      name: ref.name.slice(0, 100),
      queryTime: query.time,
      refTime: ref.time,
      assets: new Set(batch.refs.map((x) => x.id)).size,
      total: batch.total,
    }
  } else {
    for (const k of ['startTime', 'endTime', 'peakTime'] as const) {
      const t = value[k]
      if (t !== undefined && Number.isFinite(t) && t >= 0) result[k] = t
    }
  }
  return result
}
const headers = { 'X-InkTrace-Client': 'review-v1' }
export async function modelStatus(signal: AbortSignal): Promise<Partial<Record<Model, boolean>>> {
  const r = await fetch('/api/models', { headers, signal, redirect: 'error', cache: 'no-store' })
  const body = await r.json()
  if (!r.ok || !body.available) throw Error()
  return body.available
}
export async function requestModel(
  id: Model,
  file: File,
  report: Audit,
  library: Asset[],
  signal: AbortSignal,
) {
  const batch = id === 'sscd' ? thumbnailBatch(report, library) : undefined
  const r = await fetch('/api/models/' + id, {
    method: 'POST',
    body: batch?.body ?? file,
    headers: { ...headers, 'Content-Type': batch ? 'application/json' : 'application/octet-stream' },
    signal,
    cache: 'no-store',
    redirect: 'error',
  })
  const data = await r.json()
  if (!r.ok) throw Error(data.error || '本机服务不可用')
  return parseScore(id, data, batch)
}
