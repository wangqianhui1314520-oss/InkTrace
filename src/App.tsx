import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Check,
  CircleHelp,
  BookOpen,
  Link2,
  Clock3,
  Download,
  FolderOpen,
  History,
  ImagePlus,
  Images,
  LoaderCircle,
  LockKeyhole,
  ScanLine,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react'
import { referenceView } from './lib/source'
import { Review } from './Review'
import { Assistant, Reference } from './Assistant'
import { Knowledge } from './Knowledge'
import { Dialog, Help, Authorize, Stamp } from './Dialogs'
import { Detail, Picker, Preview, ListPanel } from './Workbench'
import {
  type Asset,
  type Audit,
  type Rights,
  accepted,
  audit,
  metadata,
  makeAsset,
  errorText,
  dateText,
  fileBase,
  findings,
  download,
  matchLibrary,
  rightsLines,
} from './lib/audit'
import { videoLimit, clock, isVideo } from './lib/video'
import { assetRegistry, auditRegistry, stamp } from './lib/registry'
import { list, update } from './lib/storage'

const tabs = [
  ['作品自查', 'AIGC 作品自查', '检查图片和视频中的 AI 标识与潜在版权风险，生成自查报告。'],
  ['素材库', '本地素材库', '添加参考图片或视频进行画面比对，素材库只在本机保存缩略图、文件信息与指纹。'],
  ['自查记录', '自查记录', '本机保留最近 30 次自查结果及缩略图，可随时查看并导出报告。'],
]
const icons = [ScanLine, Images, History]
type Modal = 'review' | 'knowledge' | 'help' | 'stamp' | 'rights' | number | null

function Wave() {
  return (
    <svg className="wave" viewBox="0 0 860 240" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="ribbon">
          <stop stopColor="#839ffd" stopOpacity="0" />
          <stop offset=".53" stopColor="#80a6ff" stopOpacity=".34" />
          <stop offset="1" stopColor="#9eabff" stopOpacity="0" />
        </linearGradient>
      </defs>
      {Array.from({ length: 27 }, (_, i) => (
        <path
          key={i}
          d={
            'M0 ' +
            (80 + 4 * i) +
            ' C 290 ' +
            (242 - 3.4 * i) +
            ' 457 ' +
            (-118 + 7 * i) +
            ' 855 ' +
            (107 + i * 3.5)
          }
          stroke="url(#ribbon)"
          strokeWidth=".8"
        />
      ))}
    </svg>
  )
}

