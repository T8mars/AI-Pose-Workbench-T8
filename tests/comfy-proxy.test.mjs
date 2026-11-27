import assert from 'node:assert/strict'
import test from 'node:test'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { createComfyProxy, isComfyProxyPath } from '../server/comfyProxy.mjs'

async function listen(t, server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  return 'http://127.0.0.1:' + server.address().port
}

async function fixture(t, options) {
  const requests = []
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const part of req) body += part
    requests.push({ path: req.url, method: req.method, body, origin: req.headers.origin, desktop: req.headers['x-t8-desktop-session'] })
    if (req.url === '/system_stats') {
      res.setHeader('Content-Type', 'application/json')
      return res.end(JSON.stringify(options.valid ? { system: { comfyui_version: options.name }, devices: [] } : { name: options.name }))
    }
    if (req.url === '/prompt') {
      res.writeHead(options.submitStatus ?? 200)
      return res.end('submitted:' + options.name)
    }
    res.writeHead(404).end()
  })
  const sockets = new Set()
  server.on('upgrade', (req, socket) => {
    sockets.add(socket)
    socket.once('close', () => sockets.delete(socket))
    requests.push({ path: req.url, method: 'UPGRADE', origin: req.headers.origin, desktop: req.headers['x-t8-desktop-session'] })
    const key = createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + key + '\r\n\r\n')
    socket.on('data', () => socket.destroy())
  })
  t.after(() => { for (const socket of sockets) socket.destroy() })
  return { base: await listen(t, server), requests }
}

async function bridge(t, options) {
  const proxy = createComfyProxy({ target: '', ...options })
  const listening = createServer((req, res) => {
    if (!isComfyProxyPath(req.url)) return res.writeHead(404).end()
    void proxy.web(req, res)
  })
  listening.on('upgrade', (req, socket, head) => {
    if (!isComfyProxyPath(req.url)) return socket.destroy()
    void proxy.ws(req, socket, head)
  })
  return await listen(t, listening)
}

test('a non-Comfy service at the preferred address is skipped; HTTP submission and WebSocket share the detected backend', async t => {
  const first = await fixture(t, { name: 'other-service', valid: false })
  const second = await fixture(t, { name: 'portable-8188', valid: true, submitStatus: 503 })
  const base = await bridge(t, { candidates: [first.base, second.base] })
  const stats = await fetch(base + '/comfy/system_stats')
  assert.equal((await stats.json()).system.comfyui_version, 'portable-8188')
  const post = await fetch(base + '/comfy/prompt', { method: 'POST', body: '{"fixture":true}',
    headers: { Origin: base, 'x-t8-desktop-session': 'fixture-session' } })
  assert.equal(post.status, 503)
  await post.text()
  const channel = new WebSocket(base.replace('http', 'ws') + '/comfy/ws?clientId=fixture')
  await new Promise((resolve, reject) => {
    channel.addEventListener('open', resolve, { once: true })
    channel.addEventListener('error', reject, { once: true })
  })
  channel.close()
  assert.deepEqual(first.requests.map(r => r.method + ' ' + r.path), ['GET /system_stats'])
  assert.deepEqual(second.requests.map(r => r.method + ' ' + r.path),
    ['GET /system_stats', 'GET /system_stats', 'POST /prompt', 'UPGRADE /ws?clientId=fixture'])
  assert.equal(second.requests[2].body, '{"fixture":true}')
  assert.ok(second.requests.every(r => r.desktop === undefined && r.origin === undefined))
})

test('multiple known listeners are reported without guessing; explicit URL remains supported', async t => {
  const desktop = await fixture(t, { name: 'desktop-8000', valid: true })
  const portable = await fixture(t, { name: 'portable-8188', valid: true })
  const auto = await bridge(t, { candidates: [desktop.base, portable.base] })
  const ambiguous = await fetch(auto + '/comfy/system_stats')
  assert.equal(ambiguous.status, 409)
  assert.deepEqual(ambiguous.headers.get('x-t8-comfy-candidate-ports').split(','), [new URL(desktop.base).port, new URL(portable.base).port])
  const custom = await fetch(auto + '/comfy/port/' + new URL(portable.base).port + '/system_stats')
  assert.equal(custom.status, 200)
  assert.equal(custom.headers.get('x-t8-comfy-port'), new URL(portable.base).port)
  assert.equal((await custom.json()).system.comfyui_version, 'portable-8188')
  const channel = new WebSocket(auto.replace('http', 'ws') + '/comfy/port/' + new URL(portable.base).port + '/ws?clientId=explicit')
  await new Promise((resolve, reject) => {
    channel.addEventListener('open', resolve, { once: true })
    channel.addEventListener('error', reject, { once: true })
  })
  channel.close()
  assert.ok(portable.requests.some(req => req.method === 'UPGRADE' && req.path === '/ws?clientId=explicit'))
  assert.equal((await fetch(auto + '/comfy/port/65536/system_stats')).status, 400)
  const manual = await bridge(t, { target: portable.base, candidates: [desktop.base], fetcher: () => assert.fail('must not probe') })
  const result = await fetch(manual + '/comfy/prompt', { method: 'POST', body: 'once' })
  assert.equal(await result.text(), 'submitted:portable-8188')
  assert.equal(portable.requests.filter(r => r.path === '/prompt').length, 1)
})

test('no healthy backend does not pin a failure; a later check finds it without restarting POSE', async t => {
  const desktop = await fixture(t, { name: 'delayed', valid: true })
  let available = false
  const base = await bridge(t, { candidates: [desktop.base], fetcher: (...args) => available ? fetch(...args) : Promise.reject(new Error('not started')) })
  assert.equal((await fetch(base + '/comfy/system_stats')).status, 502)
  available = true
  await delay(1550)
  assert.equal((await (await fetch(base + '/comfy/system_stats')).json()).system.comfyui_version, 'delayed')
  const wrongOrigin = await fetch(base + '/comfy/prompt', { method: 'POST', headers: { Origin: 'https://example.invalid' } })
  assert.equal(wrongOrigin.status, 403)
  assert.equal(desktop.requests.filter(r => r.path === '/prompt').length, 0)
})


test('automatic candidates must come from the observed listener set; zero observed ports make no HTTP probes', async t => {
  let browserlessRequests = 0
  const unknown = await bridge(t, { discover: async () => [], fetcher: () => { browserlessRequests++; throw Error('no observed listeners') } })
  assert.equal((await fetch(unknown + '/comfy/system_stats')).status, 502)
  assert.equal(browserlessRequests, 0)
  const endpoint = await fixture(t, { name: 'listener-on-user-port', valid: true })
  const port = Number(new URL(endpoint.base).port)
  const proxy = await bridge(t, { discover: async () => [port] })
  const response = await fetch(proxy + '/comfy/system_stats')
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('x-t8-comfy-port'), String(port))
  assert.equal((await response.json()).system.comfyui_version, 'listener-on-user-port')
})
