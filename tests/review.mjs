// Opt-in real local models; only uses bundled public demo artwork. Set FULL_REVIEW=1 for slow MARS.
import { launch, url } from './launch.mjs'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PDFDocument } from 'pdf-lib'
const full = process.env.FULL_REVIEW === '1'
const browser = await launch()
try {
  for (const video of [false, true]) {
    const page = await browser.newPage({ viewport: { width: 1400, height: 1120 } })
    page.setDefaultTimeout(15000)
    const button = (name) => page.getByRole('button', { name, exact: true })
    const errors = [],
      jobs = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('request', (r) => {
      if (/^https?:/.test(r.url()) && !r.url().startsWith(url)) errors.push('unexpected outbound request')
      if (r.method() === 'POST') jobs.push(r.url().split('/').at(-1))
    })
    page.on('response', (r) => {
      if (r.url().includes('/api/models')) console.log(r.url(), r.status())
    })
    await page.goto(url)
    if (!video) {
      await button('素材库').click()
      await page
        .getByLabel('添加参考素材')
        .setInputFiles(['public/samples/meadow.png', 'public/samples/arch.png'])
      await page.locator('.asset-grid img').nth(1).waitFor()
      await button('返回自查').click()
    }
    await button(video ? '检查示例：海岸漫游' : '检查示例：夏日原野').click()
    await page.locator('.pill.done').waitFor({ timeout: 100000 })
    assert.equal(jobs.length, 0)
    await button('本机模型复核').click()
    const count = video && full ? 3 : 2
    if (video) assert.ok(await page.getByRole('checkbox', { name: 'GPTTrace v8' }).isChecked())
    await page.getByRole('checkbox', { name: video ? 'AEGIS' : 'SSCD' }).check()
    if (video && full) await page.getByRole('checkbox', { name: 'MARS' }).check()
    await button('开始复核 · ' + count + ' 项').click()
    await page.getByText(/本轮已完成/).waitFor({ timeout: full ? 900000 : 320000 })
    const result = await page.locator('.review-dialog').innerText()
    console.log(result)
    assert.ok(result.includes('已完成 ' + count + '/' + count + ' 项'))
    assert.deepEqual(jobs, video ? (full ? ['trace', 'aegis', 'mars'] : ['trace', 'aegis']) : ['ufd', 'sscd'])
    if (!video) assert.ok(result.includes('meadow.png') && result.includes('余弦 1.000'))
    const id = video ? 'video' : 'image'
    await page.mouse.move(7, 7)
    await page.screenshot({ path: '.evidence/model-' + id + '.png' })
    await page.setViewportSize({ width: 375, height: 667 })
    assert.ok(await page.locator('.review-dialog').evaluate((e) => e.scrollWidth <= e.clientWidth + 1))
    await page.keyboard.press('Escape')
    await page.setViewportSize({ width: 1400, height: 940 })
    const [dl] = await Promise.all([page.waitForEvent('download'), button('导出自查报告').click()])
    const pdf = '.evidence/model-' + id + '.pdf'
    await dl.saveAs(pdf)
    const doc = await PDFDocument.load(await readFile(pdf))
    assert.equal(doc.getPageCount(), video ? 3 : 2)
    await page.reload()
    await button('自查记录').click()
    await page.locator('.history button.grow').first().click()
    await button('查看模型复核').click()
    assert.equal(await page.locator('.rv-readout').count(), count)
    assert.deepEqual(errors, [])
    console.log('PASS', id, 'real local inference, review PDF, mobile, reload, no external traffic')
    await page.close()
  }
} finally {
  await browser.close()
}
