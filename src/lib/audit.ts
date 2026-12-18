import type { VideoOrigin } from './videoMetadata'
import { analyzeBuffer } from './detect/formats'
import { detectWatermark } from './detect/watermark'
import { visibleLabelState } from './detect/visible-label'
import type { WatermarkResult } from './detect/types'
import { readLabel, type LabelInfo } from './labels'
import { compare, fromGrid, sha256, fingerprint, thumb, type Fingerprint } from './similarity'

import {
  clock,
  frameSummary,
  isVideo,
  readVideo,
  VideoDecodeError,
  VideoTimeoutError,
  videoLimit,
  type VideoMode,
  videoAccept,
  type VideoInfo,
  type Progress,
} from './video'

export const imageAccept = 'image/png,image/jpeg,image/webp'
export const accepted = imageAccept + ',' + videoAccept
export const videoRightsItems = [
  '视频片段与素材',
  '配乐、音效与人声',
  '字体、角色、商标与肖像',
  '生成平台使用条款',
]
export const rightsItems = ['参考图片与素材', '字体使用权', '角色、商标与肖像', '生成平台使用条款']
export const rightsOptions = ['待核对', '已确认', '不涉及', '授权存疑']
export type Rights = { answers: number[]; note: string }
export interface Asset {
  id: string
  name: string
  pic: string
  fp: Fingerprint
  time: number
  video?: VideoInfo
  referenceUrl?: string
}
export interface Audit extends Asset {
  origin?: VideoOrigin
  review?: import('./review').Scores
  bytes: number
  format: string
  w: number
  h: number
  wm: WatermarkResult
  label: LabelInfo | null
  c2pa: boolean
  dst: string | null
  hints: string[]
  copyright: string
  libraryCount: number
  matches: {
    id: string
    score: number
    name: string
    referenceUrl?: string
    time?: number
    referenceTime?: number
  }[]
  rights: Rights
}
export type Finding = {
  title: string
  summary: string
  detail: string
  state: string
  tone: 'ok' | 'warn' | 'info' | 'neutral'
}
export const checks = [
  ['显式标识', '识别图片或视频帧中的 AI 声明'],
  ['隐式标识', '读取文件中的 AIGC 元数据'],
  ['内容凭证', '检查 C2PA 凭证与来源信息'],
  ['相似作品', '比对本地图片与视频画面'],
  ['版权授权', '核对素材、字体、音乐等使用授权'],
]
export const errorText = (e: unknown) => (e instanceof Error ? e.message : '处理失败，请重试')
export const sizeText = (n: number) =>
  n < 1048576 ? Math.max(1, Math.round(n / 1024)) + ' KB' : (n / 1048576).toFixed(2) + ' MB'
export const metadata = (r: Audit) =>
  [r.format, r.w + ' × ' + r.h + ' px', r.video ? clock(r.video.duration) : null, sizeText(r.bytes)]
    .filter(Boolean)
    .join('  ·  ')
export const dateText = (n: number) =>
  new Date(n).toLocaleString('sv-SE', { hour12: false }).slice(0, 16).replace('T', ' ')
export const fileBase = (name: string) => name.replace(/\.[^.]+$/, '').slice(0, 80)

