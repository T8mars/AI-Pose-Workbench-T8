import fs from 'node:fs'
import os from 'node:os'
import { legacyUpdateControl } from './server/legacyUpdate.mjs'
import { chooseLegacyPreview, confirmLegacyPreview, type LegacyPreview } from './server/legacyWebUpdate.mjs'
import { desktopControl } from './server/desktopControl.ts'
import { desktopRestartFor } from './server/desktopRestart.ts'
import { serveApiProxy } from './server/proxy.ts'
import { createComfyProxy, isComfyProxyPath } from './server/comfyProxy.mjs'
import type { Server as HttpServer } from 'node:http'
import type { Http2SecureServer } from 'node:http2'
import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import { tanstackRouter } from '@tanstack/router-plugin/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

const MIME: Record<string, string> = {
  '.json': 'application/json; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
}

// 开发与预览时：
// 1. 直接挂载仓库根目录下的 data/、thumbs/、img/，避免拷贝 6.8 GB 素材
// 2. 提供 /api/proxy 同源转发接口，解决 DashScope (Qwen) / 火山方舟 (Doubao) 官方接口的浏览器 CORS 限制
function localAssetsAndProxyPlugin(active?: LegacyPreview): Plugin {
  const rootDir = import.meta.dirname
  const comfy = createComfyProxy()
  const attachComfySocket = (httpServer: HttpServer | Http2SecureServer | null) => {
    httpServer?.on('upgrade', (req, socket, head) => {
      if (isComfyProxyPath(req.url)) void comfy.ws(req, socket, head)
    })
  }
  const prefixes = ['/data/', '/thumbs/', '/img/', '/og-cover.jpg', '/robots.txt', '/sitemap.xml']

  const serve = (req: any, res: any, next: any) => {
    if (isComfyProxyPath(req.url)) return void comfy.web(req, res)
    const rawUrl = (req.url || '').split('?')[0]
    if (rawUrl === '/api/proxy') {
      void serveApiProxy(req, res)
      return
    }
    const decoded = decodeURIComponent(rawUrl)
    if (!prefixes.some((p) => decoded === p || decoded.startsWith(p))) {
      return next()
    }
    const filePath = path.join(rootDir, decoded)
    if (!filePath.startsWith(rootDir + path.sep) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      res.statusCode = 404
      res.setHeader('Content-Type', 'text/plain; charset=utf-8')
      res.end('Asset not found')
      return
    }
    const ext = path.extname(filePath).toLowerCase()
    res.setHeader('Content-Type', MIME[ext] || 'application/octet-stream')
    res.setHeader('Cache-Control', 'public, max-age=3600')
    fs.createReadStream(filePath).pipe(res)
  }

  return {
    name: 'local-assets-and-proxy-plugin',
    generateBundle() {
      // Keep the legacy launcher version check tied to the build it is actually serving.
      const { version } = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'))
      this.emitFile({ type: 'asset', fileName: 't8-build.json', source: JSON.stringify({ version }) + '\n' })
    },
    configureServer(server) {
      attachComfySocket(server.httpServer)
      server.middlewares.use(serve)
    },
    configurePreviewServer(server) {
      attachComfySocket(server.httpServer)
      const restart = desktopRestartFor(rootDir)
      const control = desktopControl(process.env.POSE_GALLERY_DESKTOP_TOKEN, () => {
        process.stdout.write('pose-gallery-shutdown-requested\n')
      }, restart, { galleryPath: rootDir, distributionPath: path.resolve(rootDir, server.config.build.outDir) })
      if (control) {
        server.middlewares.use(control)
        if (active?.attempt) server.httpServer.once('listening', () => {
          try { confirmLegacyPreview(rootDir, active) }
          catch { console.warn('The new build could not be recorded as active') }
        })
      }
      if (control) {
        // The legacy launcher runs Vite Preview; the installed UI version belongs to dist.
        try {
          const { version } = JSON.parse(fs.readFileSync(path.resolve(rootDir, server.config.build.outDir, 't8-build.json'), 'utf8'))
          if (typeof version === 'string' && /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) {
            const update = legacyUpdateControl({ token: process.env.POSE_GALLERY_DESKTOP_TOKEN, currentVersion: version, root: rootDir, restart,
              directory: path.join(os.homedir(), 'Downloads', 'AI Pose Workbench T8') })
            if (update) server.middlewares.use(update)
          }
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.warn('Legacy startup update unavailable')
        }
      }

      server.middlewares.use(serve)
    },
  }
}

export default defineConfig(({ isPreview }) => {
  const enabled = isPreview && process.platform === 'win32' && /^[a-f0-9]{64}$/.test(process.env.POSE_GALLERY_DESKTOP_TOKEN ?? '')
  const active = enabled ? chooseLegacyPreview(import.meta.dirname) : undefined
  return {
  publicDir: 'public',
  plugins: [
    localAssetsAndProxyPlugin(active),
    tanstackRouter({ target: 'react', autoCodeSplitting: true }),
    react(),
    tailwindcss(),
  ],
  resolve: {
    alias: { '@': path.resolve(import.meta.dirname, './src') },
  },
  build: {
    ...(active && { outDir: active.dir }),
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'react-vendor', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
            { name: 'tanstack-vendor', test: /node_modules[\\/]@tanstack[\\/]/ },
            { name: 'ui-vendor', test: /node_modules[\\/](radix-ui|@radix-ui|lucide-react|sonner)[\\/]/ },
          ],
        },
      },
    },
  },
  server: {
    port: 5173,
  },
  }
})
