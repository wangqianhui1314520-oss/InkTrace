import { launch, url, shot } from './launch.mjs'
import { strict as assert } from 'node:assert'
import { PDFDocument } from 'pdf-lib'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
const browser = await launch()
const p = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
const errors = [],
  remote = []
p.on('pageerror', (e) => errors.push(e.message))
p.on('request', (r) => {
  if (/^https?:/.test(r.url()) && !r.url().startsWith(url)) remote.push(r.url())
})
p.on('console', (m) => {
  if (m.type() === 'error' && /Refused|Content Security Policy/.test(m.text())) errors.push(m.text())
})
const button = (name) => p.getByRole('button', { name, exact: true })
const ready = () => p.getByText('自查完成', { exact: true }).waitFor({ timeout: 80000 })
const rows = () => p.locator('.state').allInnerTexts()
const sample = 'public/samples/journey.mp4'
const hash = async (path) =>
  createHash('sha256')
    .update(await readFile(path))
    .digest('hex')
const original = await hash(sample)
const open = async (file) => {
  const [picker] = await Promise.all([p.waitForEvent('filechooser'), button('选择视频').click()])
  await picker.setFiles(file)
}
const save = async (file) => {
  const [dl] = await Promise.all([
    p.waitForEvent('download', { timeout: 60000 }),
    button('下载并复查').click(),
  ])
  await dl.saveAs(file)
  assert.ok(dl.suggestedFilename().endsWith('.mp4'))
  await ready()
}
p.setDefaultTimeout(8000)
try {
  await p.goto(url)
  await button('选择视频').waitFor()
  await shot(p, 'v02-home')
  await open({ name: 'broken.mp4', mimeType: 'video/mp4', buffer: Buffer.from('incorrect') })
  await p.getByText(/视频格式不匹配/).waitFor()
  await button('检查示例：海岸漫游').click()
  await button('取消自查').click()
  await button('素材库').click()
  await p.getByLabel('添加参考素材').setInputFiles([sample, 'public/samples/arch.png'])
  await p.locator('.asset-grid img').nth(1).waitFor()
  await button('返回自查').click()
  await button('检查示例：海岸漫游').click()
  await ready()
  console.log(
    'video',
    await rows(),
    await p.locator('.video-frame').evaluateAll((nodes) => nodes.map((n) => n.title)),
  )
  await shot(p, 'v02-report')
  assert.deepEqual(await rows(), ['已检出', '已检出', '未检出', '需复核', '待核对'])
  assert.equal(await p.locator('.video-frame').count(), 5)
  assert.equal(await p.locator('.video-frame').first().getAttribute('title'), '00:00.00 · 未检出')
  assert.ok((await p.locator('.video-frame.detected').count()) > 0)
  await p.locator('.video-frame').nth(2).click()
  await p.waitForFunction(() => Math.abs(document.querySelector('video').currentTime - 3) < 0.05)
  await p.locator('.check-item').nth(1).click()
  await p.getByText(/DEMO-VIDEO-01/).waitFor()
  await button('关闭对话框').click()
  await p.locator('.check-item').nth(3).click()
  await p.getByText('相同文件', { exact: true }).waitFor()
  await button('关闭对话框').click()
  await button('核对授权').click()
  await p.getByText('配乐、音效与人声', { exact: false }).first().waitFor()
  for (let n = 0; n < 4; n++) await p.locator('dialog select').nth(n).selectOption('1')
  await p.locator('textarea').fill('印迹本地演示 · 视频抽帧与配乐核对示例')
  await button('保存核对结果').click()
  const [pdf] = await Promise.all([p.waitForEvent('download'), button('导出自查报告').click()])
  await pdf.saveAs('.evidence/video-report.pdf')
  assert.equal((await PDFDocument.load(await readFile('.evidence/video-report.pdf'))).getPageCount(), 2)
  await button('补充标识').click()
  assert.equal(await p.getByRole('checkbox', { name: /隐式标识/ }).isDisabled(), true)
  await p.getByLabel('标识位置').selectOption('3')
  await shot(p, 'v02-stamp')
  await save('.evidence/full-stamp.mp4')
  console.log('recheck', await rows(), await p.locator('.video-frame.detected').count(), 'hits')
  assert.deepEqual(await rows(), ['已检出', '已检出', '未检出', '需复核', '已核对'])
  assert.equal(await p.locator('.video-frame').first().getAttribute('title'), '00:00.00 · 已检出')
  assert.equal(await hash(sample), original)
  await p.setViewportSize({ width: 390, height: 844 })
  await shot(p, 'v02-mobile')
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), 390)
  await p.reload()
  await button('自查记录').click()
  await p.locator('.history button').first().click()
  await ready()
  assert.equal(await p.locator('.video-frame').count(), 5)
  assert.equal(await p.locator('video').count(), 0)
  await p.locator('.video-frame').nth(2).click()
  await button('新建自查').click()
  await shot(p, 'v02-mobile-home')
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), 390)
  if (process.env.NO_LABEL) {
    await open(process.env.NO_LABEL)
    await ready()
    console.log('unmarked', await rows())
    assert.deepEqual((await rows()).slice(0, 2), ['未检出', '未检出'])
    await button('补充标识').click()
    await p.getByRole('checkbox', { name: /隐式标识/ }).check()
    await p.getByLabel('生成服务提供者').fill('印迹测试')
    await p.getByLabel('原始内容编号').fill('VID-TEST-02')
    await save('.evidence/video-dual.mp4')
    console.log('dual', await rows())
    assert.deepEqual((await rows()).slice(0, 2), ['已检出', '已检出'])
  }
  assert.deepEqual(errors, [])
  assert.deepEqual(remote, [])
  console.log('PASS video: seek, OCR, metadata, library, audio rights, PDF x2, MP4, history, mobile, offline')
} catch (e) {
  console.log('ERROR', errors, remote, await p.locator('body').innerText())
  await shot(p, 'video-error')
  throw e
} finally {
  await browser.close()
}