export async function inspect(file: File) {
  if (file.size > 20 * 1024 * 1024) throw new Error('图片超过 20 MB，请选择较小的图片。')
  if (file.size < 12) throw new Error('文件为空或已损坏，请重新选择。')
  const bytes = await file.arrayBuffer()
  const header = new Uint8Array(bytes, 0, 12)
  const tag = String.fromCharCode(...header)
  if (
    !(
      tag.startsWith('\x89PNG\r\n\x1a\n') ||
      tag.startsWith('\xff\xd8\xff') ||
      (tag.startsWith('RIFF') && tag.endsWith('WEBP'))
    )
  )
    throw new Error('请选择 JPG、PNG、WebP 图片或 MP4、MOV、WebM 视频。')
  const info = analyzeBuffer(bytes, file.name, file.type, file.lastModified)
  if (info.chunks.includes('acTL') || info.chunks.includes('ANIM'))
    throw new Error('当前仅支持静态图片，请先选择单帧图片。')
  const img = new Image()
  const url = URL.createObjectURL(file)
  img.src = url
  try {
    await img.decode()
  } catch {
    throw new Error('图片读取失败，请检查文件是否损坏。')
  } finally {
    URL.revokeObjectURL(url)
  }
  const w = img.naturalWidth,
    h = img.naturalHeight
  if (!w || !h || w * h > 36000000 || Math.max(w, h) > 16384)
    throw new Error('请使用不超过 3600 万像素、长边不超过 16384 像素的图片。')
  return { info, w, h, label: readLabel(bytes) }
}
async function imageAsset(file: File): Promise<Asset> {
  const [fp, pic] = await Promise.all([fingerprint(file), thumb(file)])
  return { fp, pic, id: fp.sha256, name: file.name, time: Date.now() }
}

export async function makeAsset(file: File): Promise<Asset> {
  if (isVideo(file)) {
    const { fp, pic, video } = await readVideo(file, new AbortController().signal)
    return { fp, pic, video, name: file.name, time: Date.now(), id: fp.sha256 }
  }
  await inspect(file)
  return imageAsset(file)
}

type Comparable = Pick<Asset, 'fp' | 'video'>
function candidates(item: Comparable): { fp: Fingerprint; time?: number }[] {
  return item.video?.frames.length ? item.video.frames : [{ fp: item.fp }]
}
export function matchLibrary(query: Comparable, assets: Asset[]) {
  const matches: Audit['matches'] = []
  for (const a of assets) {
    let best: Audit['matches'][number] | undefined
    for (const x of candidates(query)) {
      for (const y of candidates(a)) {
        const { kind, score } = compare(x.fp, y.fp)
        if (kind !== 'other' && score > (best?.score ?? 0))
          best = {
            id: a.id,
            name: a.name,
            score,
            time: x.time,
            referenceTime: y.time,
          }
      }
    }
    if (best) matches.push(best)
  }
  return { libraryCount: assets.length, matches: matches.sort((a, b) => b.score - a.score) }
}

export async function audit(
  file: File,
  assets: Asset[],
  signal = new AbortController().signal,
  progress: Progress = () => {},
  mode: VideoMode = 'standard',
): Promise<Audit> {
  const common = {
    id: crypto.randomUUID(),
    name: file.name,
    time: Date.now(),
    bytes: file.size,
    rights: { answers: rightsItems.map(() => 0), note: '' },
  }
  if (isVideo(file)) {
    if (file.size > videoLimit * 1024 * 1024) throw new Error('视频超过 200 MB，请选择较小的视频。')
    signal.throwIfAborted()
    progress('正在读取原文件标识…')
    const { videoMetadata, containerSummary } = await import('./videoMetadata')
    const asset = await readVideo(file, signal, progress, mode).catch(async (error) => {
      signal.throwIfAborted()
      const timedOut = error instanceof VideoTimeoutError
      if (!(error instanceof VideoDecodeError) && !timedOut) throw error
      const header = await containerSummary(file)
      if (!header) throw error
      const { duration, ...details } = header
      // Zero variance disables perceptual matches. Only SHA-256 is usable.
      const fp = fromGrid(await sha256(file), new Uint8ClampedArray(9 * 9 * 4))
      return {
        ...details,
        fp,
        pic: '/mark.svg',
        video: { duration, frames: [], mode, timedOut } as VideoInfo,
      }
    })
    signal.throwIfAborted()
    progress('正在核对原片的元数据与素材…')
    const { label, c2pa, dst, hints, copyright, origin } = await videoMetadata(file)
    signal.throwIfAborted()
    return {
      ...common,
      ...asset,
      origin,
      label,
      c2pa,
      dst,
      hints,
      copyright,
      wm: frameSummary(asset.video.frames).wm,
      ...matchLibrary(asset, assets),
    }
  }
  const { info, w, h, label } = await inspect(file)
  const asset = await imageAsset(file)
  signal.throwIfAborted()
  const wm = await detectWatermark(file)
  const copyright = info.meta.find((m) => m.field === 'Copyright')?.value
  return {
    ...asset,
    ...common,
    format: info.fmt,
    w,
    h,
    wm,
    label,
    c2pa: info.c2pa,
    dst: info.dst,
    hints: info.aiHints,
    copyright: typeof copyright === 'string' ? copyright : '',
    ...matchLibrary(asset, assets),
  }
}

