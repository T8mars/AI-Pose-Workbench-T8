import { lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, rmdir, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { x as extractTar } from 'tar'
import { GALLERY_REVISION } from '../scripts/gallery-source.mjs'

import {
  discardStage, extractArchive, inspectSnapshot, makeStage, removeVerifiedSource, saveArchive, snapshot,
} from './gallery-storage.mjs'

const archive = 'https://codeload.github.com/anhao/ai-pose-gallery-zh/tar.gz/' + GALLERY_REVISION
const indexes = [
  'portrait-zh.json', 'pose-zh.json', 'costume-zh.json', 'costume-anime-zh.json',
  'costume-gia-anime-zh.json', 'costume-shisei-zh.json',
]

export const isGalleryIndex = (pathname) => indexes.some(file => pathname === 'data/' + file)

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
  for (const file of indexes) {
    const data = JSON.parse(await readFile(join(root, 'data', file), 'utf8'))
    if (!Array.isArray(data) || !data.length ||
        !data.every(entry => entry && typeof entry.id === 'string' && typeof entry.缩略图 === 'string')) {
      throw new Error('图库索引损坏')
    }
  }
  return root
}

export function createGallery(profile, fetchArchive, { bundled, catalog = GALLERY_REVISION } = {}) {
  const builtIn = join(profile, 'gallery-' + GALLERY_REVISION.slice(0, 12))
  const pointer = join(profile, 'gallery-directory.json')
  const starterFlag = join(profile, 'gallery-starter.json')
  let root
  let managed
  let systemRoot
  let starter = false
  let state = { phase: 'missing', received: 0, total: 0 }
  const exists = (name) => stat(name).then(() => true, e => {
    if (e.code === 'ENOENT') return false
    throw e
  })
  let operation

  async function initialize() {
    let priorProblem = false
    const saved = await readFile(pointer, 'utf8').then(JSON.parse).catch(error => {
      if (error.code !== 'ENOENT') priorProblem = true
      return undefined
    })
    if (saved !== undefined) priorProblem = true
    if (saved?.format === 1 && typeof saved.path === 'string' && isAbsolute(saved.path) &&
        /^T8-Gallery-[A-Za-z0-9]+$/.test(basename(saved.path)) && ['starter', 'full'].includes(saved.mode)) {
      const found = await realpath(saved.path).then(async actual =>
        actual === saved.path && (await lstat(join(actual, 't8-gallery-manifest.json'))).isFile() ? actual : undefined
      ).catch(() => undefined)
      if (found) {
        root = saved.mode === 'full' ? await validateGallery(found).catch(() => undefined) : undefined
        if (root || saved.mode === 'starter') {
          managed = saved
          if (saved.catalog === catalog) systemRoot = found
          starter = !root
          state.phase = 'ready'
          return
        }
      }
      // A disconnected drive must never be treated as a deletion request.
      if (saved.mode === 'starter') starter = true
    }
    for (const candidate of [typeof saved === 'string' && saved, builtIn].filter(Boolean)) {
      root = await validateGallery(candidate).catch(() => undefined)
      if (root) {
        state.phase = 'ready'
        return
      }
      if (await exists(candidate).catch(() => true)) priorProblem = true
    }
    state.phase = priorProblem ? 'corrupt' : 'missing'
    starter ||= await readFile(starterFlag, 'utf8').then(value => value === 'true').catch(() => false)
  }

  async function useStarter() {
    if (operation) throw new Error('请等当前图库同步完成')
    if (root) return
    await mkdir(profile, { recursive: true })
    await writeFile(starterFlag, 'true', 'utf8')
    starter = true
  }

  async function useDirectory(directory) {
    if (operation) throw new Error('请等当前图库同步完成')
    const selected = await validateGallery(directory)
    await writeFile(pointer, JSON.stringify(selected), 'utf8')
    root = selected
    managed = systemRoot = undefined
    state.phase = 'ready'
  }

  async function download() {
    await mkdir(profile, { recursive: true })
    const stage = await mkdtemp(join(profile, 'gallery-download-'))
    let keepStage = false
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
      if (await exists(builtIn)) {
        // Preserve the invalid earlier download. The fully validated stage becomes
        // the selected gallery; never overwrite or delete a user's chosen directory.
        const selected = await validateGallery(stage)
        await writeFile(pointer, JSON.stringify(selected), 'utf8')
        root = selected
        keepStage = true
      } else {
        await rename(stage, builtIn)
        root = await validateGallery(builtIn)
      }
      state.phase = 'ready'
    } finally {
      if (!keepStage) await rm(stage, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined)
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

  function runStorage(task) {
    if (operation) throw new Error('已有图库操作正在进行，请稍候')
    operation = Promise.resolve().then(task).finally(() => { operation = undefined })
    return operation
  }

  function storageStatus() {
    const legacyOwned = root && dirname(root).toLowerCase() === profile.toLowerCase()
      && (basename(root) === basename(builtIn) || /^gallery-download-[A-Za-z0-9]+$/.test(basename(root)))
    return {
      path: root || systemRoot || null, mode: root ? 'full' : starter ? 'starter' : 'setup',
      bundled: !systemRoot, canCleanSource: Boolean(legacyOwned || managed && (systemRoot || root)),
    }
  }

  async function activate(stage, mode) {
    const nextRoot = mode === 'full' ? await validateGallery(stage) : undefined
    const record = { format: 1, path: stage, mode, catalog }
    await mkdir(profile, { recursive: true })
    const scratch = await mkdtemp(join(profile, 'gallery-pointer-'))
    const pending = join(scratch, 'pointer.json')
    try {
      await writeFile(pending, JSON.stringify(record), { flag: 'wx', flush: true })
      await rename(pending, pointer)
    } finally {
      await rm(pending, { force: true }).catch(() => {})
      await rmdir(scratch).catch(() => {})
    }
    managed = record
    systemRoot = stage
    root = nextRoot
    starter = !root
    state.phase = 'ready'
  }

  function move(parent) {
    return runStorage(async () => {
      if (!root && !starter) throw new Error('请先启用图库，或从备份导入')
      const before = storageStatus()
      const old = root || systemRoot
      const copiedSystem = Boolean(systemRoot)
      const stage = await makeStage(parent, [root, systemRoot, managed?.path, bundled])
      try {
        const manifest = await snapshot(stage, root, systemRoot || bundled, catalog)
        await activate(stage, manifest.mode)
        const cleanup = old && before.canCleanSource ? await removeVerifiedSource(old, manifest, copiedSystem) : undefined
        return { ...storageStatus(), oldPath: old || null, oldRemoved: !!cleanup?.removed, oldRetained: Boolean(old && !cleanup?.removed) }
      } finally {
        if (systemRoot !== stage) await discardStage(stage).catch(() => {})
      }
    })
  }

  function exportBackup(destination) {
    return runStorage(async () => {
      if (!root && !starter) throw new Error('请先启用图库')
      const stage = await makeStage(dirname(destination), [root, systemRoot, managed?.path, bundled])
      try {
        const manifest = await snapshot(stage, root, systemRoot || bundled, catalog)
        await saveArchive(stage, destination, manifest)
        return { path: destination, count: manifest.files.length }
      } finally { await discardStage(stage).catch(() => {}) }
    })
  }

  function importBackup(source, parent) {
    return runStorage(async () => {
      const stage = await makeStage(parent, [root, systemRoot, managed?.path, bundled])
      try {
        await extractArchive(source, stage)
        const manifest = await inspectSnapshot(stage, catalog)
        await activate(stage, manifest.mode)
        return { ...storageStatus(), count: manifest.files.length }
      } finally {
        if (systemRoot !== stage) await discardStage(stage).catch(() => {})
      }
    })
  }

  return {
    initialize, useDirectory, useStarter, sync,
    move, exportBackup, importBackup, storageStatus,
    get systemRoot() { return systemRoot },
    get root() { return root },
    get mode() { return root ? 'full' : starter ? 'starter' : 'setup' },
    get status() { return { ...state, starter: starter && !root } },
  }
}
