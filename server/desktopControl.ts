import { timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'

const HOST = '127.0.0.1:4173'
const ORIGIN = 'http://' + HOST
const STATUS = '/__desktop/status'
const RUNTIME = '/__desktop/runtime'
const STOP = '/__desktop/shutdown'
const RESTART = '/__desktop/restart'
const TOKEN = /^[a-f0-9]{64}$/
const LOOPBACK = new Set(['127.0.0.1', '::ffff:127.0.0.1'])

export function desktopControl(token: string | undefined, shutdown: () => void, restart?: () => Promise<void>, runtime?: { galleryPath: string; distributionPath: string }) {
  if (!token || !TOKEN.test(token)) return undefined
  const secret = Buffer.from(token, 'hex')
  let action: 'stopping' | 'restarting' | undefined

  return (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    if (req.url !== STATUS && req.url !== STOP && req.url !== RESTART && req.url !== RUNTIME) return next()

    const send = (status: number, body: object) => {
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Cross-Origin-Resource-Policy': 'same-origin',
        'X-Content-Type-Options': 'nosniff',
      })
      res.end(JSON.stringify(body))
    }
    if (req.headers.host !== HOST || !LOOPBACK.has(req.socket.remoteAddress ?? '')
        || req.headers['sec-fetch-site'] !== 'same-origin'
        || (req.headers.origin && req.headers.origin !== ORIGIN)) {
      return send(403, { error: 'Desktop control is local to this page' })
    }

    if (req.url === RUNTIME) {
      if (req.method !== 'GET') return send(405, { error: 'Method not allowed' })
      if (!runtime) return send(404, { error: 'Runtime information unavailable' })
      return send(200, { kind: 'launcher', galleryPath: runtime.galleryPath, distributionPath: runtime.distributionPath })
    }
    if (req.url === STATUS) {
      if (req.method !== 'GET') return send(405, { error: 'Method not allowed' })
      return send(200, { desktop: true, token, stopping: action === 'stopping', restarting: action === 'restarting', restartAvailable: Boolean(restart) })
    }
    if (req.method !== 'POST') return send(405, { error: 'Method not allowed' })
    const received = req.headers['x-desktop-token']
    if (req.headers.origin !== ORIGIN || typeof received !== 'string' || !TOKEN.test(received)
        || !timingSafeEqual(Buffer.from(received, 'hex'), secret)) {
      return send(403, { error: 'Invalid desktop request' })
    }
    if (req.url === RESTART) {
      if (!restart) return send(501, { error: 'Desktop restart is not available' })
      if (action === 'stopping') return send(409, { error: 'Desktop service is stopping' })
      if (action === 'restarting') return send(202, { restarting: true })
      action = 'restarting'
      void Promise.resolve().then(restart).then(
        () => send(202, { restarting: true }),
        () => { action = undefined; send(503, { error: 'Could not start the desktop launcher' }) },
      )
      return
    }
    if (action === 'restarting') return send(409, { error: 'Desktop service is restarting' })
    if (!action) {
      action = 'stopping'
      res.once('finish', shutdown)
    }
    return send(202, { stopping: true })
  }
}
