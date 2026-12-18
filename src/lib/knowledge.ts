// Only this local dataset is searched. External sources open on explicit request.
export const checkedAt = '2026-12-18'
export const knowledgeTopics = ['显式标识', '隐式标识', '内容凭证', '相似作品', '版权授权'] as const
export const references = {
  gb: 'https://www.tc260.org.cn/zgwabwtzggfile/1742009439794081593/1742009439794081593.pdf#page=17',
  cac: 'https://www.cac.gov.cn/2025-03/14/c_1743654684782215.htm',
  douyin: 'https://trust.douyin.com/article/69831756697378034',
  douyinRules: 'https://trust.douyin.com/article/7151778480801102',
  copyright: 'https://www.ncac.gov.cn/xxfb/flfg/flfg_532/202103/t20210309_50530.html',
  c2pa: 'https://spec.c2pa.org/specifications/specifications/2.4/specs/C2PA_Specification.html',
}
export type KnowledgeItem = {
  topic: 0 | 1 | 2 | 3 | 4
  title: string
  answer: string
  action: string
  keywords: string
  sources: [keyof typeof references, string][]
}
export const knowledgeEntries: KnowledgeItem[] = [
  {
    topic: 0,
    title: '显式标识和隐式标识，有一个就够了吗？',
    answer:
      '显式标识是人能感知的提示，例如画面上的「AI 生成」。隐式标识写在文件数据里，通常看不见。角标和元数据要分开查，检出其中一项不代表另一项存在。',
    action:
      '先看原图或视频开头，再核对原文件的生成信息。服务提供者与发布者的职责不同；发布生成合成内容时，还要主动声明并使用平台的标识功能。',
    keywords: '明水印 暗水印 双标识 双标 角标 AIGC 合规 下载 视频起始画面',
    sources: [['cac', '《标识办法》第 3–5、10 条']],
  },
  {
    topic: 0,
    title: '抖音发布时，已经加了角标还要声明吗？',
    answer:
      '要。抖音要求发布 AI 生成合成内容时使用平台的主动声明功能。抖音号、平台 Logo 或普通水印只表明来源，不等于 AIGC 声明；「疑似」提示也不等于作者已主动声明。',
    action:
      '在发布页找「添加自主声明」或「高级设置 → 发文助手自主声明」，选择「内容由 AI 生成」。入口以当前客户端为准。发布后再查看作品页的提示。',
    keywords: '作品含AI生成内容 作者声明 抖音水印 账号 抖音号 平台水印 普通水印 打标 标注 AI特效',
    sources: [
      ['douyinRules', '抖音内容标识使用规范'],
      ['douyin', '抖音 AI 标识公告'],
      ['cac', '《标识办法》第 6、10 条'],
    ],
  },
  {
    topic: 0,
    title: '明明看见了声明，为什么仍显示未检出？',
    answer:
      '本工具用 OCR 读取画面文字。小字、低对比度、遮挡或只出现几帧的提示都可能漏掉。播放页叠加的文字也未必写进下载文件。未检出不代表作品是实拍。',
    action:
      '暂停并放大开头、结尾和提示出现的片段，核对原始发布页面。独立图标、语音说明和未抽到的画面请手动检查。',
    keywords: '帧 抽帧 片头 片尾 视频漏检 误判 误报 作者声明',
    sources: [['cac', '《标识办法》第 4、6 条']],
  },
  {
    topic: 1,
    title: '隐式标识里应该核对哪些字段？',
    answer:
      '查看原文件中的 AIGC 记录，重点核对标识值 Label、生成服务提供者 ContentProducer 和内容编号 ProduceID。传播平台可能另外写入传播者和传播编号。普通 EXIF、编码器名或提示词本身不等于完整标识。',
    action:
      '对照生成平台的导出记录。未知字段先向来源方核实，别用账号名或任意编号代填。保留原件，不要恶意删除、篡改或伪造标识。',
    keywords: '元数据 写入 补标 PNG XMP mdta MP4 生成方 生成编号 传播 编码',
    sources: [
      ['cac', '《标识办法》第 5、6、10 条'],
      ['douyin', '抖音 AI 标识公告'],
    ],
  },
  {
    topic: 1,
    title: 'Label 为 1、2、3 分别表示什么？',
    answer:
      '按 GB 45438—2025 附录 E，1 表示声明为生成合成，2 表示可能，3 表示疑似。读出字段不等于验证来源，也不是模型推算出的概率。',
    action:
      '先看标识值，再找生成方和内容编号。若为 2 或 3，不将其当作确定结论；若传播字段缺失，另向平台核实传播记录。',
    keywords: 'AIGC 元数据 Label 标识值 隐式 可能 疑似 国标',
    sources: [['gb', 'GB 45438—2025 附录 E']],
  },
  {
    topic: 1,
    title: 'HEVC 视频打不开，怎么检查原文件？',
    answer:
      'MP4、MOV 是容器；HEVC（H.265）是视频编码。浏览器解码受限时，画面未识别不等于原文件没有隐式标识。转码可能改变元数据或影响原有凭证。',
    action:
      '保留原文件，先查看它的元数据和生成平台导出记录，核对 AIGC 字段。必要时另存 H.264 / MP4 副本用于画面复核。副本的字段结果只对应副本。',
    keywords: 'H265 H.265 H264 H.264 无法播放 黑屏 解码失败 未识别 识别受限 转码 视频 元数据 原件',
    sources: [['cac', '《标识办法》第 5 条']],
  },
  {
    topic: 2,
    title: '检测到 C2PA，能证明是 AI 生成或拥有版权吗？',
    answer:
      '不能。C2PA 可以记录来源和编辑过程，拍摄内容也可能带有凭证。印迹只查容器特征和可读的来源线索，没有验证签名、证书链或版权。',
    action:
      '保留有凭证的原文件，通过支持内容凭证验证的工具核对签名和来源声明。再分别检查 AIGC 元数据与素材授权。',
    keywords: '数字签名 溯源 证书 来源 版权 真实 生成工具 AI检测',
    sources: [
      ['c2pa', 'C2PA 官方技术规范'],
      ['cac', '《标识办法》第 5 条'],
    ],
  },
  {
    topic: 2,
    title: '截图、转发后凭证消失，该以哪份文件为准？',
    answer:
      '截图和二次导出可能只留下画面，没有原文件的来源记录。凭证未检出既不能排除 AI 生成，也不能证明有人刻意移除了信息。',
    action:
      '分别检查生成平台导出的原件和最终发布版。对照两份报告中的文件名、SHA-256 指纹和来源字段，留存各自的报告。',
    keywords: '哈希 文件指纹 C2PA 压缩 剪辑 转码 丢失',
    sources: [['c2pa', 'C2PA 官方技术规范']],
  },
  {
    topic: 3,
    title: '有相似作品命中，下一步怎么核查？',
    answer:
      '印迹只和本地素材库比对。文件指纹相同指向同一份字节内容；近似分数衡量画面相似程度，不是侵权概率。视频命中某一帧，不代表整段相同。',
    action:
      '打开候选作品，按画面和时间点对照原素材，记录来源、引用片段与许可用途。即使标注作者，也要核实是否获准使用或符合法定例外。',
    keywords: '重复 查重 相似度 近似 匹配 素材库 分数 抄袭 侵权 引用',
    sources: [['copyright', '《著作权法》第 24、26、29 条']],
  },
  {
    topic: 3,
    title: '素材库没有匹配，就可以商用吗？',
    answer:
      '未匹配仅说明当前参考库没有达到匹配条件的候选，不代表全网都没有相似作品。裁切、改色或视频抽帧也可能漏掉对应画面。',
    action:
      '先把用过的原图、参考视频和授权素材加入素材库再比对。商用前另查授权合同、订单和生成工具套餐条款。',
    keywords: '空库 未比对 未匹配 无结果 全网 以图搜图 本地 查重',
    sources: [['copyright', '《著作权法》第 26、29 条']],
  },
  {
    topic: 4,
    title: '视频用了音乐、音效或人声，需要核对什么？',
    answer:
      '音乐作品、表演和具体录音可能涉及不同权利人。平台曲库能选用某首配乐，不代表同一授权也覆盖广告投放、二次剪辑或跨平台发布。画面检测不检查音轨版权。',
    action:
      '记录曲名、录音版本、使用时间段、许可平台与期限，核对词曲、表演和录音制品的相关授权。对配音、音效也保存合同或素材许可。范围不明时先标为「授权存疑」。',
    keywords: '背景音乐 BGM 歌曲 录音 人声 配音 音频 音轨 抖音 商用 表演者',
    sources: [['copyright', '《著作权法》第 26、29、42–44 条']],
  },
  {
    topic: 4,
    title: '注明出处，或只引用几秒，就不需要许可吗？',
    answer:
      '署名和获得许可是两件事。法定例外有具体适用条件，不存在仅凭「几秒」就能判断的通用标准。授权也只覆盖约定的权利和范围。',
    action:
      '逐项核查图片、视频片段、字体和贴图的来源、商用及改编许可、地域与期限。另查角色、商标和肖像的授权；将凭证编号填入备注，并单独保存原件。',
    keywords: '参考图 二创 引用 转载 署名 版权 合理使用 免费 可商用 字库 肖像 IP 订单 字体',
    sources: [['copyright', '《著作权法》第 24、26、29 条']],
  },
]

export function filterKnowledge(query: string, topic?: number) {
  const terms = query.normalize('NFKC').toLowerCase().trim().split(/\s+/).filter(Boolean)
  return knowledgeEntries.filter((item) => {
    if (topic !== undefined && item.topic !== topic) return false
    const index = [
      knowledgeTopics[item.topic],
      item.title,
      item.answer,
      item.action,
      item.keywords,
      ...item.sources.map(([, title]) => title),
    ]
      .join(' ')
      .normalize('NFKC')
      .toLowerCase()
      .replace(/\s+/g, '')
    return terms.every((term) => index.includes(term))
  })
}
