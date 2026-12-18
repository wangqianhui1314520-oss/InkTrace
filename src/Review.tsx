import { useEffect, useRef, useState } from 'react'
import { Check, Cpu, LoaderCircle, ShieldCheck, ScanSearch } from 'lucide-react'
import { Dialog } from './Dialogs'
import type { Asset, Audit } from './lib/audit'
import {
  engines,
  evidenceLabel,
  evidenceScope,
  evidenceSummary,
  modelStatus,
  names,
  ocrReview,
  requestModel,
  scoreText,
  titles,
  type Model,
  type Scores,
} from './lib/review'
import './review.css'

const intro: Record<Model, string> = {
  trace: '在中段取连续 8 帧和间隔 8 帧。适合整段生成，不用于换脸判定。',
  aegis: '中段约 4 秒取 16 帧，可能漏检新生成器及转码视频。',
  mars: '取中段最多 64 帧，含换脸等操纵。CPU 可能需要数分钟。',
  ufd: '只分析中心 224 × 224 区域，小图或局部编辑可能漏检。',
  sscd: '按余弦相似度对照本机素材库，最多 40 幅参考缩略图。',
}
type Props = {
  file: File | null
  report: Audit
  library: Asset[]
  save: (r: Audit) => void
  close: () => void
}

export function Review({ file, report, library, save, close }: Props) {
  const models = engines(!!report.video)
  const [available, setAvailable] = useState<Partial<Record<Model, boolean>>>({})
  const [status, setStatus] = useState<'loading' | 'ready' | 'offline'>(file ? 'loading' : 'offline')
  const [selected, select] = useState<Model[]>([])
  const [running, setRunning] = useState<Model | null>(null)
  const [errors, setErrors] = useState<Partial<Record<Model, string>>>({})
  const [notice, note] = useState('')
  const stop = useRef<AbortController | null>(null)
  useEffect(() => {
    if (!file) return
    const controller = new AbortController()
    modelStatus(controller.signal)
      .then((flags) => {
        if (controller.signal.aborted) return
        setAvailable(flags)
        setStatus('ready')
        const main = report.video ? (flags.trace ? 'trace' : 'aegis') : 'ufd'
        select(flags[main] ? [main] : [])
      })
      .catch(() => {
        if (!controller.signal.aborted) setStatus('offline')
      })
    return () => {
      controller.abort()
      stop.current?.abort()
    }
  }, [file, !!report.video])
  async function run() {
    if (!file || running || !selected.length) return
    const controller = new AbortController()
    stop.current = controller
    const scores: Scores = { ...report.review }
    const failures: Partial<Record<Model, string>> = {}
    setErrors({})
    note('')
    let completed = 0
    for (const id of models.filter((m) => selected.includes(m))) {
      if (controller.signal.aborted) break
      setRunning(id)
      try {
        const result = await requestModel(id, file, report, library, controller.signal)
        if (controller.signal.aborted) break
        scores[id] = result
        save({ ...report, review: { ...scores } })
        completed++
      } catch (e) {
        if (controller.signal.aborted) break
        failures[id] =
          e instanceof Error && !(e instanceof TypeError) && !(e instanceof SyntaxError)
            ? e.message
            : '本机模型服务未响应。'
        setErrors({ ...failures })
      }
    }
    if (stop.current === controller) {
      stop.current = null
      setRunning(null)
      note(
        (controller.signal.aborted ? '已停止。' : '') +
          '本轮已完成 ' +
          completed +
          '/' +
          selected.length +
          ' 项。未完成的项目不更新结果。',
      )
    }
  }
  const hasScore = !!report.review && Object.keys(report.review).length > 0
  return (
    <Dialog
      title="本机模型复核"
      extra="review-dialog"
      close={() => {
        stop.current?.abort()
        close()
      }}
    >
      <div className="rv-header">
        <ShieldCheck size={18} />
        <div>
          <b>{report.name}</b>
          <p>{ocrReview(report)}</p>
        </div>
      </div>
      {file && (
        <p className="rv-note">
          仅在点击开始后，将作品临时交给本机推理进程。SSCD
          仅读取缩略图。完成后删除临时文件，原片和分数均不发给云端。
        </p>
      )}
      <div className="rv-list">
        {models.map((id) => {
          const e = report.review?.[id]
          const blocked =
            id === 'sscd' && (!library.length || (!!report.video && !report.video.frames.length))
          const denied = blocked || !available[id] || !!running
          if (!file && !e) return null
          const reason = blocked
            ? library.length
              ? '当前作品无抽帧'
              : '需添加素材'
            : status === 'loading'
              ? '读取中'
              : !available[id]
                ? '未就绪'
                : ''
          return (
            <div className={'rv-item' + (selected.includes(id) && file ? ' chosen' : '')} key={id}>
              <label>
                {file && (
                  <input
                    type="checkbox"
                    aria-label={names[id]}
                    disabled={denied}
                    checked={selected.includes(id)}
                    onChange={(ev) =>
                      select(ev.target.checked ? [...selected, id] : selected.filter((m) => m !== id))
                    }
                  />
                )}
                <span>
                  <b>{names[id]}</b> <small>{titles[id]}</small>
                </span>
                {running === id ? (
                  <span className="rv-running">
                    <LoaderCircle size={14} className="spin" />
                    计算中
                  </span>
                ) : file && reason ? (
                  <small>{reason}</small>
                ) : e ? (
                  <Check className="rv-check" size={16} />
                ) : null}
              </label>
              {e ? (
                <div className="rv-readout">
                  <div>
                    <strong>{evidenceLabel(e)}</strong>
                    <span>{scoreText(e)}</span>
                  </div>
                  {id !== 'sscd' && (
                    <meter min="0" max="1" value={e.score} aria-label={names[id] + ' 模型分'} />
                  )}
                  <p>{evidenceScope(e)}</p>
                </div>
              ) : (
                <p>{intro[id]}</p>
              )}
              {errors[id] && (
                <p className="rv-error" role="alert">
                  {errors[id]}
                  {e ? ' 仍显示上次结果。' : ''}
                </p>
              )}
            </div>
          )
        })}
      </div>
      {hasScore && (
        <div className="rv-conclusion">
          <ScanSearch size={18} />
          <strong>{evidenceSummary(report)}</strong>
        </div>
      )}
      <p className="rv-note">
        模型分不是准确率或生成概率。≤ 0.15 提示弱信号，≥ 0.85 提示强信号
        {report.video ? '（GPTTrace 约为 0.889）' : ''}。未经本地校准，不覆盖原始标识。
      </p>
      {file && status === 'offline' && (
        <p className="rv-error">请用新版 npm start 启动本机服务。浏览器内的标识检查仍然可用。</p>
      )}
      {file && status === 'ready' && models.some((id) => !available[id]) && (
        <p className="rv-note">缺少模型？在项目目录按 README 运行对应安装器，完成后重新打开本窗口。</p>
      )}
      {!file && <p className="rv-note">历史记录只显示当时结果。重新选择原文件可再次复核。</p>}
      <div className="rv-footer">
        <span aria-live="polite">{running ? names[running] + ' 正在本机运行…' : notice}</span>
        {running ? (
          <button className="secondary" onClick={() => stop.current?.abort()}>
            停止复核
          </button>
        ) : file ? (
          <button className="primary" disabled={!selected.length} onClick={() => void run()}>
            <Cpu size={16} />
            开始复核{selected.length ? ' · ' + selected.length + ' 项' : ''}
          </button>
        ) : (
          <button className="secondary" onClick={close}>
            返回报告
          </button>
        )}
      </div>
    </Dialog>
  )
}
