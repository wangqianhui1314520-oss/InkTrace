import { launch, url } from './launch.mjs'
import { strict as assert } from 'node:assert'
const browser = await launch()
try {
  const p = await browser.newPage({ viewport: { width: 390, height: 844 } })
  await p.goto(url)
  const full = async () => await p.getByText('自查完成', { exact: true }).waitFor({ timeout: 65000 })
  const btn = (name) => p.getByRole('button', { name, exact: true })
  for (const [type, action] of [
    ['jpeg', 'drop'],
    ['webp', 'paste'],
  ]) {
    await btn('选择图片').waitFor()
    await p.evaluate(
      async ([type, action]) => {
        const canvas = document.createElement('canvas')
        canvas.width = 920
        canvas.height = 680
        const ctx = canvas.getContext('2d')
        ctx.fillStyle = '#f0f0ff'
        ctx.fillRect(0, 0, 920, 680)
        ctx.fillStyle = 'black'
        ctx.font = 'bold 48px Arial'
        ctx.fillText('AI-generated', 80, 280)
        const img = await new Promise((r) => canvas.toBlob(r, 'image/' + type))
        const dt = new DataTransfer()
        dt.items.add(new File([img], 'test.' + type, { type: img.type }))
        if (action === 'drop')
          document
            .querySelector('.dropzone')
            .dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer: dt }))
        else window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt }))
      },
      [type, action],
    )
    await full()
    assert.ok((await p.locator('.file-row').innerText()).includes(type === 'jpeg' ? 'JPEG' : 'WebP'))
    assert.equal(await p.locator('.state').first().innerText(), '已检出')
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), 390)
    console.log(type, action, 'PASS')
    await btn('重新选择').click()
  }
  for (const [name, word, pos] of [
    ['绒毛伙伴', 'AI 生成', 0],
    ['海岸幻境', 'AI-generated', 2],
  ]) {
    if (name === '海岸幻境')
      await p.getByLabel('选择图片', { exact: true }).setInputFiles('public/samples/arch.png')
    else await btn('检查示例：' + name).click()
    await full()
    await btn('补充标识').click()
    await p.getByLabel('标识位置').selectOption('' + pos)
    await p.getByLabel('标识内容').selectOption(word)
    const [download] = await Promise.all([p.waitForEvent('download'), btn('下载并复查').click()])
    if (pos === 0) await download.saveAs('.evidence/buddy-marked.png')
    await full()
    console.log(name, word, await p.locator('.state').allInnerTexts())
    assert.equal(await p.locator('.state').first().innerText(), '已检出')
    await btn('重新选择').click()
  }
  const [chooser] = await Promise.all([p.waitForEvent('filechooser'), btn('选择图片').click()])
  await chooser.setFiles('.evidence/marked.png')
  await full()
  await btn('补充标识').click()
  assert.equal(await p.getByRole('checkbox', { name: /隐式标识/ }).isDisabled(), true)
  await p.getByLabel('标识位置').selectOption('2')
  await Promise.all([p.waitForEvent('download'), btn('下载并复查').click()])
  await full()
  await p.locator('.check-item').nth(1).click()
  await p.getByText(/DEMO-2026-123/).waitFor()
  console.log('preserve existing label PASS')
} finally {
  await browser.close()
}
