import { useEffect, useRef, useState } from 'react'
import {
  ArrowUp,
  ArrowUpRight,
  ChevronDown,
  CircleHelp,
  FileSearch,
  Fingerprint,
  Link2,
  LoaderCircle,
  Settings2,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react'
import { Dialog } from './Dialogs'
import { type Asset, type Audit } from './lib/audit'
import { isOriginQuestion, localAnswer, summaryForModel, trace } from './lib/source'
import { sourceLink } from './lib/sourceLink'
import './assistant.css'

const headers = { 'X-InkTrace-Client': 'assistant-v1' }
const sensitive = /(?:sk-[\w-]{8,}|bearer\s+[\w.-]{8,})/i
type Reply = { question: string; answer: string; via: string }
type Props = { report: Audit | null; open: boolean; setOpen: (open: boolean) => void; busy: boolean }
type Config = { cloud: boolean; token: string }

export function Reference({
  asset,
  save,
  close,
}: {
  asset: Asset
  save: (link: string) => void
  close: () => void
}) {
  const [value, setValue] = useState(asset.referenceUrl || '')
  const url = sourceLink(value.trim())
  return (
    <Dialog title="登记来源链接" close={close}>
      <p className="hint trim">{asset.name}</p>
      <label className="trace-field">
        作品页地址
        <input
          type="url"
          autoComplete="off"
          maxLength={512}
          placeholder="https://www.douyin.com/video/…"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
      </label>
      <p className="hint">
        {value.trim() && !url
          ? '请填写完整的 HTTPS 作品页地址，去掉分享参数。'
          : '支持抖音、快手、哔哩哔哩和 YouTube 的标准作品页。'}{' '}
        只在本机保存，不自动访问。链接由你提供，不验证权属。留空可移除。
      </p>
      <div className="dialog-actions">
        <button className="secondary" onClick={close}>
          取消
        </button>
        <button className="primary" disabled={!!value.trim() && !url} onClick={() => save(url || '')}>
          保存来源
        </button>
      </div>
    </Dialog>
  )
}

function Preferences({ config, commit }: { config: Config; commit: (config: Config) => void }) {
  const [available, setAvailable] = useState<'loading' | 'ready' | 'empty' | 'unavailable'>('loading')
  const [token, setToken] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    void fetch('/api/assistant', { headers, cache: 'no-store', signal: controller.signal })
      .then(async (r) => {
        if (!r.ok) throw Error()
        const status = await r.json()
        if (status.model !== 'deepseek-flash') throw Error()
        setAvailable(status.configured ? 'ready' : 'empty')
      })
      .catch(() => {
        if (!controller.signal.aborted) setAvailable('unavailable')
      })
    return () => controller.abort()
  }, [])
  function enable() {
    const next = token.trim() || config.token
    if ((next && !/^sk-[\w-]{12,160}$/.test(next)) || (!next && available !== 'ready')) {
      setError('请填写有效的 DeepSeek API Key。')
      return
    }
    commit({ cloud: true, token: next })
  }
  return (
    <div className="ia-settings">
      <h3>DeepSeek V4.1 Flash</h3>
      <p>启用后，点击发送才会把本次问题和检测摘要传给 DeepSeek，可能产生 API 费用。默认使用本机规则。</p>
      <details>
        <summary>会发送哪些信息？</summary>
        <p>
          作品类型、抽帧与命中数、标识状态、平台类别、链接数量、凭证和比对状态。不附带图片、视频、文件名、原始文字、编号、账号、链接或授权备注。问题按原文发送，请勿包含隐私。
        </p>
      </details>
      {available === 'unavailable' ? (
        <p role="alert">本地助手服务未连接。请启动新版服务（npm start），从本机地址打开。</p>
      ) : (
        <>
          <label className="trace-field">
            DeepSeek API Key
            <input
              type="password"
              autoComplete="off"
              placeholder={
                config.token
                  ? '当前页已设置，输入可替换'
                  : available === 'ready'
                    ? '已使用服务端配置，可留空'
                    : '仅本页使用，刷新即清除'
              }
              maxLength={170}
              value={token}
              onChange={(e) => {
                setToken(e.target.value)
                setError('')
              }}
            />
          </label>
          <p className="ia-private">
            <ShieldCheck size={15} />
            密钥只用于本地服务向 DeepSeek 认证，不写入文件或历史。
          </p>
          {error && <p role="alert">{error}</p>}
          <button className="primary" disabled={available === 'loading'} onClick={enable}>
            启用 DeepSeek
          </button>
        </>
      )}
      <button className="secondary" onClick={() => commit({ cloud: false, token: '' })}>
        {config.cloud ? '切回本机 · 清除本页密钥' : '保持本机模式'}
      </button>
    </div>
  )
}

