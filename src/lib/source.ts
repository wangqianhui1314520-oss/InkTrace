import { reviewText } from './review'
import { findings, type Asset, type Audit } from './audit'
import { clock, frameSummary } from './video'
import { sourceLink } from './sourceLink'
import { filterKnowledge } from './knowledge'

export type Evidence = { title: string; note: string; url?: string }
const supported = ['抖音', '快手', '哔哩哔哩', '小红书', '微信视频号', 'TikTok']
const isCode = (s: string) => /^[a-z\d_-]{10,}$/i.test(s) && /\d/.test(s)
const compact = (s: string) => (s.length > 64 ? s.slice(0, 61) + '…' : s)
const safeLink = (v?: string) => (v ? (sourceLink(v) ?? undefined) : undefined)
function platforms(r: Audit) {
  return [...new Set(r.video?.frames.flatMap((f) => f.wm?.platforms ?? []) ?? [])].filter((s) =>
    supported.includes(s),
  )
}
// Resolve manually registered links at display time so historical reports
// cannot retain an old link after its edit or removal from the library.
export function referenceView(r: Audit | null, assets: Asset[]): Audit | null {
  if (!r?.matches.length) return r
  const links = new Map(assets.map((a) => [a.id, a.referenceUrl]))
  return { ...r, matches: r.matches.map((m) => ({ ...m, referenceUrl: links.get(m.id) })) }
}

export function trace(r: Audit) {
  const list: Evidence[] = []
  const label = r.label
  const marks = platforms(r)
  const links = [...new Set((r.origin?.links ?? []).map(safeLink))].filter((s): s is string => !!s)
  const m = r.matches[0]
  for (const url of links) {
    list.push({ title: '文件内作品链接', note: '来自文件字段，未经平台核验。', url })
  }
  if (m) {
    list.push({
      title: m.score === 100 ? '本地文件一致' : '本地相似画面',
      note:
        m.score === 100
          ? '与「' +
            compact(m.name) +
            '」的 SHA-256 一致。' +
            (safeLink(m.referenceUrl) ? '登记链接由用户提供。' : '')
          : '与「' + compact(m.name) + '」有近似画面，' + m.score + ' 分。不能据此认定为同一作品。',
      url: safeLink(m.referenceUrl),
    })
  }
  if (label) {
    const status = !label.complete
      ? '生成字段不完整或异常'
      : label.label === '1'
        ? '文件声明为 AI 生成合成'
        : label.label === '2'
          ? '文件标为可能生成合成'
          : '文件标为疑似生成合成'
    const producer = label.producer
      ? (isCode(label.producer) ? '生成方代码：' : '生成方字段：') + compact(label.producer) + '。'
      : ''
    list.push({
      title: '生成方声明',
      note:
        status +
        '。' +
        producer +
        (label.producer && isCode(label.producer) ? '代码尚未映射到机构。' : '字段不等于身份认证。'),
    })
  }
  if (r.origin?.propagator)
    list.push({ title: '传播方声明', note: compact(r.origin.propagator) + '。来自传播字段，未核验首发。' })
  for (const name of marks) {
    const frames = r.video!.frames.filter((f) => f.wm?.platforms?.includes(name))
    list.push({
      title: '画面线索 · ' + name,
      note:
        '在 ' +
        clock(frames[0].time, true) +
        (frames.length > 1 ? ' 等 ' + frames.length + ' 个采样点' : '') +
        ' 识别到平台水印或片尾提示。它不等于 AI 声明。',
    })
  }
  if (r.origin?.containers?.includes('微信封装')) {
    list.push({
      title: '微信封装线索',
      note: '文件含 wxMeta 版本字段，可能经过微信处理，不代表在微信制作或首发。',
    })
  }
  if (r.c2pa) list.push({ title: '内容凭证线索', note: '发现 C2PA 特征，但未验证签名或权属。' })
  const tools = r.hints.filter((v) => !v.startsWith('C2PA')).slice(0, 3)
  if (tools.length)
    list.push({ title: '工具提示', note: '发现 ' + tools.map(compact).join('、') + ' 相关特征，仅供核实。' })
  if (r.video && !r.video.frames.length)
    list.push({ title: '画面未检查', note: '本机未完成解码，无法从画面核对平台水印。' })
  let summary = '暂未找到可核对的来源。'
  if (links.length) summary = '文件中含有作品页链接，可打开核对。'
  else if (m?.score === 100 && safeLink(m.referenceUrl)) summary = '发现相同文件的本地登记链接。'
  else if (marks.length) summary = '画面有' + marks.join('、') + '的传播线索。'
  else if (r.origin?.propagator) summary = '文件中有传播方声明。'
  else if (label?.complete && label.producer)
    summary = '文件声明了生成方' + (isCode(label.producer) ? '代码' : '') + '。'
  else if (list.some((x) => x.title === '微信封装线索')) summary = '发现微信封装线索。'
  else if (m) summary = m.score === 100 ? '与一份本地素材完全一致。' : '发现相似画面，尚未定位原片。'
  const next =
    links.length || safeLink(m?.referenceUrl)
      ? '核对链接中的画面、发布账号和日期，再向发布者确认原件。'
      : marks.length
        ? '在对应平台对照水印账号与完整作品，核实发布时间和转发记录。'
        : label?.producer
          ? '向提供方索取原始导出记录，用生成方与内容编号交叉核对。'
          : '在素材库添加已知原片并登记作品链接，再比对文件指纹和相似画面。'
  return { summary, list, next, caveat: '首发账号和原作者尚未核实。' }
}

