import { createProxyServer } from 'http-proxy-3'

const loopbackComfy = ['http://127.0.0.1:8000', 'http://127.0.0.1:8188']
const MAX_STATS = 48 * 1024

export function isComfyProxyPath(url = '') {
  return /^\/comfy(?:\/|\?|$)/.test(url)
}

async function isComfyBackend(base, fetcher) {
  try {
    const response = await fetcher(base + '/system_stats', {
      signal: AbortSignal.timeout(1300), redirect: 'error', credentials: 'omit',
      headers: { Accept: 'application/json' },
    })
    if (!response.ok || !response.body) {
      await response.body?.cancel()
      return false
    }
    const reader = response.body.getReader()
    const chunks = []
    let size = 0
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > MAX_STATS) { await reader.cancel(); return false }
      chunks.push(Buffer.from(value))
    }
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    return Boolean(data?.system && typeof data.system === 'object' && !Array.isArray(data.system) && Array.isArray(data.devices))
  } catch {
    return false
  }
}

export function createComfyProxy({ target = process.env.COMFYUI_URL, fetcher = fetch, candidates = loopbackComfy } = {}) {
  const explicit = target?.trim()
  let pinned = explicit || undefined
  let resolving
  const proxy = createProxyServer({ changeOrigin: true })
  // Detect before the first forwarded request. Pin HTTP upload/generation, task
  // lookups and WebSocket to that same instance; never retry a forwarded job.
  function resolveTarget() {
    if (pinned) return Promise.resolve(pinned)
    resolving ??= Promise.all(candidates.map(base => isComfyBackend(base, fetcher)))
      .then(states => pinned = candidates.find((_, index) => states[index]))
      .finally(() => { resolving = undefined })
    return resolving
  }

  function prepare(req) {
    const address = req.url ?? ''
    if (!isComfyProxyPath(address)) return false
    // The facade is same-origin. Keep ComfyUI's CORS settings private to its
    // own service; do not relay a foreign page's request to the local workflow.
    if (req.headers.origin && req.headers.origin !== 'http://' + req.headers.host &&
        req.headers.origin !== 'https://' + req.headers.host) return false
    req.url = address.replace(/^\/comfy(?=\/|\?|$)/, '')
    if (!req.url.startsWith('/')) req.url = '/' + req.url
    delete req.headers.origin
    delete req.headers['x-t8-desktop-session']
    return true
  }

  function unavailable(res, status = 502) {
    if (res.writableEnded || res.destroyed) return
    if (!res.headersSent) res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end()
  }
  return {
    async web(req, res) {
      if (!prepare(req)) return unavailable(res, 403)
      try {
        const base = await resolveTarget()
        if (!base) return unavailable(res)
        if (!res.destroyed && !res.writableEnded) proxy.web(req, res, { target: base }, () => unavailable(res))
      } catch { unavailable(res) }
    },
    async ws(req, socket, head) {
      if (!prepare(req)) return socket.destroy()
      try {
        const base = await resolveTarget()
        if (!base) return socket.end('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n')
        if (!socket.destroyed) proxy.ws(req, socket, head, { target: base }, () => socket.destroy())
      } catch { socket.destroy() }
    },
  }
}