async function request(question: string, r: Audit | null, config: Config, signal: AbortSignal) {
  const res = await fetch('/api/assistant', {
    method: 'POST',
    headers: {
      ...headers,
      'Content-Type': 'application/json',
      ...(config.token ? { Authorization: 'Bearer ' + config.token } : {}),
    },
    body: JSON.stringify({ question, summary: summaryForModel(r) }),
    cache: 'no-store',
    redirect: 'error',
    signal,
  })
  const data = await res.json()
  if (!res.ok || typeof data.answer !== 'string' || !data.answer.trim())
    throw Error(
      typeof data.error === 'string' && !sensitive.test(data.error) ? data.error : '模型暂时不可用。',
    )
  return data.answer as string
}

function Conversation({
  report,
  busy,
  config,
  visible,
}: {
  report: Audit | null
  busy: boolean
  config: Config
  visible: boolean
}) {
  const [draft, setDraft] = useState('')
  const [thread, setThread] = useState<Reply[]>([])
  const [pending, setPending] = useState(false)
  const [notice, setNotice] = useState('')
  const body = useRef<HTMLDivElement>(null)
  const controller = useRef<AbortController | null>(null)
  const info = report ? trace(report) : null
  const prompts = report
    ? [report.video ? '视频从哪来？' : '图片从哪来？', '能确认是 AI 吗？', '能否商用？']
    : ['怎么用？', '如何找原作者？', '准确率有多高？']
  useEffect(
    () => () => {
      controller.current?.abort()
    },
    [],
  )
  useEffect(() => {
    if (!visible) {
      controller.current?.abort()
      setPending(false)
    }
  }, [visible])
  useEffect(() => {
    if (body.current && thread.length) body.current.scrollTop = body.current.scrollHeight
  }, [thread, pending, visible])
  async function ask(text: string) {
    const question = text.trim()
    if (busy || !question || pending) return
    if (sensitive.test(question)) {
      setDraft('')
      setNotice('请勿在对话中发送密钥，请使用右上角设置。')
      return
    }
    setNotice('')
    setDraft('')
    const ctrl = new AbortController()
    controller.current = ctrl
    let via = '本机解读'
    let answer = localAnswer(question, report)
    if (config.cloud) {
      setPending(true)
      try {
        const guidance = await request(question, report, config, ctrl.signal)
        if (ctrl.signal.aborted) return
        if (report && isOriginQuestion(question)) {
          answer += '\n\nDeepSeek 核验建议（仅供参考）\n' + guidance
          via = '本机证据 · DeepSeek 建议'
        } else {
          answer = guidance
          via = 'DeepSeek · 建议'
        }
      } catch (e) {
        if (ctrl.signal.aborted) return
        const msg =
          e instanceof SyntaxError || e instanceof TypeError
            ? '本机助手服务未连接。'
            : e instanceof Error
              ? e.message
              : '请求失败。'
        setNotice(msg + ' 已用本机规则回答。')
      } finally {
        if (controller.current === ctrl) setPending(false)
      }
    }
    if (!ctrl.signal.aborted) setThread((old) => [...old.slice(-9), { question, answer, via }])
  }
  return (
    <div className="ia-chat" hidden={!visible}>
      <div className="ia-flow" ref={body}>
        {report && info ? (
          <div className="ia-evidence">
            <div className="ia-file">
              <FileSearch size={15} />
              <span className="trim">{report.name}</span>
            </div>
            <strong>{info.summary}</strong>
            <p>{info.caveat}</p>
            {info.list.map((entry, i) => (
              <div className="ia-trace" key={i}>
                <b>{entry.title}</b>
                <p>{entry.note}</p>
                {entry.url && (
                  <a href={entry.url} rel="noreferrer noopener" target="_blank">
                    <Link2 size={14} />
                    核对作品页 · {new URL(entry.url).hostname.replace(/^www\./, '')}
                    <ArrowUpRight size={14} />
                  </a>
                )}
              </div>
            ))}
            <p className="ia-next">{info.next}</p>
          </div>
        ) : (
          <div className="ia-welcome">
            <Fingerprint size={32} />
            <strong>{busy ? '正在检查作品…' : '想知道视频从哪里来？'}</strong>
            <p>
              {busy
                ? '检查完成后，这里会自动显示来源线索。'
                : '选择作品后，我会对照生成方声明、传播水印和本地素材，列出能核实的线索。仅凭画面不能确定首发账号。'}
            </p>
          </div>
        )}
        <div aria-live="polite">
          {thread.map(({ question, answer, via }, i) => (
            <div className="ia-turn" key={i}>
              <p className="ia-user">{question}</p>
              <small>{via}</small>
              <p className="ia-answer">{answer}</p>
            </div>
          ))}
          {pending && (
            <p className="ia-wait">
              <LoaderCircle size={16} className="spin" />
              正在向 DeepSeek 提问…
            </p>
          )}
        </div>
      </div>
      <div className="ia-compose">
        {notice && <p role="alert">{notice}</p>}
        <div className="ia-prompts">
          {prompts.map((q) => (
            <button key={q} disabled={pending || busy} onClick={() => void ask(q)}>
              {q}
            </button>
          ))}
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void ask(draft)
          }}
        >
          <input
            aria-label="向溯源助手提问"
            autoComplete="off"
            value={draft}
            maxLength={400}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={config.cloud ? '向 DeepSeek 提问…' : '问问来源、标识或授权…'}
          />
          <button aria-label="发送问题" disabled={pending || busy || !draft.trim()}>
            <ArrowUp size={18} />
          </button>
        </form>
        <small>
          {config.cloud
            ? '发送问题与检测摘要给 DeepSeek · 回答仅供参考'
            : '本机分析 · 不上传作品 · 不搜索全网'}
        </small>
      </div>
    </div>
  )
}

