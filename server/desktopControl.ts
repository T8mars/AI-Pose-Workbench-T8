import { timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'

const HOST = '127.0.0.1:4173'
const ORIGIN = 'http://' + HOST
const STATUS = '/__desktop/status'
const STOP = '/__desktop/shutdown'
const TOKEN = /^[a-f0-9]{64}$/
const LOOPBACK = new Set(['127.0.0.1', '::ffff:127.0.0.1'])

export function desktopControl(token: string | undefined, shutdown: () => void) {
  if (!token || !TOKEN.test(token)) return undefined
  const secret = Buffer.from(token, 'hex')
  let stopping = false

  return (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    if (req.url !== STATUS && req.url !== STOP) return next()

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

    if (req.url === STATUS) {
      if (req.method !== 'GET') return send(405, { error: 'Method not allowed' })
      return send(200, { desktop: true, token, stopping })
    }
    if (req.method !== 'POST') return send(405, { error: 'Method not allowed' })
    const received = req.headers['x-desktop-token']
    if (req.headers.origin !== ORIGIN || typeof received !== 'string' || !TOKEN.test(received)
        || !timingSafeEqual(Buffer.from(received, 'hex'), secret)) {
      return send(403, { error: 'Invalid desktop request' })
    }
    if (!stopping) {
      stopping = true
      res.once('finish', shutdown)
    }
    return send(202, { stopping: true })
  }
}
