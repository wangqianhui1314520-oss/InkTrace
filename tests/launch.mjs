import { chromium } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'

export async function launch() {
  const dir = path.join(process.env.LOCALAPPDATA || '', 'ms-playwright')
  const shell = fs.existsSync(dir)
    ? fs
        .readdirSync(dir)
        .filter((n) => n.startsWith('chromium_headless_shell-'))
        .sort()
        .reverse()
        .map((n) => path.join(dir, n, 'chrome-headless-shell-win64', 'chrome-headless-shell.exe'))
        .find((p) => fs.existsSync(p))
    : undefined
  return chromium.launch({ headless: true, executablePath: process.env.CHROME || shell })
}
export const url = 'http://127.0.0.1:' + (process.env.PORT || 4177) + '/'
export const shot = async (page, name) => {
  await page.screenshot({ path: '.evidence/' + name + '.png', fullPage: true, animations: 'disabled' })
}
