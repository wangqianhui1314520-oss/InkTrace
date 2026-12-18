import { describe, it, expect } from 'vitest'
import { filterKnowledge, knowledgeEntries, knowledgeTopics, references } from './knowledge'
describe('本地知识库', () => {
  it('默认显示全部，五个检测入口顺序一致并各有解答', () => {
    expect(filterKnowledge('   ')).toEqual(knowledgeEntries)
    expect(knowledgeTopics).toEqual(['显式标识', '隐式标识', '内容凭证', '相似作品', '版权授权'])
    knowledgeTopics.forEach((_, idx) => {
      const entries = filterKnowledge('', idx)
      expect(entries.length).toBeGreaterThan(0)
      expect(entries.every((entry) => entry.topic === idx)).toBe(true)
    })
  })
  it.each([
    ['Label 疑似', 1],
    ['抖音 声明', 0],
    ['水印 抖音号', 0],
    ['ｈｅｖｃ 元数据', 1],
    ['c2pa 签名', 2],
    ['相似度 侵权', 3],
    ['BGM 授权', 4],
    ['字体 商用', 4],
  ] as const)('多词匹配：%s', (query, topic) => {
    expect(filterKnowledge(query, topic).length).toBeGreaterThan(0)
  })
  it('不跨主题泄漏，并将特殊符号按字面搜索', () => {
    expect(filterKnowledge('hevc', 4)).toEqual([])
    expect(filterKnowledge('.*[(')).toEqual([])
  })
  it('条目含官方原文链接与操作建议，标题唯一', () => {
    expect(new Set(knowledgeEntries.map((x) => x.title)).size).toBe(knowledgeEntries.length)
    for (const entry of knowledgeEntries) {
      expect(entry.action).toBeTruthy()
      expect(entry.sources.length).toBeGreaterThan(0)
      for (const [id, name] of entry.sources) {
        expect(name).toBeTruthy()
        const url = new URL(references[id])
        expect(url.protocol).toBe('https:')
        expect([
          'www.tc260.org.cn',
          'www.cac.gov.cn',
          'www.ncac.gov.cn',
          'trust.douyin.com',
          'spec.c2pa.org',
        ]).toContain(url.hostname)
      }
    }
  })
})
