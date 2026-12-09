import assert from 'node:assert/strict'
import { createServer, request as send, type IncomingHttpHeaders } from 'node:http'
import { test } from 'node:test'
import { desktopControl } from '../server/desktopControl'

test('desktop shutdown is disabled outside the launcher', () => {
  assert.equal(desktopControl(undefined, () => assert.fail()), undefined)
  assert.equal(desktopControl('invalid-token', () => assert.fail()), undefined)
})

test('desktop control is same-origin, authenticated, and only signals shutdown once', async (t) => {
  const token = 'a'.repeat(64)
  let signals = 0
  const paths = { galleryPath: 'E:/gallery-fixture', distributionPath: 'E:/dist-fixture' }
  const control = desktopControl(token, () => { signals++ }, undefined, paths)!
  const server = createServer((req, res) => control(req, res, () => { res.writeHead(404).end() }))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { server.closeAllConnections(); server.close() })
  const { port } = server.address() as { port: number }
  const base = `http://127.0.0.1:${port}/__desktop/`
  const headers = { host: '127.0.0.1:4173', 'sec-fetch-site': 'same-origin', origin: 'http://127.0.0.1:4173' }
  const request = (route: string, method = 'GET', override = {}) => {
    return new Promise<{ status: number; headers: IncomingHttpHeaders; json: Record<string, unknown> }>((resolve, reject) => {
      const req = send(base + route, { method, headers: { ...headers, ...override } }, (res) => {
        const chunks: Uint8Array[] = []
        res.on('data', (chunk) => chunks.push(chunk))
        res.on('end', () => resolve({ status: res.statusCode!, headers: res.headers, json: JSON.parse(Buffer.concat(chunks).toString()) }))
      })
      req.on('error', reject)
      req.end()
    })
  }
  assert.equal((await request('status', 'GET', { 'sec-fetch-site': 'cross-site' })).status, 403)
  assert.equal((await request('status', 'GET', { host: 'other.example' })).status, 403)
  const runtime = await request('runtime')
  assert.equal(runtime.headers['cache-control'], 'no-store')
  assert.deepEqual(runtime.json, { kind: 'launcher', ...paths })
  assert.equal((await request('runtime', 'GET', { 'sec-fetch-site': 'cross-site' })).status, 403)
  assert.equal((await request('runtime', 'POST')).status, 405)
  const valid = await request('status')
  assert.equal(valid.headers['cache-control'], 'no-store')
  assert.equal(valid.json.token, token)
  assert.equal(valid.json.restartAvailable, false)
  assert.equal((await request('restart', 'POST', { 'x-desktop-token': token })).status, 501)
  assert.equal((await request('shutdown')).status, 405)
  assert.equal((await request('shutdown', 'POST')).status, 403)
  assert.equal((await request('shutdown', 'POST', { 'x-desktop-token': 'b'.repeat(64) })).status, 403)
  assert.equal((await request('shutdown', 'POST', { 'x-desktop-token': token, origin: 'http://other.example' })).status, 403)
  for (let index = 0; index < 2; index++) {
    assert.equal((await request('shutdown', 'POST', { 'x-desktop-token': token })).status, 202)
  }
  assert.equal(signals, 1)
})


test('restart is available only with a launcher callback and a current same-origin token', async (t) => {
  const token = 'b'.repeat(64)
  let starts = 0
  let stops = 0
  let failNext = true
  const control = desktopControl(token, () => { stops++ }, async () => {
    starts++
    if (failNext) { failNext = false; throw new Error('fixture failure') }
  })!
  const server = createServer((req, res) => control(req, res, () => { res.writeHead(404).end() }))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { server.closeAllConnections(); server.close() })
  const { port } = server.address() as { port: number }
  function request(action: string, method = 'POST', override: Record<string, string> = {}) {
    const headers = { host: '127.0.0.1:4173', origin: 'http://127.0.0.1:4173', 'sec-fetch-site': 'same-origin', 'x-desktop-token': token, ...override }
    return new Promise<{ status: number; data: Record<string, unknown> }>((resolve, reject) => {
      const req = send('http://127.0.0.1:' + port + '/__desktop/' + action, { method, headers }, (res) => {
        const chunks: Uint8Array[] = []
        res.on('data', (chunk) => chunks.push(chunk))
        res.on('end', () => resolve({ status: res.statusCode!, data: JSON.parse(Buffer.concat(chunks).toString()) }))
      })
      req.on('error', reject)
      req.end()
    })
  }

  assert.equal((await request('status', 'GET')).data.restartAvailable, true)
  assert.equal((await request('restart', 'GET')).status, 405)
  assert.equal((await request('restart', 'POST', { origin: 'http://another.example' })).status, 403)
  assert.equal((await request('restart', 'POST', { 'x-desktop-token': 'c'.repeat(64) })).status, 403)
  assert.equal(starts, 0)
  assert.equal((await request('restart')).status, 503)
  assert.equal((await request('status', 'GET')).data.restarting, false)
  assert.deepEqual(await request('restart'), { status: 202, data: { restarting: true } })
  assert.deepEqual(await request('restart'), { status: 202, data: { restarting: true } })
  assert.equal((await request('shutdown')).status, 409)
  assert.equal((await request('status', 'GET')).data.restarting, true)
  assert.equal(starts, 2)
  assert.equal(stops, 0)
})