// Only enumerated facts reach the server. Never stringify an Audit, its name,
// full OCR text, account, URL, ID, producer, fingerprint or user notes.
export function summaryForModel(r: Audit | null) {
  if (!r) return { kind: '未选择' }
  const label = r.label,
    top = r.matches[0]
  const frames = r.video?.frames
  const state = findings(r)[0].state
  return {
    kind: r.video ? '视频' : '图片',
    label: !label
      ? '未检出'
      : !label.complete
        ? '字段异常'
        : label.label === '1'
          ? '声明生成'
          : label.label === '2'
            ? '可能'
            : '疑似',
    text: state === '已检出' || state === '未检出' ? state : '识别受限',
    producer: !label?.producer ? '无' : isCode(label.producer) ? '代码' : '名称',
    frames: frames?.length ?? 1,
    hits: frames ? frameSummary(frames).hits.length : Number(state === '已检出'),
    platforms: [...platforms(r), ...(r.origin?.containers?.includes('微信封装') ? ['微信封装'] : [])],
    links: trace(r).list.filter((e) => e.url).length,
    match: top
      ? top.score === 100
        ? '相同文件'
        : '相似画面'
      : !r.libraryCount
        ? '未比对'
        : frames?.length === 0
          ? '仅哈希未命中'
          : '未匹配',
    c2pa: r.format === 'WebM' ? '未检查' : r.c2pa ? '有线索' : '无已知线索',
  }
}

export function isOriginQuestion(q: string) {
  return /来源|出自|从哪|哪里|哪儿|哪个平台|发布者|原作|首发|作者|谁|出处|溯源|水印|链接|抖音|快手|哪来|原片|微信|来自|源头|首传|哪发|发布平台|哪个软件|哪个工具/.test(
    q.normalize('NFKC'),
  )
}

export function localAnswer(q: string, r: Audit | null) {
  const s = q.normalize('NFKC').trim().toLowerCase()
  if (isOriginQuestion(s)) {
    if (!r)
      return '请先在「作品自查」选择图片或视频。完成后，我会核对画面提示、文件标识、传播字段和本地素材。没有证据时不会猜测作者。'
    const t = trace(r)
    return [t.summary, ...t.list.slice(0, 5).map((x) => x.title + '：' + x.note), t.caveat + t.next].join(
      '\n',
    )
  }
  if (/100%|准确率|训练|权重/.test(s))
    return '识别的是文件中现有的声明和来源线索，不是生成概率。截屏、转码、伪造或很小的水印都会影响判断，增加抽帧也不能保证 100% 准确。'
  if (/版权|商用|授权|侵权|配乐/.test(s)) {
    const status = r ? findings(r)[4].detail : ''
    return (
      status +
      '作品来源不等于使用授权。请分别核对素材、音乐、字体、肖像和生成服务条款，保存适用范围与期限的证明。可在「核对授权」记录。'
    )
  }
  if (/c2pa|凭证/.test(s))
    return (r ? findings(r)[2].detail : '') + '这里仅检查凭证线索，未验证签名。请用原始导出文件核对。'
  if (/补标|补充标识|怎么标|如何标/.test(s))
    return '选择原片并完成自查，点「补充标识」另存副本。只填写有依据的生成方和内容编号。在发布平台还需按实际创作情况声明。'
  if (/ai|生成|实拍|检测|真假|标识|识别|合成|复核|模型分|篡改/.test(s) && r) {
    const rows = findings(r)
    return [
      rows[0].detail,
      rows[1].detail,
      '这些是文件证据，不是对实拍或 AI 来源的鉴定。',
      reviewText(r) || '如需检查生成痕迹，可在结果页选择「本机模型复核」。',
    ].join('\n')
  }
  if (/怎么用|怎么查|如何使用|什么功能/.test(s))
    return '点击「选择视频」或「选择图片」，也可以用海岸漫游示例。完成后打开本窗口查看来源线索。短暂字幕可开启深度抽帧。'
  const entry = filterKnowledge(s)[0]
  return entry
    ? entry.answer + '\n' + entry.action
    : '本机助手可以解释来源、标识、版权和补标。试问“视频从哪来？”或“能确认是 AI 吗？”。如需更多问法，可在设置中启用 DeepSeek。'
}
