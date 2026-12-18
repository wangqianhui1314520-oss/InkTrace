import { launch, url, shot } from './launch.mjs'
const browser = await launch()
try {
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  p.on('pageerror', (e) => console.error(e))
  p.on('console', (msg) => console.log(msg.type(), msg.text()))
  await p.goto(url)
  for (const [width, height] of [
    [1440, 900],
    [1366, 768],
    [390, 844],
  ]) {
    await p.setViewportSize({ width, height })
    await shot(p, 'screen' + width)
  }
  await p.setViewportSize({ width: 1366, height: 820 })
  await p.getByRole('button', { name: /检查示例：夏日/ }).click()
  await p.getByText('自查完成').waitFor({ timeout: 70000 })
  await shot(p, 'result')
  console.log(await p.locator('main').innerText())
} finally {
  await browser.close()
}
