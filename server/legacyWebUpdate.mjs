import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { mkdtemp, rename } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { t as listTar, x as extractTar } from 'tar'
import { isNewerVersion } from '../electron/update.mjs'

const STORE = '.t8-web-updates'
const CURRENT = 'active.json'
const PENDING = 'pending.json'
const READY = 'ready.json'
const FOLDER = /^web-(?:0|[1-9]\d{0,5})(?:\.(?:0|[1-9]\d{0,5})){2}-[a-f0-9-]{36}$/
const isFile = p => lstatSync(p, { throwIfNoEntry: false })?.isFile() === true
const storePath = root => join(resolve(root), STORE)

export function legacyWebPath(name) {
  return name === 'index.html' || name === 't8-build.json' ||
    (typeof name === 'string' && name.startsWith('assets/') && name.length <= 220 &&
      /\.(?:m?js|css|png|jpe?g|webp|svg|woff2?|gif|avif|ico|json)$/i.test(name) &&
      name.split('/').every(p => /^[a-z0-9][a-z0-9_@.-]*$/i.test(p) && !p.endsWith('.') &&
        !/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(p)))
}

function actualChild(root, dir) {
  return lstatSync(dir, { throwIfNoEntry: false })?.isDirectory() &&
    resolve(realpathSync(dir)) === resolve(dir) && resolve(realpathSync(root)) === resolve(root)
}

function validBuild(directory, expected) {
  try {
    if (!isFile(join(directory, 'index.html')) || !isFile(join(directory, 't8-build.json'))) return false
    if (JSON.parse(readFileSync(join(directory, 't8-build.json'), 'utf8')).version !== expected) return false
    const html = readFileSync(join(directory, 'index.html'), 'utf8')
    const entry = /<script\b[^>]*\bsrc="\/(assets\/index-[a-z0-9_-]+\.js)"[^>]*>/i.exec(html)?.[1]
    return Boolean(entry && isFile(join(directory, ...entry.split('/'))))
  } catch { return false }
}

function selection(root, marker) {
  try {
    const store = storePath(root)
    if (!actualChild(root, store) || !isFile(join(store, marker))) return
    const data = JSON.parse(readFileSync(join(store, marker), 'utf8'))
    if (!FOLDER.test(data.folder) || !data.folder.startsWith('web-' + data.version + '-')) return
    const dir = join(store, data.folder)
    if (actualChild(store, dir) && validBuild(dir, data.version)) return { ...data, dir }
  } catch { /* A broken pointer must not prevent opening the previous installation. */ }
}

function putPointer(store, name, data) {
  const temporary = join(store, randomUUID() + '.tmp')
  try {
    writeFileSync(temporary, JSON.stringify({ version: data.version, folder: data.folder, ...(data.bundleSha256 && { bundleSha256: data.bundleSha256 }) }), { flag: 'wx' })
    renameSync(temporary, join(store, name))
  } finally {
    try { unlinkSync(temporary) } catch {}
  }
}

// Claim the approved attempt before binding. If the process never listens,
// the previous active pointer remains intact for the following launcher start.
export function chooseLegacyPreview(root) {
  let builtIn
  try { builtIn = JSON.parse(readFileSync(join(root, 'dist', 't8-build.json'), 'utf8')).version } catch {}
  const eligible = p => p && (!builtIn || isNewerVersion(p.version, builtIn))
  const active = selection(root, CURRENT)
  const current = eligible(active) ? active : undefined
  const pending = selection(root, PENDING)
  if (!eligible(pending) || (current && !isNewerVersion(pending.version, current.version))) return current
  try {
    const store = storePath(root)
    const attempt = randomUUID() + '.attempt'
    renameSync(join(store, PENDING), join(store, attempt))
    return { ...pending, attempt }
  } catch { return current }
}

export function confirmLegacyPreview(root, preview) {
  if (!preview?.attempt) return
  const store = storePath(root)
  if (!validBuild(preview.dir, preview.version)) throw new Error('安装后的页面校验失败')
  putPointer(store, CURRENT, preview)
  unlinkSync(join(store, preview.attempt))
}

export function readyLegacyWeb(root, update) {
  const ready = selection(root, READY)
  if (ready?.version !== update.version || ready?.bundleSha256 !== update.legacyWeb?.sha256) return
  return { version: ready.version, folder: ready.folder }
}

export async function stageLegacyWeb(root, update, archive) {
  const bundle = update.legacyWeb
  if (!bundle) throw new Error('发行版没有旧启动器的网页更新包')
  const input = lstatSync(archive)
  if (!input.isFile() || input.size !== bundle.size) throw new Error('网页更新包大小不符')
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(archive)) hash.update(chunk)
  if (hash.digest('hex') !== bundle.sha256) throw new Error('网页更新包校验失败')
  const store = storePath(root)
  mkdirSync(store, { recursive: true })
  if (!actualChild(root, store)) throw new Error('更新目录无效')
  const workspace = await mkdtemp(join(store, 'staging-'))
  const names = new Set()
  const seen = new Set()
  let entryBytes = 0
  let invalid = false
  await listTar({ file: archive, strict: true, onReadEntry(entry) {
    const key = entry.path.toLowerCase()
    if (entry.type !== 'File' || !legacyWebPath(entry.path) || seen.has(key) ||
        !Number.isSafeInteger(entry.size) || entry.size < 0 || entry.size > 128 * 1024 * 1024 ||
        entryBytes + entry.size > 1536 * 1024 * 1024 || seen.size >= 18000) {
      invalid = true
      return
    }
    entryBytes += entry.size
    names.add(entry.path)
    seen.add(key)
  } })
  if (invalid || !names.has('index.html') || !names.has('t8-build.json')) throw new Error('网页更新包文件清单无效')
  await extractTar({ file: archive, cwd: workspace, strict: true, preservePaths: false,
    filter: (p, entry) => names.has(p) && entry.type === 'File' && legacyWebPath(p) })
  if (!validBuild(workspace, update.version)) throw new Error('网页构建与已签版本不一致')
  const folder = 'web-' + update.version + '-' + randomUUID()
  await rename(workspace, join(store, folder))
  const staged = { version: update.version, folder }
  putPointer(store, READY, { ...staged, bundleSha256: bundle.sha256 })
  return staged
}

export async function activateLegacyWeb(root, expectedCurrent, candidate, restart) {
  if (!FOLDER.test(candidate?.folder) || !candidate.folder.startsWith('web-' + candidate.version + '-') ||
      !isNewerVersion(candidate.version, expectedCurrent)) throw new Error('已下载的版本不能启用')
  const store = storePath(root)
  const target = join(store, candidate.folder)
  if (!actualChild(root, store) || !actualChild(store, target) || !validBuild(target, candidate.version)) {
    throw new Error('已下载的构建未通过启用校验')
  }
  if (existsSync(join(store, PENDING))) throw new Error('已有更新在等待重启')
  putPointer(store, PENDING, candidate)
  const cancel = () => {
    try {
      const path = join(store, PENDING)
      const marker = JSON.parse(readFileSync(path, 'utf8'))
      if (marker.folder === candidate.folder && marker.version === candidate.version) unlinkSync(path)
    } catch {}
  }
  try { await restart(); return cancel } catch (error) { cancel(); throw error }
}
