// Inspect the running local service. No credentials, external requests or user media.
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

const root = fileURLToPath(new URL('../', import.meta.url))
const base = new URL('http://127.0.0.1:' + (process.env.PORT || 4177))
const code = (await readFile(join(root, 'serve.mjs'), 'utf8')).split(/\r?\n/)
const sourceStart = code.findIndex((line) => line.includes('const server = createServer'))
const sourceEnd = code.findIndex((line) => line.includes('res.writeHead(200'))
if (sourceStart < 0 || sourceEnd <= sourceStart) throw Error('请更新 serve.mjs 的源码摘录位置')
const esc = (s) => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const cases = [
  ['GET', '/', 200, '前端页面', 'text/html'],
  ['GET', '/samples/journey.mp4', 200, '内置示例视频', 'video/mp4'],
  ['HEAD', '/ocr/lang/chi_sim.traineddata.gz', 200, '中文识别模型', 'application/octet-stream'],
  ['HEAD', '/ocr/hevc-decode.wasm.txt', 200, 'HEVC 解码模块', 'text/plain'],
  ['HEAD', '/paddle/rec.onnx', 200, 'PaddleOCR 识别权重', 'application/octet-stream'],
  ['GET', '/api/models', 200, '本机模型文件状态', 'application/json'],
  ['GET', '/api/assistant', 200, '助手状态（不调用模型）', 'application/json'],
  ['POST', '/', 404, '拒绝写入请求'],
  ['GET', '/not-found.html', 404, '缺失资源处理'],
]
const checks = []
let policy = ''
for (const [method, path, expected, desc, type] of cases) {
  const r = await fetch(new URL(path, base), {
    method,
    headers:
      path === '/api/models'
        ? { 'X-InkTrace-Client': 'review-v1' }
        : path === '/api/assistant'
          ? { 'X-InkTrace-Client': 'assistant-v1' }
          : {},
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
  })
  let ok = r.status === expected && (!type || r.headers.get('content-type')?.startsWith(type))
  const bytes = await r.arrayBuffer()
  if (method === 'GET' && path === '/') {
    policy = r.headers.get('content-security-policy') || ''
    ok &&= new TextDecoder().decode(bytes).includes('印迹 InkTrace') && policy.includes("connect-src 'self'")
  }
  if (path === '/api/models') {
    const info = JSON.parse(new TextDecoder().decode(bytes))
    ok &&= ['trace', 'aegis', 'mars', 'ufd', 'sscd'].every((k) => typeof info.available?.[k] === 'boolean')
  } else if (path === '/api/assistant') {
    const info = JSON.parse(new TextDecoder().decode(bytes))
    ok &&= info.model === 'deepseek-flash' && typeof info.configured === 'boolean'
  } else if (expected === 200) ok &&= Number(r.headers.get('content-length')) > 0
  if (method === 'HEAD') ok &&= bytes.byteLength === 0
  if (type === 'video/mp4') ok &&= new TextDecoder().decode(bytes.slice(4, 8)) === 'ftyp'
  checks.push({ method, path, desc, expected, status: r.status, ok })
  console.log(ok ? 'PASS' : 'FAIL', method, path, r.status)
}
const passed = checks.filter((c) => c.ok).length
if (passed !== checks.length) process.exitCode = 1
const date = new Date().toLocaleString('zh-CN', { hour12: false })
const lines = code
  .slice(sourceStart, sourceEnd)
  .map((line, i) => '<div><i>' + (sourceStart + i + 1) + '</i>' + esc(line) + '</div>')
  .join('')
const title = (label, subtitle) =>
  '<header><img src="../public/mark.svg" alt=""><b>印迹 InkTrace</b><span>' +
  label +
  '</span><small>' +
  subtitle +
  '</small></header>'
