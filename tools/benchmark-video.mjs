// Usage: node tools/benchmark-video.mjs <directory> [trace|aegis|mars]
// Provide known examples named generated_*.mp4 and real_*.mp4, without user identifiers.
// No URLs, outbound fetches, downloads, file paths in the output, or test-time threshold fitting.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { cleanScore, specs } from '../models.mjs'
import limits from '../src/lib/model-thresholds.json' with { type: 'json' }

const model = process.argv[3] || 'aegis'
if (!process.argv[2] || !['trace', 'aegis', 'mars'].includes(model))
  throw Error('Give a labelled directory, then trace, aegis or mars.')
const dir = resolve(process.argv[2])
const spec = specs[model]
const high = model === 'trace' ? 1 / (1 + Math.exp(-limits.traceServedLogit)) : limits.strong
const low = limits.weak
const python = join(
  process.env.LOCALAPPDATA,
  'InkTrace',
  model === 'trace' ? 'mars' : model,
  'venv',
  'Scripts',
  'python.exe',
)
const script = fileURLToPath(new URL('../ml/' + spec.script, import.meta.url))
const files = (await readdir(dir, { withFileTypes: true }))
  .filter((e) => e.isFile() && /^(generated|real)_.+\.(mp4|webm|mov)$/i.test(e.name))
  .map((e) => e.name)
  .sort()
if (!files.length) throw Error('No labelled media found.')
const seen = new Set()
const rows = []
const stats = { TP: 0, TN: 0, FP: 0, FN: 0, inconclusive: 0, failed: 0 }
for (const file of files) {
  const path = join(dir, file)
  const truth = /^generated_/i.test(file)
  const digest = createHash('sha256')
  for await (const chunk of createReadStream(path)) digest.update(chunk)
  const sha256 = digest.digest('hex')
  if (seen.has(sha256)) throw Error('Duplicate clips: label set must use unique files.')
  seen.add(sha256)
  let output
  try {
    const { stdout } = await promisify(execFile)(python, ['-I', '-B', script, path], {
      timeout: spec.seconds * 1000,
      windowsHide: true,
    })
    output = cleanScore(model, JSON.parse(stdout.trim().split('\n').at(-1)))
  } catch {
    output = null
  }
  const result = !output
    ? 'failed'
    : (model === 'trace' ? output.score > high : output.score >= high)
      ? truth
        ? 'TP'
        : 'FP'
      : output.score <= low
        ? truth
          ? 'FN'
          : 'TN'
        : 'inconclusive'
  stats[result]++
  rows.push({ sha256, truth: truth ? 'generated' : 'real', ...output, result })
  console.error(rows.length + '/' + files.length, sha256.slice(0, 10), result, output?.score)
}
console.log(
  JSON.stringify(
    { model, low, high, rows, stats, correctOutOfAll: (stats.TP + stats.TN) / files.length },
    null,
    2,
  ),
)
if (stats.failed) process.exitCode = 1
