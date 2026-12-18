// The browser never fetches from Paddle. Pin the official PP-OCRv5 mobile
// archives and extracted assets; a repeat build only reads local files.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import yaml from 'js-yaml'

const output = fileURLToPath(new URL('../public/paddle/', import.meta.url))
const ort = fileURLToPath(new URL('../node_modules/onnxruntime-web/dist/', import.meta.url))
const origin = 'https://paddle-model-ecology.bj.bcebos.com/paddlex/official_inference_model/paddle3.0.0/'
const archives = {
  det: '781056046c9ed77a15c94681605db6a0f62317c2e9cce6931c71da2478d4bc30',
  rec: 'f7e792bc836f36e7ef895ad47c426d75b0b75b1650caa6d63fe9418441ffba8c',
}
const files = {
  'det.onnx': 'a431985659dc921974177a95adcfbb90fd9e51989a5e04d70d0b75f597b6e61d',
  'rec.onnx': 'da72dc72ca4dc220df0dfde68c1dedc31c58d3e76a25871122e5056227d50092',
  'dict.json': 'd858428fbe0ada92b439a5f277b51bc1b318fd985d80946a3ce859d7f2446a92',
}
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
async function save(name, data) {
  if (sha(data) !== files[name]) throw new Error('Unexpected PP-OCRv5 asset: ' + name)
  await writeFile(join(output, name), data)
}
async function prepare(role) {
  const model = role + '.onnx'
  const cached = async (name) => sha(await readFile(join(output, name)).catch(() => '')) === files[name]
  if ((await cached(model)) && (role === 'det' || (await cached('dict.json')))) return

  const dir = 'PP-OCRv5_mobile_' + role + '_onnx_infer'
  const archive = dir + '.tar'
  // For a clean offline build, pass the folder containing both original .tar files.
  let data
  if (process.argv[2]) data = await readFile(join(process.argv[2], archive))
  else {
    const response = await fetch(origin + archive, { signal: AbortSignal.timeout(120_000) })
    if (!response.ok) throw new Error(archive + ': HTTP ' + response.status)
    data = Buffer.from(await response.arrayBuffer())
  }
  if (sha(data) !== archives[role]) throw new Error('Unexpected SHA-256: ' + archive)
  // Only read a named entry from the verified archive; never extract paths to disk.
  const entry = (ext) =>
    execFileSync('tar', ['-xOf', '-', dir + '/inference.' + ext], {
      input: data,
      windowsHide: true,
      maxBuffer: 24_000_000,
    })
  if (role === 'rec') {
    const dict = yaml.load(entry('yml').toString()).PostProcess.character_dict
    await save('dict.json', JSON.stringify(['', ...dict.map(String), ' ']))
  }
  await save(model, entry('onnx'))
}

await mkdir(output, { recursive: true })
for (const file of ['ort.wasm.min.mjs', 'ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm'])
  await copyFile(join(ort, file), join(output, file))
await Promise.all(['det', 'rec'].map(prepare))
console.log('PP-OCRv5 mobile: local detection, recognition and dictionary verified.')