export function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() =>
    document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light',
  )
  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark'
    document.documentElement.dataset.theme = next
    try {
      localStorage.setItem('inktrace-theme', next)
    } catch {
      /* 本地存储不可用时仅本次会话生效 */
    }
    setTheme(next)
  }
  const [tab, setTab] = useState(0),
    [modal, setModal] = useState<Modal>(null)
  const [library, setLibrary] = useState<Asset[]>([]),
    [reports, setReports] = useState<Audit[]>([])
  const [file, setFile] = useState<File | null>(null),
    [url, setUrl] = useState(''),
    [report, setReport] = useState<Audit | null>(null)
  const [busy, setBusy] = useState(false),
    [exporting, setExporting] = useState(false),
    [importing, setImporting] = useState('')
  const [message, setMessage] = useState(''),
    [messageSeq, bumpMessage] = useState(0),
    [remove, confirm] = useState<Asset[] | null>(null)
  const [reference, editReference] = useState<Asset | null>(null)
  const [assistantOpen, setAssistantOpen] = useState(false)
  const request = useRef(0)
  // 连续两次相同文案也要重新计时，否则第二条提示会沿用上一条的剩余时间。
  const notify = useCallback((text: string) => {
    setMessage(text)
    bumpMessage((n) => n + 1)
  }, [])
  const [topic, setTopic] = useState<number>()
  const [deep, setDeep] = useState(false)
  const openKnowledge = (i?: number) => {
    setTopic(i)
    setModal('knowledge')
  }
  const [progress, setProgress] = useState('')
  const scan = useRef<AbortController | null>(null)
  const chooseLibrary = useRef<HTMLInputElement>(null)
  const modalOff = () => setModal(null)
  const go = (index: number) => {
    setAssistantOpen(false)
    setTab(index)
    modalOff()
    window.scrollTo(0, 0)
  }
  useEffect(() => {
    Promise.all([list('assets'), list('history')])
      .then(([assets, history]) => {
        setLibrary(assets)
        setReports(history)
      })
      .catch(() => notify('浏览器本地存储不可用，本次记录仅在当前页面保留。'))
  }, [])
  useEffect(() => {
    if (!message) return
    const id = setTimeout(() => setMessage(''), 4800)
    return () => clearTimeout(id)
  }, [message, messageSeq])
  useEffect(() => {
    if (!file) {
      setUrl('')
      return
    }
    const url = URL.createObjectURL(file)
    setUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [file])
  const storeReport = useCallback(
    (r: Audit) => {
      setReport(r)
      const items = [r, ...reports.filter((item) => item.id !== r.id)].sort((a, b) => b.time - a.time)
      setReports(items.slice(0, 30))
      update(
        'history',
        [r],
        items.slice(30).map((item) => item.id),
      ).catch(() => notify('本机存储不足，本次报告未保存，请先导出。'))
    },
    [reports],
  )
  const clear = () => {
    request.current++
    scan.current?.abort()
    setProgress('')
    setBusy(false)
    setReport(null)
    setFile(null)
    modalOff()
  }
  const check = useCallback(
    async (files: File[], rights?: Rights, useDeep = deep) => {
      if (files.length !== 1) {
        notify('每次请选择一张图片或一个视频。')
        return
      }
      const id = ++request.current
      scan.current?.abort()
      const ctrl = (scan.current = new AbortController())
      setProgress('')
      const target = files[0]
      setBusy(true)
      setReport(null)
      setFile(target)
      setModal(null)
      try {
        const r = await audit(
          target,
          library,
          ctrl.signal,
          (text) => {
            if (id === request.current) setProgress(text)
          },
          useDeep ? 'deep' : 'standard',
        )
        if (id !== request.current) return
        storeReport(rights ? { ...r, rights } : r)
        if (rights && target !== file) notify('副本已下载，复查完成')
      } catch (e) {
        if (id !== request.current) return
        setFile(null)
        notify(errorText(e))
      } finally {
        if (id === request.current) setBusy(false)
      }
    },
    [library, storeReport, deep, file],
  )
  useEffect(() => {
    function paste(e: ClipboardEvent) {
      if (tab !== 0 || modal !== null || busy || reference || remove || !e.clipboardData?.files.length) return
      e.preventDefault()
      void check(Array.from(e.clipboardData.files))
    }
    const prevent = (e: DragEvent) => e.preventDefault()
    window.addEventListener('paste', paste)
    window.addEventListener('drop', prevent)
    window.addEventListener('dragover', prevent)
    return () => {
      window.removeEventListener('paste', paste)
      window.removeEventListener('drop', prevent)
      window.removeEventListener('dragover', prevent)
    }
  }, [check, tab, modal, busy, remove, reference])
  async function sample(path: string, name: string) {
    setBusy(true)
    try {
      const video = path === 'journey',
        ext = video ? '.mp4' : '.png'
      const res = await fetch('/samples/' + path + ext)
      if (!res.ok) throw Error()
      await check([new File([await res.blob()], name + ext, { type: video ? 'video/mp4' : 'image/png' })])
    } catch {
      notify('示例文件未加载，请重试。')
      setBusy(false)
    }
  }
  function changeAssets(next: Asset[]) {
    setLibrary(next)
    if (report && file) {
      const updated = { ...report, ...matchLibrary(report, next) }
      if (report.review?.sscd) {
        updated.review = { ...report.review }
        delete updated.review.sscd
        if (!Object.keys(updated.review).length) delete updated.review
      }
      storeReport(updated)
    }
  }
  async function importFiles(files: File[]) {
    if (importing || !files.length) return
    if (files.length > 50) {
      notify('请分批添加，每次最多 50 个文件。')
      return
    }
    const seen = new Set(library.map((a) => a.id))
    const added: Asset[] = []
    let failed = 0,
      duplicates = 0
    for (const [i, f] of files.entries()) {
      setImporting('正在添加 ' + (i + 1) + ' / ' + files.length)
      try {
        const a = await makeAsset(f)
        if (seen.has(a.id)) {
          duplicates++
          continue
        }
        seen.add(a.id)
        added.push(a)
      } catch {
        failed++
      }
    }
    if (added.length) changeAssets([...added, ...library])
    try {
      if (added.length) await update('assets', added)
      notify(
        '已添加 ' +
          added.length +
          ' 个文件' +
          (duplicates ? '，跳过 ' + duplicates + ' 个重复文件' : '') +
          (failed ? '，' + failed + ' 个文件未能读取' : ''),
      )
    } catch {
      notify('本地存储不足，新增素材仅在本页保留。')
    }
    setImporting('')
  }
  function saveReference(url: string) {
    if (!reference) return
    const saved = { ...reference, referenceUrl: url || undefined }
    changeAssets(library.map((a) => (a.id === saved.id ? saved : a)))
    editReference(null)
    void update('assets', [saved])
      .then(() => notify(url ? '已登记参考链接' : '已移除参考链接'))
      .catch(() => notify('本地存储不可用，本次更改仅在本页生效。'))
  }
  async function deleteItems() {
    if (!remove) return
    const ids = remove.map((a) => a.id)
    confirm(null)
    if (tab === 1) changeAssets(library.filter((a) => !ids.includes(a.id)))
    else {
      if (report && ids.includes(report.id)) clear()
      setReports(reports.filter((a) => !ids.includes(a.id)))
    }
    try {
      await update(tab === 1 ? 'assets' : 'history', [], ids)
      notify('已删除 ' + ids.length + ' 条')
    } catch {
      notify('本地存储更新失败，请检查浏览器设置。')
    }
  }
  async function exportPdf() {
    if (!report || exporting) return
    setExporting(true)
    try {
      const { makePdf } = await import('./lib/pdf')
      const pdf = await makePdf({
        name: report.name,
        time: dateText(report.time),
        meta: metadata(report),
        sha256: report.fp.sha256,
        pic: report.pic,
        rows: findings(report),
        rights: rightsLines(report.rights, !!report.video),
        video: report.video,
        review: report,
        note: report.rights.note,
      })
      download(pdf, fileBase(report.name) + '-自查报告.pdf')
    } catch (e) {
      notify('报告导出失败：' + errorText(e))
    } finally {
      setExporting(false)
    }
  }
  function exportRegistry() {
    const items = tab === 1 ? library : reports
    if (!items.length) {
      notify('暂无可导出的登记内容')
      return
    }
    const text = tab === 1 ? assetRegistry(library) : auditRegistry(reports, library)
    download(
      new Blob([text], { type: 'text/csv;charset=utf-8' }),
      (tab === 1 ? '素材来源登记表-' : '作品自查登记表-') + stamp() + '.csv',
    )
    notify('已导出登记表 ' + items.length + ' 条')
  }
  const openRecord = (r: Audit) => {
    clear()
    setReport(r)
    go(0)
  }
  const add = () => chooseLibrary.current?.click()
  const lock = !!importing || busy
  const data = tab === 1 ? library : reports
  return (
    <>
      <header>
        <div className="container bar flex">
          <button className="brand flex" onClick={() => go(0)} aria-label="印迹首页">
            <img src="/mark.svg" alt="" />
            印迹<span>InkTrace</span>
          </button>
          <nav>
            {tabs.map(([title], i) => {
              const Icon = icons[i]
              return (
                <button
                  key={title}
                  aria-current={i === tab ? 'page' : undefined}
                  onClick={() => go(i)}
                  disabled={lock && i !== tab}
                >
                  <Icon size={18} />
                  {title}
                </button>
              )
            })}
          </nav>
          <div className="utils flex">
            <span className="flex privacy">
              <ShieldCheck size={17} />
              本地处理
            </span>
            <button className="flex" onClick={() => openKnowledge()}>
              <BookOpen size={18} />
              知识库
            </button>
            <button className="flex" onClick={() => setModal('help')}>
              <CircleHelp size={18} />
              使用指南
            </button>
            <button
              className="flex theme-toggle"
              onClick={toggleTheme}
              aria-label="切换浅色/深色主题"
              title="切换浅色/深色主题"
            >
              {theme === 'dark' ? '浅色' : '深色'}
            </button>
          </div>
        </div>
      </header>
      <div className="decoration">
        <Wave />
      </div>
      <main className="container">
        <div className="intro flex spread">
          <div>
            <h1>{tab === 0 && report && !file ? '历史自查报告' : tabs[tab][1]}</h1>
            <p>
              {tab === 0 && report && !file
                ? '记录只保留缩略图和当时的检测结果，如需补标请重新选择原文件。'
                : tabs[tab][2]}
            </p>
          </div>
          {tab === 0 ? (
            <span className="safe-note flex">
              <LockKeyhole size={15} />
              文件仅在本机检测，不上传云端
            </span>
          ) : (
            <div className="flex manage">
              {data.length > 0 && (
                <button className="secondary" disabled={lock} onClick={exportRegistry}>
                  <Download />
                  导出登记表
                </button>
              )}
              {data.length > 0 && (
                <button className="secondary" disabled={lock} onClick={() => confirm(data)}>
                  <Trash2 />
                  清空{tab === 1 ? '素材库' : '记录'}
                </button>
              )}
              {tab === 1 ? (
                <button className="primary" onClick={add} disabled={lock}>
                  {importing ? <LoaderCircle className="spin" /> : <ImagePlus />}
                  {importing || '添加素材'}
                </button>
              ) : (
                <button
                  className="primary"
                  onClick={() => {
                    clear()
                    go(0)
                  }}
                >
                  <ScanLine />
                  新建自查
                </button>
              )}
            </div>
          )}
        </div>
        {tab === 0 ? (
          <div className="workspace">
            {file || report ? (
              <Preview
                file={file}
                report={report}
                url={file ? url : ''}
                progress={progress}
                key={file ? url : report?.id}
                clear={clear}
                stamp={() => setModal('stamp')}
                pause={modal !== null || assistantOpen}
                deepen={() => {
                  if (file && report) {
                    setDeep(true)
                    void check([file], report.rights, true)
                  }
                }}
                rights={() => setModal('rights')}
              />
            ) : (
              <Picker deep={deep} onMode={setDeep} choose={check} sample={sample} busy={busy} />
            )}
            <ListPanel
              traceSource={() => setAssistantOpen(true)}
              review={() => setModal('review')}
              hasFile={!!file}
              report={report}
              busy={busy}
              open={(i) => setModal(i === 4 && report ? 'rights' : i)}
              exportPdf={exportPdf}
              exporting={exporting}
            />
          </div>
        ) : (
          <>
            <input
              ref={chooseLibrary}
              multiple
              hidden
              type="file"
              aria-label="添加参考素材"
              accept={accepted}
              onChange={(e) => {
                void importFiles(Array.from(e.target.files || []))
                e.target.value = ''
              }}
            />
            <section
              className="card storage"
              onDrop={(e) => {
                if (tab === 1) {
                  e.preventDefault()
                  void importFiles(Array.from(e.dataTransfer.files))
                }
              }}
              onDragOver={(e) => e.preventDefault()}
            >
              <div className="flex spread storage-heading">
                <h2>
                  {tab === 1 ? '比对素材' : '全部记录'} <span>{data.length}</span>
                </h2>
                <button className="text-button" disabled={lock} onClick={() => go(0)}>
                  <ArrowLeft size={16} />
                  返回自查
                </button>
              </div>
              {!data.length ? (
                <div className="empty">
                  {tab === 1 ? <FolderOpen /> : <Clock3 />}
                  <h2>{tab === 1 ? '素材库还是空的' : '还没有自查记录'}</h2>
                  <p>
                    {tab === 1
                      ? '拖入参考图片或视频，也可批量选择最多 50 个文件。'
                      : '完成作品自查后，可在这里查看报告。'}
                  </p>
                  <button className="secondary" disabled={lock} onClick={tab === 1 ? add : () => go(0)}>
                    {tab === 1 ? '选择参考素材' : '去自查'}
                    <ArrowRight />
                  </button>
                </div>
              ) : tab === 1 ? (
                <div className="asset-grid">
                  {library.map((a) => (
                    <div key={a.id}>
                      <div className="asset-thumb">
                        <img src={a.pic} alt={a.name} />
                        {a.video && <b className="duration">▶ {clock(a.video.duration)}</b>}
                      </div>
                      <div className="flex spread">
                        <span className="trim" title={a.name}>
                          {a.name}
                        </span>
                        <button
                          disabled={lock}
                          className="icon-btn"
                          aria-label={'删除 ' + a.name}
                          onClick={() => confirm([a])}
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                      <button className="source-entry" disabled={lock} onClick={() => editReference(a)}>
                        <Link2 size={15} />
                        {a.referenceUrl ? '编辑来源链接' : '登记来源链接'}
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                reports.map((r) => (
                  <div className="flex history" key={r.id}>
                    <button onClick={() => openRecord(r)} className="flex grow trim">
                      <img src={r.pic} alt="" />
                      <div className="grow trim">
                        <strong className="trim">{r.name}</strong>
                        <small>
                          {dateText(r.time)}　{metadata(r)}
                        </small>
                      </div>
                      <span className="flex">
                        查看报告
                        <ArrowRight size={16} />
                      </span>
                    </button>
                    <button className="icon-btn" aria-label={'删除 ' + r.name} onClick={() => confirm([r])}>
                      <Trash2 size={17} />
                    </button>
                  </div>
                ))
              )}
            </section>
          </>
        )}
        <footer className="flex spread">
          <span>自查结果仅供参考，不作为版权归属或合规证明。</span>
          <a href="https://www.cac.gov.cn/2025-03/14/c_1743654684782215.htm" target="_blank" rel="noreferrer">
            《人工智能生成合成内容标识办法》
            <ArrowUpRight size={14} />
          </a>
        </footer>
      </main>
      <Assistant
        report={tab === 0 ? referenceView(report, library) : null}
        busy={busy}
        open={assistantOpen}
        setOpen={setAssistantOpen}
      />
      {reference && <Reference asset={reference} close={() => editReference(null)} save={saveReference} />}
      {modal === 'knowledge' && <Knowledge topic={topic} close={modalOff} />}
      {modal === 'review' && report && (
        <Review
          key={report.id}
          file={file}
          report={report}
          library={library}
          save={storeReport}
          close={modalOff}
        />
      )}
      {modal === 'help' && <Help close={modalOff} />}
      {typeof modal === 'number' && (
        <Detail
          i={modal}
          knowledge={() => openKnowledge(modal)}
          record={report}
          file={file}
          library={library}
          close={modalOff}
          action={() => (modal === 3 ? go(1) : setModal(modal === 4 ? 'rights' : 'stamp'))}
        />
      )}
      {modal === 'rights' && report && (
        <Authorize
          value={report.rights}
          video={!!report.video}
          close={modalOff}
          save={(rights) => {
            storeReport({ ...report, rights })
            modalOff()
            notify('已保存核对结果')
          }}
        />
      )}
      {modal === 'stamp' && report && file && (
        <Stamp
          file={file}
          record={report}
          url={url}
          close={modalOff}
          onDone={(f) => {
            modalOff()
            const limit = isVideo(f) ? videoLimit : 20
            if (f.size > limit * 1024 * 1024) {
              notify('副本已下载，超过 ' + limit + ' MB，未自动复查。')
              return
            }
            notify('已另存 ' + (isVideo(f) ? 'MP4' : 'PNG') + '，正在复查副本')
            void check([f], report.rights)
          }}
        />
      )}
      {remove && (
        <Dialog title="确认删除" close={() => confirm(null)}>
          <p className="hint">
            将删除 {remove.length} 条{tab === 1 ? '素材及其指纹' : '自查记录'}
            ，原始文件不受影响。此操作不可撤销。
          </p>
          <div className="dialog-actions">
            <button className="secondary" onClick={() => confirm(null)}>
              取消
            </button>
            <button className="primary danger" onClick={deleteItems}>
              确认删除
            </button>
          </div>
        </Dialog>
      )}
      {message && (
        <div className="toast flex" role="status">
          {message.startsWith('已') && <Check size={18} />}
          {message}
          <button onClick={() => notify('')} aria-label="关闭消息">
            <X size={16} />
          </button>
        </div>
      )}
    </>
  )
}
