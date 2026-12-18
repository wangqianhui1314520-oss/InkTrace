import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'))
const parts = []
for (const [dir, pkg] of Object.entries(lock.packages)) {
  if (!dir || pkg.dev || !existsSync(dir)) continue
  const notice = readdirSync(dir).find((file) => /^licen[cs]e/i.test(file))
  const info = JSON.parse(readFileSync(dir + '/package.json', 'utf8'))
  parts.push(
    [
      info.name + ' ' + info.version + ' | ' + info.license,
      notice
        ? readFileSync(dir + '/' + notice, 'utf8')
        : [info.author?.name || info.author, info.homepage || info.repository?.url].join('\n'),
    ].join('\n'),
  )
}
writeFileSync(
  'THIRD_PARTY.txt',
  parts
    .join('\n\n----------------\n\n')
    .replace(/[ \t\r]+$/gm, '')
    .trimEnd() + '\n',
)
