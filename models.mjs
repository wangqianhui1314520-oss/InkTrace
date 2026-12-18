// Explicit per-model review. Only a browser on this server can request a local job.
// No request values are used for paths, process flags, URLs or environment variables.
import { execFile } from 'node:child_process'
import { mkdtemp, stat, open, unlink, rmdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const run = promisify(execFile)
const base = fileURLToPath(new URL('ml/', import.meta.url))
const appData = process.env.LOCALAPPDATA
const home = join(appData || tmpdir(), 'InkTrace')
const MB = 1024 * 1024
export const specs = {
  trace: {
    limit: 200,
    seconds: 360,
    script: 'trace_local.py',
    files: [['trace/frames_fp16w.onnx', 633574709]],
  },
  aegis: {
    limit: 200,
    seconds: 240,
    script: 'aegis_local.py',
    files: [['aegis/checkpoint_best.pt', 453829089]],
  },
  mars: { limit: 200, seconds: 600, script: 'mars_local.py', files: [['mars/model.onnx', 1585719746]] },
  ufd: {
    limit: 20,
    seconds: 180,
    script: 'vision_local.py',
    files: [
      ['vision/fc_weights.pth', 4083],
      ['vision/clip.safetensors', 1710540580],
    ],
  },
  sscd: { limit: 12, seconds: 180, script: 'vision_local.py', files: [['vision/sscd.pt', 98791638]] },
}
const executable = (id) =>
  join(home, id === 'mars' || id === 'trace' ? 'mars' : 'aegis', 'venv', 'Scripts', 'python.exe')
async function installed(id) {
  if (!appData) return false
  try {
    const spec = specs[id]
    for (const [path, size] of spec.files) if ((await stat(join(home, path))).size !== size) return false
    return (await stat(executable(id))).isFile() && (await stat(join(base, spec.script))).isFile()
  } catch {
    return false
  }
}
async function evaluate(id, path, signal) {
  const spec = specs[id]
  const env = Object.fromEntries(
    [
      'SystemRoot',
      'WINDIR',
      'PATH',
      'TEMP',
      'TMP',
      'USERPROFILE',
      'LOCALAPPDATA',
      'APPDATA',
      'NUMBER_OF_PROCESSORS',
      'ProgramFiles',
      'ProgramData',
    ]
      .filter((k) => process.env[k])
      .map((k) => [k, process.env[k]]),
  )
  const { stdout } = await run(
    executable(id),
    ['-I', '-B', join(base, spec.script), ...(id === 'ufd' || id === 'sscd' ? [id] : []), path],
    {
      windowsHide: true,
      signal,
      timeout: spec.seconds * 1000,
      maxBuffer: 65536,
      cwd: base,
      env: {
        ...env,
        HF_HUB_OFFLINE: '1',
        TRANSFORMERS_OFFLINE: '1',
        OMP_NUM_THREADS: '4',
        MKL_NUM_THREADS: '4',
      },
    },
  )
  return JSON.parse(stdout.trim().split('\n').at(-1))
}
export function cleanScore(id, v) {
  if (
    !v ||
    !Number.isFinite(v.score) ||
    v.score < (id === 'sscd' ? -1 : 0) ||
    v.score > 1 ||
    !Number.isInteger(v.frames) ||
    v.frames < 1 ||
    v.frames > 64
  )
    return null
  const answer = { id, score: v.score, frames: v.frames }
  if (id === 'sscd') {
    if (
      !Number.isInteger(v.queryIndex) ||
      v.queryIndex < 0 ||
      v.queryIndex >= v.frames ||
      !Number.isInteger(v.refIndex) ||
      v.refIndex < 0 ||
      v.refIndex >= 40
    )
      return null
    return { ...answer, queryIndex: v.queryIndex, refIndex: v.refIndex }
  }
  for (const k of ['startTime', 'endTime', 'peakTime'])
    if (Number.isFinite(v[k]) && v[k] >= 0) answer[k] = v[k]
  return answer
}
function supported(id, b) {
  const tag = (offset, len) => b.toString('latin1', offset, offset + len)
  if (id === 'sscd') return tag(0, 1) === '{'
  if (id === 'ufd')
    return (
      tag(0, 8) === '\x89PNG\r\n\x1a\n' ||
      tag(0, 3) === '\xff\xd8\xff' ||
      (tag(0, 4) === 'RIFF' && tag(8, 4) === 'WEBP')
    )
  return tag(4, 4) === 'ftyp' || tag(0, 4) === '\x1a\x45\xdf\xa3'
}
export function createModelService({ check = installed, infer = evaluate, temp = tmpdir() } = {}) {
  let active = false
  return async function models(req, res) {
    const reply = (status, value) => {
      if (res.destroyed || res.writableEnded) return
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Cross-Origin-Resource-Policy': 'same-origin',
        'X-Content-Type-Options': 'nosniff',
      })
      res.end(JSON.stringify(value))
    }
    const fail = (status, error) => reply(status, { error })
    if (
      !/^(127\.0\.0\.1|localhost):\d+$/.test(req.headers.host || '') ||
      req.headers['x-inktrace-client'] !== 'review-v1' ||
      (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin')
    )
      return fail(403, '仅限本机页面')
    if (req.method === 'GET' && req.url === '/api/models') {
      const available = await Promise.all(Object.keys(specs).map(async (k) => [k, await check(k)]))
      return reply(200, { available: Object.fromEntries(available) })
    }
    const id = /^\/api\/models\/(trace|aegis|mars|sscd|ufd)$/.exec(req.url)?.[1]
    if (!id || req.method !== 'POST') return fail(404, '未知模型')
    if (req.headers.origin !== 'http://' + req.headers.host) return fail(403, '来源不符')
    if (req.headers['content-type'] !== (id === 'sscd' ? 'application/json' : 'application/octet-stream'))
      return fail(415, '格式不符')
    const size = Number(req.headers['content-length'])
    if (!Number.isSafeInteger(size) || size < 12 || size > specs[id].limit * MB)
      return fail(413, '文件为空或过大')
    if (active) return fail(409, '本机正在运行另一项复核，请稍后重试')
    active = true
    const controller = new AbortController()
    const cancel = () => controller.abort()
    res.once('close', cancel)
    let dir, path, handle, timer, outcome
    try {
      if (!(await check(id))) return fail(503, '模型文件未准备好，请运行本机安装器')
      dir = await mkdtemp(join(temp, 'inktrace-job-'))
      path = join(dir, id === 'sscd' ? 'thumbs.json' : 'input.media')
      handle = await open(path, 'wx+', 0o600)
      let received = 0
      timer = setTimeout(() => req.destroy(), 60000)
      for await (const chunk of req) {
        received += chunk.length
        if (received > size) throw Error()
        await handle.writeFile(chunk)
      }
      clearTimeout(timer)
      const first = Buffer.alloc(12)
      await handle.read(first, 0, 12, 0)
      await handle.close()
      handle = null
      if (received !== size || !supported(id, first)) {
        outcome = [415, { error: '文件头与任务不匹配' }]
        return
      }
      controller.signal.throwIfAborted()
      const answer = cleanScore(id, await infer(id, path, controller.signal))
      if (!answer) throw Error()
      outcome = [200, answer]
    } catch (e) {
      if (!controller.signal.aborted)
        outcome = [
          422,
          { error: e?.killed ? '本次模型计算超时' : '本机复核未完成，请检查文件编码、内存或模型安装。' },
        ]
    } finally {
      clearTimeout(timer)
      res.removeListener('close', cancel)
      if (handle) await handle.close().catch(() => {})
      if (path)
        await unlink(path).catch(() => {
          outcome = [500, { error: '清理本机临时文件失败，请检查系统临时目录。' }]
        })
      if (dir) await rmdir(dir).catch(() => {})
      active = false
      if (outcome) reply(...outcome)
    }
  }
}
