import assert from 'node:assert/strict'
import test from 'node:test'
import { once } from 'node:events'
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

test('preferred desktop remains default if both respond and an explicit URL skips automatic detection', async t => {
  const desktop = await fixture(t, { name: 'desktop-8000', valid: true })
  const portable = await fixture(t, { name: 'portable-8188', valid: true })
  const auto = await bridge(t, { candidates: [desktop.base, portable.base] })
  assert.equal((await (await fetch(auto + '/comfy/system_stats')).json()).system.comfyui_version, 'desktop-8000')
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
  assert.equal((await (await fetch(base + '/comfy/system_stats')).json()).system.comfyui_version, 'delayed')
  const wrongOrigin = await fetch(base + '/comfy/prompt', { method: 'POST', headers: { Origin: 'https://example.invalid' } })
  assert.equal(wrongOrigin.status, 403)
  assert.equal(desktop.requests.filter(r => r.path === '/prompt').length, 0)
})
