import { createHash } from 'node:crypto'
import { constants, createReadStream, createWriteStream } from 'node:fs'
import { copyFile, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rmdir, rm, unlink, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { createGunzip } from 'node:zlib'
import { c as pack, x as unpack } from 'tar'

const manifestName = 't8-gallery-manifest.json'
const maxFiles = 100_000
const maxFile = 128 * 1024 ** 2
const maxTotal = 16 * 1024 ** 3
const maxTar = maxTotal + 256 * 1024 ** 2
const safePath = path => path.length < 512 && path.split('/').every(part =>
  part && !/^[.]+$|[\\:*?"<>|\x00-\x1f]|[. ]$|^(?:con|prn|aux|nul|(?:com|lpt)[1-9¹²³])(?:\.|$)/i.test(part))
const image = /\.(?:jpg|jpeg|png|webp|gif|avif)$/i
const areas = ['assets/system-poses', 'assets/system-costumes', 'assets/system-portraits']
export const isSystemGalleryAsset = path => safePath(path) && areas.some(area => path.startsWith(area + '/')) && image.test(path)
const upstream = path => safePath(path) && (
  path === 'og-cover.jpg' || /^(?:img|thumbs)\//.test(path) && image.test(path) ||
  /^data\/(?:portrait|pose|costume(?:-anime|-gia-anime|-shisei)?)\-zh\.json$/.test(path))
const allowed = path => isSystemGalleryAsset(path) || upstream(path)
const fold = path => path.normalize('NFC').toLowerCase()
const lowerOnWindows = path => process.platform === 'win32' ? path.toLowerCase() : path
const inside = (base, child) => {
  const a = lowerOnWindows(resolve(base))
  const b = lowerOnWindows(resolve(child))
  return a === b || b.startsWith(a.endsWith(sep) ? a : a + sep)
}
const absent = error => { if (error.code !== 'ENOENT') throw error }
export async function fileDigest(file) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}

async function* walk(base, path) {
  const file = join(base, path)
  const info = await lstat(file).catch(absent)
  if (!info || info.isSymbolicLink()) return
  if (info.isFile() && allowed(path)) {
    yield [path, file, info.size]
  } else if (info.isDirectory() && safePath(path)) {
    for (const name of await readdir(file)) yield* walk(base, path + '/' + name)
  }
}

async function* collect(full, system) {
  if (full) for (const dir of ['data', 'img', 'thumbs', 'og-cover.jpg']) yield* walk(full, dir)
  if (system) {
    const assets = await lstat(join(system, 'assets')).catch(absent)
    if (assets?.isDirectory() && !assets.isSymbolicLink()) {
      for (const dir of areas) yield* walk(system, dir)
    }
  }
}

function limits() {
  const names = new Set()
  const dirs = new Map()
  let total = 0
  return (name, size) => {
    const folded = fold(name)
    if (!(allowed(name) || name === manifestName) || names.has(folded) || dirs.has(folded) ||
        names.size >= maxFiles || !Number.isSafeInteger(size) || size < 0 || size > maxFile ||
        (total += size) > maxTotal) return false
    let path = name
    while (path.includes('/')) {
      path = path.slice(0, path.lastIndexOf('/'))
      const key = fold(path)
      if (names.has(key) || dirs.has(key) && dirs.get(key) !== path) return false
      dirs.set(key, path)
    }
    names.add(folded)
    return true
  }
}

export async function makeStage(parent, sources = []) {
  const actual = await realpath(parent)
  if (sources.some(root => root && inside(root, actual))) throw new Error('目标不能位于当前图库内')
  return mkdtemp(join(actual, 'T8-Gallery-'))
}

export async function discardStage(stage) {
  // Only call for fresh directories returned by makeStage, never a chosen parent or source.
  const actual = await realpath(stage)
  if (actual === stage && /^T8-Gallery-[A-Za-z0-9]+$/.test(relative(dirname(stage), stage))) {
    await rm(actual, { recursive: true, force: true, maxRetries: 3 })
  }
}

export async function snapshot(stage, full, system, catalog) {
  const files = []
  const check = limits()
  for await (const [name, source, size] of collect(full, system)) {
    if (!check(name, size)) throw new Error('图库包含冲突的文件名或超过备份大小限制')
    const target = join(stage, name)
    await mkdir(dirname(target), { recursive: true })
    await pipeline(createReadStream(source), createWriteStream(target, { flags: 'wx' }))
    const sha256 = await fileDigest(target)
    if ((await lstat(target)).size !== size || sha256 !== await fileDigest(source)) {
      throw new Error('图库复制校验失败：' + name)
    }
    files.push({ name, size, sha256 })
  }
  if (!files.length || !files.some(item => isSystemGalleryAsset(item.name))) throw new Error('未找到可备份的内置图库图片')
  const manifest = { format: 't8-gallery/1', catalog, mode: full ? 'full' : 'starter', files }
  await writeFile(join(stage, manifestName), JSON.stringify(manifest), { flag: 'wx' })
  return manifest
}

export async function inspectSnapshot(stage, catalog) {
  const manifest = JSON.parse(await readFile(join(stage, manifestName), 'utf8'))
  if (manifest?.format !== 't8-gallery/1' || manifest.catalog !== catalog ||
      !['full', 'starter'].includes(manifest.mode) || !Array.isArray(manifest.files) || !manifest.files.length) {
    throw new Error('不是当前版本兼容的 T8 图库备份')
  }
  const expected = new Map()
  const check = limits()
  for (const { name, size, sha256 } of manifest.files) {
    if (typeof name !== 'string' || !allowed(name) || !check(name, size) ||
        typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) throw new Error('备份清单无效')
    expected.set(name, { size, sha256 })
  }
  if (![...expected.keys()].some(isSystemGalleryAsset)) throw new Error('内置图库图片缺失')
  for await (const [name, file, size] of collect(stage, stage)) {
    const item = expected.get(name)
    if (!item || item.size !== size || item.sha256 !== await fileDigest(file)) throw new Error('备份文件校验失败：' + name)
    expected.delete(name)
  }
  if (expected.size) throw new Error('备份缺少 ' + expected.size + ' 个清单文件')
  return manifest
}

export async function saveArchive(stage, destination, manifest) {
  const tmp = join(stage, 'backup.tar.gz')
  await pack({ cwd: stage, file: tmp, gzip: true, portable: true, noDirRecurse: true, strict: true },
    [manifestName, ...manifest.files.map(item => item.name)])
  // Copy exclusively from a complete archive; never overwrite an existing backup.
  await copyFile(tmp, destination, constants.COPYFILE_EXCL)
  if ((await lstat(tmp)).size !== (await lstat(destination)).size ||
      await fileDigest(tmp) !== await fileDigest(destination)) {
    throw new Error('导出文件校验失败，请另存到其他位置')
  }
}

export async function extractArchive(source, stage) {
  const check = limits()
  let problem = false
  let received = 0
  if (!(await lstat(source)).isFile()) throw new Error('请选择一个图库备份文件')
  await pipeline(createReadStream(source), createGunzip(), new Transform({
    transform(chunk, _, done) {
      received += chunk.length
      done(received > maxTar ? new Error('备份解压大小超过限制') : null, chunk)
    },
  }), unpack({
    cwd: stage, strict: true, preservePaths: false, preserveOwner: false, noChmod: true,
    filter(name, entry) {
      if (problem || entry.type !== 'File' || !check(name, entry.size) ||
          name === manifestName && entry.size > 32 * 1024 ** 2) {
        problem = true
        return false
      }
      return true
    },
  }))
  if (problem) throw new Error('备份包含不支持或不安全的文件')
}

export async function removeVerifiedSource(root, manifest, includeSystem) {
  // The pointer has already switched. Never remove unfamiliar files or follow links.
  let remaining = 0
  const dirs = new Set()
  for (const { name, sha256 } of manifest.files) {
    if (!(upstream(name) || includeSystem && isSystemGalleryAsset(name))) continue
    const path = join(root, name)
    try {
      const actual = await realpath(path)
      if (!inside(root, actual) || lowerOnWindows(actual) !== lowerOnWindows(path) ||
          !(await lstat(path)).isFile() || await fileDigest(path) !== sha256) {
        remaining++
        continue
      }
      await unlink(path)
      for (let dir = dirname(path); dir !== root; dir = dirname(dir)) dirs.add(dir)
    } catch { remaining++ }
  }
  if (includeSystem) await unlink(join(root, manifestName)).catch(() => {})
  for (const dir of [...dirs].sort((a, b) => b.length - a.length)) await rmdir(dir).catch(() => {})
  const removed = await rmdir(root).then(() => true, () => false)
  return { removed, remaining }
}
