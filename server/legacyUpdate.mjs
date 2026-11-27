import { randomUUID, timingSafeEqual } from 'node:crypto'
import { checkPortableUpdate, downloadLegacyWebUpdate } from '../electron/update.mjs'
import { UPDATE_PUBLIC_KEY } from '../electron/update-trust.mjs'
import { activateLegacyWeb, readyLegacyWeb, stageLegacyWeb } from './legacyWebUpdate.mjs'

const HOST = '127.0.0.1:4173'
const ORIGIN = 'http://' + HOST
const MASK = /^[a-f0-9]{64}$/
const LOOPBACK = new Set(['127.0.0.1', '::ffff:127.0.0.1'])

export function legacyUpdateControl({ token, currentVersion, root, directory, restart,
  fetcher = globalThis.fetch, publicKey = UPDATE_PUBLIC_KEY }) {
  if (!MASK.test(token ?? '') || !restart || !root) return
  const startupId = randomUUID()
  const secret = Buffer.from(token, 'hex')
  let update, candidate
  let state = { startupId, currentVersion, phase: 'checking' }
  const set = (phase, data = {}) => { state = { startupId, currentVersion, phase, ...data } }
  const info = () => ({ version: update.version, notes: update.notes, size: update.legacyWeb?.size ?? update.size })

  void checkPortableUpdate({ fetcher, currentVersion, publicKey }).then(result => {
    update = result
    if (result) {
      candidate = result.legacyWeb ? readyLegacyWeb(root, result) : undefined
      set(candidate ? 'ready' : result.legacyWeb ? 'available' : 'portable-only', info())
    }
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
    if (!update?.legacyWeb || req.headers['x-t8-update-version'] !== update.version) {
      return send(409, { error: 'No matching browser build is available' })
    }
    const action = req.headers['x-t8-update-action'] ?? 'download'
    if (action === 'download' && ['available', 'download-failed'].includes(state.phase)) {
      set('downloading', { ...info(), progress: 0 })
      send(202, state)
      void downloadLegacyWebUpdate({ fetcher, directory, update, onProgress: ratio =>
        set('downloading', { ...info(), progress: Math.floor(ratio * 100) }) })
        .then(path => {
          set('verifying', info())
          return stageLegacyWeb(root, update, path)
        }).then(result => {
          candidate = result
          set('ready', info())
        }).catch(() => set('download-failed', info()))
      return
    }
    if (action === 'install' && candidate && ['ready', 'install-failed'].includes(state.phase)) {
      set('restarting', info())
      send(202, state)
      void activateLegacyWeb(root, currentVersion, candidate, restart).then(cancel => {
        // This timer only fires if the old server did not get replaced.
        const timer = setTimeout(() => { cancel(); set('install-failed', info()) }, 40_000)
        timer.unref()
      }).catch(() => set('install-failed', info()))
      return
    }
    send(409, { error: 'The requested update action is not ready' })
  }
}
