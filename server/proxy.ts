import type { IncomingMessage, ServerResponse } from 'node:http'
import { Readable } from 'node:stream'
import { handleProxy } from '../functions/api/proxy.ts'

export async function serveApiProxy(req: IncomingMessage, res: ServerResponse) {
  try {
    const method = req.method || 'POST'
    const headers = new Headers()
    for (const [key, value] of Object.entries(req.headers)) {
      if (typeof value === 'string') headers.set(key, value)
    }
    const body = method === 'GET' || method === 'HEAD'
      ? undefined
      : Readable.toWeb(req) as ReadableStream<Uint8Array>
    const request = new Request('http://localhost/api/proxy', {
      method, headers, body, ...(body ? { duplex: 'half' } : {}),
    } as RequestInit)
    const upstream = await handleProxy({ request, env: { PROXY_ALLOWED_ORIGINS: process.env.PROXY_ALLOWED_ORIGINS } })
    const payload = Buffer.from(await upstream.arrayBuffer())
    res.statusCode = upstream.status
    upstream.headers.forEach((value, key) => res.setHeader(key, value))
    res.end(payload)
  } catch (error) {
    res.statusCode = 502
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.end(JSON.stringify({ error: { message: error instanceof Error ? error.message : 'Proxy request failed' } }))
  }
}
