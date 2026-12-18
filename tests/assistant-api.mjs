import { createServer } from 'node:http'
import { once } from 'node:events'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createAssistant, validateMessage } from '../assistant.mjs'

// Synthetic credentials and an in-process provider stub: these tests never make a billable request.
const token = 'sk-' + 'example'.repeat(4)
const message = { question: '视频来源？', summary: { kind: '视频', frames: 5, hits: 0, platforms: ['抖音'] } }
async function fixture(t, send, serverKey = token) {
  const handler = createAssistant({ send, serverKey, deadline: 1000 })
  const s = createServer(handler)
  s.listen(0, '127.0.0.1')
  await once(s, 'listening')
  t.after(() => s.close())
  const origin = 'http://127.0.0.1:' + s.address().port
  return async (body = message, headers = {}, method = 'POST') => {
    const r = await fetch(origin + '/api/assistant', {
      method,
      headers: {
        'Content-Type': 'application/json',
        'X-InkTrace-Client': 'assistant-v1',
        origin,
        ...headers,
      },
      body: method === 'POST' ? JSON.stringify(body) : undefined,
    })
    return { code: r.status, data: await r.json() }
  }
}
test('summary rejects personal fields, unknown platforms, tokens and overflow', () => {
  for (const x of [
    { ...message, media: 'blob' },
    { ...message, question: token },
    ...[
      { source: 'secret' },
      { frames: 999 },
      { platforms: ['user supplied'] },
      { name: 'secret' },
      { links: 'https://test' },
    ].map((delta) => ({ ...message, summary: { ...message.summary, ...delta } })),
  ]) {
    assert.equal(validateMessage(x), null)
  }
})
test('no key, cross-origin, wrong content type, oversized and invalid JSON input never call provider', async (t) => {
  let calls = 0
  const ask = await fixture(
    t,
    async () => {
      calls++
    },
    '',
  )
  assert.equal((await ask()).code, 401)
  assert.equal((await ask(message, { origin: 'https://other.invalid' })).code, 403)
  assert.equal((await ask(message, { 'Content-Type': 'text/plain' })).code, 415)
  assert.equal((await ask(message, { 'X-InkTrace-Client': '' })).code, 403)
  assert.equal(
    (await ask({ ...message, question: 'x'.repeat(5000) }, { Authorization: 'Bearer ' + token })).code,
    400,
  )
  assert.equal(
    (
      await ask(
        { ...message, summary: { kind: '视频', path: 'secret' } },
        { Authorization: 'Bearer ' + token },
      )
    ).code,
    400,
  )
  assert.equal(calls, 0)
})
test('both key paths use only the official Flash route, status and output contain no key', async (t) => {
  let count = 0
  const ask = await fixture(t, async (url, opts) => {
    count++
    assert.equal(url, 'https://api.deepseek.com/chat/completions')
    assert.equal(opts.redirect, 'error')
    assert.equal(opts.headers.Authorization, 'Bearer ' + token + (count === 2 ? 'a' : ''))
    const body = JSON.parse(opts.body)
    assert.equal(body.model, 'deepseek-flash')
    assert.equal(body.thinking.type, 'disabled')
    assert.deepEqual(JSON.parse(body.messages[1].content), message)
    assert.equal(opts.body.includes(token), false)
    return Response.json({
      choices: [{ message: { content: '先核实发布记录。', reasoning_content: 'private' } }],
    })
  })
  assert.deepEqual((await ask(message, {}, 'GET')).data, { configured: true, model: 'deepseek-flash' })
  for (const headers of [{}, { Authorization: 'Bearer ' + token + 'a' }]) {
    assert.deepEqual((await ask(message, headers)).data, {
      model: 'deepseek-flash',
      answer: '先核实发布记录。',
    })
  }
  assert.equal(count, 2)
})
test('upstream errors, invalid output or invented links do not reach chat', async (t) => {
  const replies = [
    new Response(token, { status: 402 }),
    Response.json({ choices: [{ message: { content: 'https://example.org' } }] }),
    Response.json({ choices: [{ message: { content: token } }] }),
    new Response('bad JSON'),
  ]
  const ask = await fixture(t, async () => replies.shift())
  for (const expected of [402, 502, 502, 502]) {
    const r = await ask()
    assert.equal(r.code, expected)
    assert.ok(!JSON.stringify(r.data).includes(token))
  }
})
test('caps repeated requests', async (t) => {
  const ask = await fixture(t, async () =>
    Response.json({ choices: [{ message: { content: '核实原件。' } }] }),
  )
  for (let i = 0; i < 10; i++) assert.equal((await ask()).code, 200)
  assert.equal((await ask()).code, 429)
})
