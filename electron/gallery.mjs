import { mkdir, mkdtemp, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { x as extractTar } from 'tar'
import { GALLERY_REVISION } from '../scripts/gallery-source.mjs'

const archive = 'https://codeload.github.com/anhao/ai-pose-gallery-zh/tar.gz/' + GALLERY_REVISION
const indexes = [
  'portrait-zh.json', 'pose-zh.json', 'costume-zh.json', 'costume-anime-zh.json',
  'costume-gia-anime-zh.json', 'costume-shisei-zh.json',
]

export function isGalleryAsset(relativePath) {
  return /^(?:(?:data|img|thumbs)\/|og-cover\.jpg$)/.test(relativePath)
}

async function validateGallery(dir) {
  const root = await realpath(dir)
  const required = await Promise.all([
    ...indexes.map((file) => stat(join(root, 'data', file))),
    stat(join(root, 'img')),
    stat(join(root, 'thumbs')),
  ])
  if (!required.slice(0, indexes.length).every((item) => item.isFile() && item.size > 2)
      || !required.slice(indexes.length).every((item) => item.isDirectory())) {
    throw new Error('图库目录不完整')
  }
  return root
}

export function createGallery(profile, fetchArchive) {
  const builtIn = join(profile, 'gallery-' + GALLERY_REVISION.slice(0, 12))
  const pointer = join(profile, 'gallery-directory.json')
  let root
  let state = { phase: 'idle', received: 0, total: 0 }
  let operation

  async function initialize() {
    const saved = await readFile(pointer, 'utf8').then(JSON.parse).catch(() => null)
    for (const candidate of [typeof saved === 'string' && saved, builtIn].filter(Boolean)) {
      root = await validateGallery(candidate).catch(() => undefined)
      if (root) {
        state.phase = 'ready'
        return
      }
    }
  }

  async function useDirectory(directory) {
    if (operation) throw new Error('请等当前图库同步完成')
    const selected = await validateGallery(directory)
    await writeFile(pointer, JSON.stringify(selected), 'utf8')
    root = selected
    state.phase = 'ready'
  }

  async function download() {
    await mkdir(profile, { recursive: true })
    const stage = await mkdtemp(join(profile, 'gallery-download-'))
    try {
      const response = await fetchArchive(archive, { signal: AbortSignal.timeout(45 * 60 * 1000) })
      if (!response.ok || !response.body) throw new Error('下载失败（HTTP ' + response.status + '）')
      state.total = Number(response.headers.get('content-length')) || 0
      const progress = new Transform({
        transform(chunk, _encoding, done) {
          state.received += chunk.length
          done(null, chunk)
        },
      })
      await pipeline(Readable.fromWeb(response.body), progress, extractTar({
        cwd: stage,
        strip: 1,
        strict: true,
        filter: (entryPath, entry) => {
          const [, ...parts] = entryPath.replace(/\\/g, '/').replace(/\/$/, '').split('/')
          if (parts.some((part) => !part || part === '.' || part === '..' || /[:*?"<>|]/.test(part))) return false
          if (entry.type === 'Directory') return /^(data|img|thumbs)(\/|$)/.test(parts.join('/'))
          return entry.type === 'File' && isGalleryAsset(parts.join('/'))
        },
      }))
      await validateGallery(stage)
      await rename(stage, builtIn)
      root = await validateGallery(builtIn)
      state.phase = 'ready'
    } finally {
      await rm(stage, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined)
    }
  }

  function sync() {
    if (operation || root) return
    state = { phase: 'downloading', received: 0, total: 0 }
    operation = download().catch((error) => {
      const message = typeof error.message === 'string' && /^下载失败/.test(error.message)
        ? error.message : '同步未完成。请检查网络和磁盘空间后重试。'
      state = { ...state, phase: 'error', message }
    }).finally(() => { operation = undefined })
  }

  return { initialize, useDirectory, sync, get root() { return root }, get status() { return state } }
}
