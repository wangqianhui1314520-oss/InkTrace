import { useState } from 'react'
import { ArrowUpRight, BookOpen, ChevronDown, Search, X } from 'lucide-react'
import { Dialog } from './Dialogs'
import { checkedAt, filterKnowledge, knowledgeTopics, references } from './lib/knowledge'
import './knowledge.css'

export function Knowledge({ close, topic }: { close: () => void; topic?: number }) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState(topic)
  const results = filterKnowledge(query, filter)
  return (
    <Dialog title="自查知识库" close={close} extra="kb">
      <div className="kb-search">
        <Search size={17} aria-hidden="true" />
        <input
          aria-label="搜索知识库"
          type="search"
          value={query}
          maxLength={96}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索抖音声明、HEVC、音乐授权等"
        />
        {query && (
          <button className="icon-btn" aria-label="清空搜索" onClick={() => setQuery('')}>
            <X size={16} />
          </button>
        )}
      </div>
      <div className="kb-filters" role="group" aria-label="按主题筛选">
        {['全部', ...knowledgeTopics].map((text, i) => {
          const id = i === 0 ? undefined : i - 1
          return (
            <button type="button" key={text} aria-pressed={filter === id} onClick={() => setFilter(id)}>
              {text}
            </button>
          )
        })}
      </div>
      <div className="kb-count">
        <span aria-live="polite">共 {results.length} 条</span>
        <span>核对日期 · {checkedAt}</span>
      </div>
      <div className="kb-list" key={JSON.stringify([filter, query])}>
        {results.map((entry, i) => (
          <details key={entry.title} open={i === 0}>
            <summary>
              <span>{knowledgeTopics[entry.topic]}</span>
              <strong>{entry.title}</strong>
              <ChevronDown size={17} aria-hidden="true" />
            </summary>
            <div className="kb-body">
              <p>{entry.answer}</p>
              <p className="kb-tip">
                <b>核对建议</b>
                {entry.action}
              </p>
              <div className="kb-links">
                {entry.sources.map(([key, name]) => (
                  <a key={key} href={references[key]} target="_blank" rel="noopener noreferrer">
                    {name}
                    <ArrowUpRight size={14} aria-hidden="true" />
                  </a>
                ))}
              </div>
            </div>
          </details>
        ))}
        {!results.length && (
          <div className="kb-empty">
            <BookOpen size={27} aria-hidden="true" />
            <p>当前范围没有匹配的条目</p>
            <button
              className="text-button"
              onClick={() => {
                setQuery('')
                setFilter(undefined)
              }}
            >
              清除筛选，查看全部
            </button>
          </div>
        )}
      </div>
      <p className="kb-note">可离线查阅 · 打开官方原文需要联网</p>
    </Dialog>
  )
}