export function Assistant({ report, open, setOpen, busy }: Props) {
  const [settings, configure] = useState(false)
  const [config, setConfig] = useState<Config>({ cloud: false, token: '' })
  const trigger = useRef<HTMLButtonElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) {
      configure(false)
      return
    }
    closeButton.current?.focus({ preventScroll: true })
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('dialog[open]')) {
        setOpen(false)
        trigger.current?.focus()
      }
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [open, setOpen])
  return (
    <>
      <button
        className="ia-fab"
        ref={trigger}
        aria-expanded={open}
        aria-controls="ia-panel"
        aria-label="打开 AI 溯源助手"
        title="打开 AI 溯源助手"
        hidden={open}
        onClick={() => setOpen(true)}
      >
        <Sparkles size={21} />
        <span>AI 助手</span>
      </button>
      <aside className="ia-panel" id="ia-panel" aria-label="AI 溯源助手" hidden={!open}>
        <div className="ia-head">
          <div className="ia-symbol">
            <Sparkles size={20} />
          </div>
          <div className="grow">
            <h2>{settings ? '助手设置' : 'AI 溯源助手'}</h2>
            <small>{config.cloud ? 'DeepSeek V4.1 Flash' : '本机模式'}</small>
          </div>
          <button
            className="icon-btn"
            aria-label={settings ? '返回对话' : '助手设置'}
            title={settings ? '返回对话' : '设置 DeepSeek'}
            onClick={() => configure(!settings)}
          >
            {settings ? <CircleHelp size={20} /> : <Settings2 size={19} />}
          </button>
          <button
            className="icon-btn"
            ref={closeButton}
            aria-label="收起助手"
            onClick={() => {
              setOpen(false)
              trigger.current?.focus()
            }}
          >
            {settings ? <X size={20} /> : <ChevronDown size={23} />}
          </button>
        </div>
        {settings && open && (
          <Preferences
            config={config}
            commit={(next) => {
              setConfig(next)
              configure(false)
            }}
          />
        )}
        <Conversation
          key={report?.id || 'empty'}
          report={report}
          busy={busy}
          config={config}
          visible={open && !settings}
        />
      </aside>
    </>
  )
}