export const rightsLines = (r: Rights, video = false) =>
  (video ? videoRightsItems : rightsItems).map((it, i) => it + '：' + rightsOptions[r.answers[i]])

function videoVisible(info: VideoInfo): Finding {
  const { hits, limited, wm } = frameSummary(info.frames)
  const count = info.frames.length,
    title = checks[0][0]
  const suffix = limited ? '，' + limited + ' 帧受限' : ''
  if (!count)
    return {
      title,
      state: '识别受限',
      tone: 'warn',
      summary: info.timedOut ? '抽帧超时，仅检查原文件字段' : '未解码，画面未检查',
      detail: info.timedOut
        ? '抽帧超过 3 分钟，未给出画面判断。仍检查原文件标识，请用标准模式或其他设备重试。'
        : '本机解码失败。仅读取了容器、标识与文件指纹，需在支持此编码的设备复核画面。',
    }
  if (hits.length) {
    const first = clock(hits[0].time, true)
    return {
      title,
      state: '已检出',
      tone: 'ok',
      summary: hits.length + ' / ' + count + ' 帧命中 · ' + first,
      detail:
        '抽查 ' +
        count +
        ' 帧，命中 ' +
        hits.length +
        ' 帧' +
        suffix +
        '。首次命中 ' +
        first +
        '：「' +
        wm.text +
        '」。',
    }
  }
  if (limited)
    return {
      title,
      state: '识别受限',
      tone: 'warn',
      summary: limited + ' 帧未完成识别',
      detail: '抽查 ' + count + ' 帧，其中 ' + limited + ' 帧识别失败。请人工查看视频中的声明。',
    }
  return {
    title,
    state: '未检出',
    tone: 'warn',
    summary: '抽查 ' + count + ' 帧，未识别到 AI 声明',
    detail: '抽查的 ' + count + ' 帧未检出明确的 AI 声明。未覆盖其余画面及音轨，请人工复核。',
  }
}

// GB 45438—2025 附录 E：读取到记录和记录声明的确定程度是两个不同的维度。
export function labelMeaning(value: string) {
  return value === '1'
    ? '声明为 AI 生成合成'
    : value === '2'
      ? '可能为 AI 生成合成'
      : value === '3'
        ? '疑似 AI 生成合成'
        : '标识值异常'
}