const table = checks
  .map(
    (c) =>
      '<tr><td><b class="' +
      c.method +
      '">' +
      c.method +
      '</b></td><td><code>' +
      esc(c.path) +
      '</code></td><td>' +
      c.desc +
      '</td><td>' +
      c.expected +
      '</td><td>' +
      c.status +
      '</td><td><em class="' +
      (c.ok ? 'pass' : 'fail') +
      '">' +
      (c.ok ? '通过' : '异常') +
      '</em></td></tr>',
  )
  .join('')
const html = `<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>印迹 · 本地服务检查报告</title>
<style>
*{box-sizing:border-box} body{margin:0;background:#f2f6fc;color:#172844;font:16px/1.55 "Microsoft YaHei",sans-serif}
section{width:100%;padding:0 6% 44px;background:linear-gradient(125deg,#f5f8fe,#eef3ff)}
header{height:80px;display:flex;align-items:center;border-bottom:1px solid #dfe6f5;gap:12px}
header img{width:37px}header b{font-size:22px;font-weight:700;letter-spacing:-.4px}header span{color:#596a85;margin-left:8px;padding-left:20px;border-left:1px solid #cad6ea}
small{margin-left:auto;font-size:14px;color:#526681}h1{font-size:31px;margin:32px 0 5px;letter-spacing:.5px}p{margin:0;color:#60728c}
main{background:white;border:1px solid #e0e7f4;border-radius:17px;margin-top:26px;overflow:hidden;box-shadow:0 5px 22px #203b7610}
h2{font-size:19px;margin:0;padding:23px 28px;display:flex;align-items:center;gap:12px}
h2 span{margin-left:auto;color:#3464dc;font-size:17px}table{width:100%;border-collapse:collapse;white-space:nowrap}
td,th{padding:16px 22px;text-align:left;border-top:1px solid #e8eef6;font-size:15px}th{font-size:14px;background:#f6f8fc;color:#657791;font-weight:500}
td:first-child,th:first-child{padding-left:28px}td:nth-child(2){width:37%}code,pre,td b{font:15px Consolas,monospace}
td b{color:#285ddd;font-weight:700}.POST{color:#a95f25}.HEAD{color:#7552ba}
em{font-size:14px;font-style:normal;padding:5px 13px;border-radius:7px}.pass{background:#e7f8f1;color:#087657}.fail{background:#fff0ed;color:#b12612}
footer{padding:19px 1px 0;color:#647593;font-size:14px}pre{margin:0;overflow:auto;background:#14213a;color:#dfebff;font-size:17px;padding:22px 22px;line-height:1.72}
pre i{display:inline-block;user-select:none;margin-right:25px;width:36px;color:#869cbe;text-align:right;font-style:normal}hr{border:0;height:16px;margin:0}
</style>
<section id="service">${title('后端 · 本地服务检查', esc(date))}
<h1>HTTP 请求实测</h1><p>目标地址：${esc(base.origin)}　 ·　 Node.js ${process.version}　 ·　 仅使用项目内置资源</p>
<main><h2>请求与响应<span>${passed} / ${checks.length} 项符合预期</span></h2>
<table><thead><tr><th>方法</th><th>请求路径</th><th>检查内容</th><th>预期状态</th><th>实际状态</th><th>结果</th></tr></thead><tbody>${table}</tbody></table></main>
<footer>检查说明：静态路径仅供读取。向首页写入或请求不存在的路径应返回 404，符合预期即为通过。</footer></section>
<hr>
<section id="source">${title('后端 · 服务源码', 'Node.js  /  HTTP')}
<h1>本地服务如何处理请求</h1><p>监听本机回环地址，检查请求方法、主机名和文件路径，再读取构建目录中的资源。</p>
<main><h2>serve.mjs<span>第 ${sourceStart + 1}–${sourceEnd} 行</span></h2><pre>${lines}</pre></main>
<footer>基础检查在浏览器内完成。模型复核只在本机处理临时副本，云端助手不接收媒体。</footer></section></html>`
await mkdir(join(root, '.evidence'), { recursive: true })
await writeFile(join(root, '.evidence', 'service.html'), html)
console.log('Report: .evidence/service.html')
