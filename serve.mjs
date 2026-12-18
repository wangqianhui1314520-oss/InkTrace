// Local static bundle + opt-in loopback model review and text assistant.
import { createModelService } from './models.mjs'
import { createAssistant } from './assistant.mjs'
import { createServer } from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join, extname, relative, isAbsolute } from 'node:path'
import { execFile } from 'node:child_process'
const root = fileURLToPath(new URL('dist-video/', import.meta.url))
const port = Number(process.env.PORT || 4177)
const host = '127.0.0.1'
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.css': 'text/css; charset=utf-8',
  '.gz': 'application/octet-stream',
  '.onnx': 'application/octet-stream',
  '.mjs': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
}
await stat(join(root, 'index.html')).catch(() => {
  console.error('Missing dist-video. Run npm run build first.')
  process.exit(1)
})
const assistant = createAssistant()
const models = createModelService()
const server = createServer(async (req, res) => {
  try {
    if (![host + ':' + port, 'localhost:' + port].includes(req.headers.host)) throw Error()
    if (req.url === '/api/models' || req.url?.startsWith('/api/models/')) return await models(req, res)
    if (req.url === '/api/assistant') return await assistant(req, res)
    if (!['GET', 'HEAD'].includes(req.method)) throw Error()
    let pathname = decodeURIComponent(new URL(req.url, 'http://' + host).pathname)
    if (pathname === '/') pathname = '/index.html'
    if (!/^\/[a-zA-Z0-9_.\/-]+$/.test(pathname)) throw Error()
    const path = join(root, pathname),
      rel = relative(root, path)
    if (rel.startsWith('..') || isAbsolute(rel) || !types[extname(path)]) throw Error()
    const data = await readFile(path)
    res.writeHead(200, {
      'Content-Type': types[extname(path)],
      'Content-Length': data.length,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': 'no-cache',
      'Content-Security-Policy':
        "default-src 'self'; connect-src 'self' blob: data:; img-src 'self' data: blob:; media-src 'self' blob:; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; style-src 'self' 'unsafe-inline'; script-src 'self' 'wasm-unsafe-eval' blob:",
    })
    res.end(req.method === 'HEAD' ? undefined : data)
  } catch {
    res.writeHead(404)
    res.end('Not found')
  }
})
const home = 'http://' + host + ':' + port + '/'
function open() {
  if (process.argv.includes('--open') && process.platform === 'win32')
    execFile('rundll32.exe', ['url.dll,FileProtocolHandler', home], { windowsHide: true })
}
server.on('error', async (e) => {
  if (e.code === 'EADDRINUSE') {
    try {
      if ((await (await fetch(home, { redirect: 'error' })).text()).includes('印迹 InkTrace')) {
        console.log('InkTrace already running at ' + home)
        open()
        return
      }
    } catch {}
  }
  console.error(e.message)
  process.exitCode = 1
})
server.listen(port, host, () => {
  console.log('InkTrace: ' + home + '  |  Ctrl+C to stop')
  open()
})