export function findings(r: Audit): Finding[] {
  const wm = visibleLabelState(r.wm),
    l = r.label,
    top = r.matches[0]
  const pending = r.rights.answers.filter((v) => v === 0).length
  const doubts = r.rights.answers.filter((v) => v === 3).length
  const row = (
    i: number,
    state: string,
    tone: Finding['tone'],
    summary: string,
    detail?: string,
  ): Finding => ({ title: checks[i][0], state, tone, summary, detail: detail || summary })
  return [
    r.video
      ? videoVisible(r.video)
      : wm === 'detected'
        ? row(
            0,
            '已检出',
            'ok',
            '识别到「' + r.wm.text + '」',
            'OCR 识别到「' +
              r.wm.text +
              '」，文字识别分数 ' +
              r.wm.confidence +
              ' / 100。请复核声明的位置与清晰度。',
          )
        : wm === 'notDetected'
          ? row(
              0,
              '未检出',
              'warn',
              '未识别到明确的 AI 声明',
              '未识别到明确的 AI 生成或合成声明。纯图标、模糊文字或小字可能漏检，请查看原图确认。',
            )
          : row(
              0,
              '识别受限',
              'warn',
              '本地 OCR 未完成，请人工查看',
              'OCR 模型加载或识别失败。请检查本地资源是否完整，重新选择图片再试。',
            ),
    l
      ? row(
          1,
          l.complete && l.label === '1' ? '已检出' : '待复核',
          l.complete && l.label === '1' ? 'ok' : 'warn',
          l.complete ? labelMeaning(l.label) + ' · ' + l.producer : '检测到不完整或异常的字段',
          [
            l.carrier,
            '标识值：' + (l.label || '未知') + '（' + labelMeaning(l.label) + '）',
            '生成方：' + (l.producer || '未知'),
            '内容编号：' + (l.id || '未知'),
          ].join('；') + (l.complete ? '。' : '。记录异常，请向来源平台确认。'),
        )
      : row(
          1,
          '未检出',
          'warn',
          '未读取到 AIGC 标识字段',
          '在支持的元数据位置未读取到 AIGC 标识。转码、截图或压缩可能导致信息丢失，请优先检查原文件。',
        ),
    r.format === 'WebM'
      ? row(
          2,
          '未检查',
          'neutral',
          'WebM 暂未检查 C2PA 凭证',
          '此容器暂未检查内容凭证，不能据此推断来源。' +
            (r.hints.length ? '工具线索：' + r.hints.join('、') + '。' : ''),
        )
      : row(
          2,
          r.c2pa ? '发现线索' : '未检出',
          r.c2pa ? 'info' : 'neutral',
          r.c2pa ? '发现 C2PA 特征，未验证签名' : '未发现 C2PA 凭证特征',
          (r.c2pa ? '发现 C2PA 特征，未验证签名。' : '未发现 C2PA 凭证特征。') +
            (r.dst ? '来源声明：' + r.dst + '。' : '') +
            (r.hints.length ? '工具线索：' + r.hints.join('、') + '。' : '') +
            (r.copyright ? '版权字段：' + r.copyright : ''),
        ),
    r.video && !r.video.frames.length && r.libraryCount && !top
      ? row(
          3,
          '受限',
          'warn',
          '仅比对文件哈希，未找到相同文件',
          '视频未解码，未比对画面，仅比对原文件 SHA-256。',
        )
      : !r.libraryCount
        ? row(3, '未比对', 'neutral', '添加本地素材后可比对', '素材库为空，本次未进行相似图比对。')
        : top
          ? row(
              3,
              '需复核',
              'warn',
              '发现 ' + r.matches.length + ' 个相同或近似素材',
              '本地比对 ' +
                r.libraryCount +
                ' 份，候选 ' +
                r.matches.length +
                ' 份。' +
                (top.score === 100 ? '文件一致：' : '最高 ' + top.score + ' 分：') +
                top.name +
                (top.time !== undefined && top.score < 100 ? ' · ' + clock(top.time, true) : ''),
            )
          : row(
              3,
              '未匹配',
              'info',
              '已比对 ' + r.libraryCount + ' 份本地素材',
              '在 ' + r.libraryCount + ' 份本地素材中未找到相同文件或近似画面。',
            ),
    row(
      4,
      doubts ? '有疑问' : pending ? '待核对' : '已核对',
      doubts ? 'warn' : pending ? 'info' : 'ok',
      doubts ? doubts + ' 项授权存在疑问' : pending ? pending + ' 项使用授权需手动核对' : '已完成人工核对',
      '人工核对 4 项，' + pending + ' 项待核对，' + doubts + ' 项存疑。',
    ),
  ]
}
export function download(blob: Blob, name: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 60000)
}
