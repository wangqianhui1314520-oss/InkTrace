import { createServer } from 'node:http'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, readFile, readdir, rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createModelService, cleanScore } from '../models.mjs'

const clip = Buffer.from('00000018667479706d70343200000000', 'hex')
const client = { 'X-InkTrace-Client': 'review-v1' }
async function fixture(t, options = {}) {
  const temp = await mkdtemp(join(tmpdir(), 'inktrace-test-'))
  const s = createServer(createModelService({ check: async () => true, ...options, temp }))
  s.listen(0, '127.0.0.1')
  await once(s, 'listening')
  t.after(async () => {
    s.close()
    assert.deepEqual(await readdir(temp), [])
    await rmdir(temp)
  })
  const origin = 'http://127.0.0.1:' + s.address().port
  const post = (name = 'aegis', body = clip, headers = {}, signal) =>
    fetch(origin + '/api/models/' + name, {
      method: 'POST',
      headers: { ...client, Origin: origin, 'Content-Type': 'application/octet-stream', ...headers },
      signal,
      body,
    })
  const status = () => fetch(origin + '/api/models', { headers: client })
  return { post, status }
}
test('Only loopback same-origin reviews; no request paths, file names or secret values returned', async (t) => {
  const { post, status } = await fixture(t, {
    infer: async (id, file) => {
      assert.deepEqual(await readFile(file), clip)
      return { score: 0.15, frames: 16, startTime: 1, endTime: 5, file, secret: 'not public' }
    },
  })
  assert.deepEqual((await (await status()).json()).available, {
    trace: true,
    ufd: true,
    sscd: true,
    mars: true,
    aegis: true,
  })
  assert.equal((await (await post('trace')).json()).id, 'trace')
  assert.deepEqual(await (await post()).json(), {
    id: 'aegis',
    score: 0.15,
    frames: 16,
    startTime: 1,
    endTime: 5,
  })
})
test('Rejects unwanted requests and wrong media before inference', async (t) => {
  let calls = 0
  const { post } = await fixture(t, {
    infer: async () => {
      calls++
    },
  })
  for (const [name, b, h, r] of [
    ['aegis', clip, { Origin: 'https://other.invalid' }, 403],
    ['aegis', clip, { 'X-InkTrace-Client': 'invalid' }, 403],
    ['ufd', clip, {}, 415],
    ['aegis', Buffer.alloc(16), {}, 415],
    ['mars', Buffer.alloc(1), {}, 413],
    ['sscd', clip, {}, 415],
    ['models', clip, {}, 404],
  ])
    assert.equal((await post(name, b, h)).status, r)
  assert.equal(calls, 0)
})
test('Unavailable models do not return a score', async (t) => {
  const { post } = await fixture(t, { check: async () => false })
  assert.equal((await post()).status, 503)
})
test('Never return details of a local exception, and clean up temporary media', async (t) => {
  const { post } = await fixture(t, {
    infer: async () => {
      throw new Error('hidden')
    },
  })
  const r = await post()
  assert.equal(r.status, 422)
  assert.doesNotMatch(await r.text(), /hidden|score/)
})
test('Serializes CPU jobs and handles cancellation', async (t) => {
  let begin, done
  const started = new Promise((r) => {
    begin = r
  })
  const aborted = new Promise((r) => {
    done = r
  })
  const { post } = await fixture(t, {
    infer: async (id, path, signal) => {
      begin()
      return new Promise((_, reject) =>
        signal.addEventListener(
          'abort',
          () => {
            done()
            reject(new Error('abort'))
          },
          { once: true },
        ),
      )
    },
  })
  const c = new AbortController()
  const running = post('aegis', clip, {}, c.signal)
  await started
  assert.equal((await post()).status, 409)
  c.abort()
  await assert.rejects(running)
  await aborted
  await new Promise((resolve) => setTimeout(resolve, 100))
})
test('Reject malformed output, including non-finite scores and invalid ranks', () => {
  for (const score of [NaN, Infinity, -1, 1.2, null])
    assert.equal(cleanScore('mars', { score, frames: 2 }), null)
  assert.equal(cleanScore('sscd', { score: 1, frames: 1, refIndex: 1, queryIndex: 1 }), null)
  assert.equal(cleanScore('aegis', { score: 0, frames: 0 }), null)
})
