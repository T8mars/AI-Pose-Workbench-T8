import { randomUUID, timingSafeEqual } from 'node:crypto'
import { checkPortableUpdate, downloadPortableUpdate } from '../electron/update.mjs'
import { UPDATE_PUBLIC_KEY } from '../electron/update-trust.mjs'

const HOST = '127.0.0.1:4173'
const ORIGIN = 'http://' + HOST
const MASK = /^[a-f0-9]{64}$/
const LOOPBACK = new Set(['127.0.0.1', '::ffff:127.0.0.1'])

export function legacyUpdateControl({ token, currentVersion, directory, fetcher = globalThis.fetch, publicKey = UPDATE_PUBLIC_KEY }) {
  if (!MASK.test(token ?? '') || process.platform !== 'win32') return
  const startupId = randomUUID()
  const secret = Buffer.from(token, 'hex')
  let update
  let state = { startupId, currentVersion, phase: 'checking' }
  const set = (phase, data = {}) => { state = { startupId, currentVersion, phase, ...data } }
  // A single background check per launcher start, independent of open tabs.
  void checkPortableUpdate({ fetcher, currentVersion, publicKey }).then((result) => {
    update = result
    if (result) set('available', { version: result.version, notes: result.notes, size: result.size })
    else set('current')
  }).catch(() => set('check-failed'))

  return (req, res, next) => {
    if (req.url !== '/__desktop/update') return next()
    const send = (code, data) => {
      res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
        'Cross-Origin-Resource-Policy': 'same-origin', 'X-Content-Type-Options': 'nosniff' })
      res.end(JSON.stringify(data))
    }
    if (req.headers.host !== HOST || !LOOPBACK.has(req.socket.remoteAddress ?? '') ||
        req.headers['sec-fetch-site'] !== 'same-origin' || (req.headers.origin && req.headers.origin !== ORIGIN)) {
      return send(403, { error: 'Desktop update is local to this page' })
    }
    if (req.method === 'GET') return send(200, state)
    if (req.method !== 'POST') return send(405, { error: 'Method not allowed' })
    const proof = req.headers['x-desktop-token']
    if (req.headers.origin !== ORIGIN || typeof proof !== 'string' || !MASK.test(proof) ||
        !timingSafeEqual(Buffer.from(proof, 'hex'), secret)) return send(403, { error: 'Invalid desktop request' })
    if (!update || req.headers['x-t8-update-version'] !== update.version || (state.phase !== 'available' && state.phase !== 'download-failed')) {
      return send(409, { error: 'No matching update ready to download' })
    }
    const info = { version: update.version, notes: update.notes, size: update.size }
    set('downloading', { ...info, progress: 0 })
    send(202, state)
    // Approval downloads and verifies, but does not execute a new program or change browser data.
    void downloadPortableUpdate({ fetcher, directory, update, onProgress: (ratio) =>
      set('downloading', { ...info, progress: Math.floor(ratio * 100) }) })
      .then((path) => set('saved', { ...info, path }))
      .catch(() => set('download-failed', info))
  }
}
