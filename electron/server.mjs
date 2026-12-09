import { createReadStream } from 'node:fs'
import { realpath, stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, join, resolve, sep } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { createComfyProxy, isComfyProxyPath } from '../server/comfyProxy.mjs'
import { serveApiProxy } from '../server/proxy.ts'
import { isGalleryAsset, isGalleryIndex } from './gallery.mjs'
import { isSystemGalleryAsset } from './gallery-storage.mjs'

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp',
  '.gif': 'image/gif', '.avif': 'image/avif', '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2', '.woff': 'font/woff',
}

const csp = [
  "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https: http://127.0.0.1:* http://localhost:*", "connect-src 'self' data: blob: https: http://127.0.0.1:* http://localhost:* ws://127.0.0.1:* ws://localhost:*",
  "font-src 'self' data:", "object-src 'none'", "base-uri 'none'", "frame-ancestors 'none'",
].join('; ')

async function sendFile(base, pathname, req, res, localGallery = false) {
  if (!base) return res.writeHead(404).end()
  const file = resolve(base, pathname)
  if (!file.startsWith(base + sep)) return res.writeHead(404).end()
  // Selected gallery directories may contain symlinks or Windows junctions.
  const actual = localGallery ? await realpath(file).catch(() => '') : file
  if (!actual.startsWith(base + sep)) return res.writeHead(404).end()
  const info = await stat(actual).catch(() => null)
  if (!info?.isFile()) return res.writeHead(404).end()
  res.writeHead(200, {
    'Content-Type': mime[extname(file).toLowerCase()] || 'application/octet-stream',
    'Content-Length': info.size,
    'Cache-Control': !pathname.startsWith('assets/pose3d/') && !isSystemGalleryAsset(pathname) && pathname.startsWith('assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
  })
  if (req.method === 'HEAD') return res.end()
  await pipeline(createReadStream(actual), res)
}

export function createWorkbenchServer({ bundle, gallery, token, port }) {
  const host = '127.0.0.1:' + port
  const comfy = createComfyProxy()
  const allow = (req) => req.headers.host === host && req.headers['x-t8-desktop-session'] === token

  const listener = createServer(async (req, res) => {
    if (!allow(req)) return res.writeHead(403).end()
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Content-Security-Policy', csp)
    const url = req.url || '/'
    try {
      const pathname = decodeURIComponent(new URL(url, 'http://' + host).pathname).slice(1)
      if (pathname.includes('\\') || pathname.includes('\0') || pathname.split('/').some((part) => part === '..')) {
        return res.writeHead(400).end()
      }
      if (pathname === 'api/proxy') {
        delete req.headers['x-t8-desktop-session']
        return await serveApiProxy(req, res)
      }
      if (isComfyProxyPath(url)) return await comfy.web(req, res)
      if (!['GET', 'HEAD'].includes(req.method)) return res.writeHead(405).end()
      if (pathname === '__desktop/gallery') {
        return res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
          .end(req.method === 'HEAD' ? undefined : JSON.stringify({ mode: gallery.mode, phase: gallery.status?.phase }))
      }
      if (isGalleryAsset(pathname)) {
        if (gallery.mode === 'starter' && isGalleryIndex(pathname)) {
          // The normal renderer catalog attaches bundled first-party assets to these indexes.
          return res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
            .end(req.method === 'HEAD' ? undefined : '[]')
        }
        const ext = extname(pathname).toLowerCase()
        if (!['.json', '.csv', '.jpg', '.jpeg', '.png', '.webp', '.gif', '.avif'].includes(ext)) return res.writeHead(404).end()
        return await sendFile(gallery.root, pathname, req, res, true)
      }
      if (['setup.html', 'setup.css', 'setup.mjs'].includes(pathname)) {
        return await sendFile(join(bundle, 'electron'), pathname, req, res)
      }
      if (gallery.systemRoot && isSystemGalleryAsset(pathname)) {
        const active = await realpath(resolve(gallery.systemRoot, pathname)).catch(() => '')
        if (active.startsWith(gallery.systemRoot + sep) && (await stat(active).catch(() => null))?.isFile()) {
          return await sendFile(gallery.systemRoot, pathname, req, res, true)
        }
      }
      if (pathname === 't8-build.json' || pathname.startsWith('assets/')) return await sendFile(join(bundle, 'dist'), pathname, req, res)
      if (pathname.startsWith('api/') || pathname.startsWith('__desktop/')) return res.writeHead(404).end()
      if (!gallery.root && gallery.mode !== 'starter') return res.writeHead(302, { Location: '/setup.html' }).end()
      return await sendFile(join(bundle, 'dist'), 'index.html', req, res)
    } catch {
      if (!res.headersSent) res.writeHead(500).end()
      else res.destroy()
    }
  })
  listener.on('upgrade', (req, socket, head) => {
    if (!allow(req) || !isComfyProxyPath(req.url)) return socket.destroy()
    void comfy.ws(req, socket, head)
  })
  return listener
}
