import { createHash, verify } from 'node:crypto'
import { constants, createReadStream, createWriteStream } from 'node:fs'
import { copyFile, link, lstat, mkdir, mkdtemp, unlink, rmdir } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'

export const UPDATE_REPO = 'T8mars/AI-Pose-Workbench-T8'
export const UPDATE_MANIFEST = 'windows-x64-update.json'
export const UPDATE_SIGNATURE = 'windows-x64-update.sig'
const latestUrl = 'https://api.github.com/repos/' + UPDATE_REPO + '/releases/latest'
const releaseFiles = 'https://github.com/' + UPDATE_REPO + '/releases/download/'
const redirectHosts = new Set(['github.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com', 'github-releases.githubusercontent.com'])
// Keep schema 1 compatible with published clients that fetch only the latest release.
export const maxPortableSize = 350 * 1024 * 1024
export const maxLegacyWebSize = 900 * 1024 * 1024

function versionParts(version) {
  if (typeof version !== 'string' || !/^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/.test(version)) return null
  return version.split('.').map(Number)
}

export function isNewerVersion(candidate, current) {
  const a = versionParts(candidate), b = versionParts(current)
  if (!a || !b) return false
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i]
  return false
}

export function portableAssetName(version) {
  if (!versionParts(version)) throw new Error('无效的版本号')
  return 'AI-Pose-Workbench-T8-' + version + '-win-x64.exe'
}

export function legacyWebAssetName(version) {
  if (!versionParts(version)) throw new Error('无效的版本号')
  return 'AI-Pose-Workbench-T8-' + version + '-legacy-web.tar.gz'
}

function assetUrl(version, name) {
  return releaseFiles + 'v' + version + '/' + name
}

async function get(fetcher, url, signal, redirect = false) {
  for (let hops = 0; hops < 5; hops++) {
    const response = await fetcher(url, { signal, credentials: 'omit', redirect: 'manual', cache: 'no-store',
      headers: { Accept: url === latestUrl ? 'application/vnd.github+json' : 'application/octet-stream',
        'User-Agent': 'AI-Pose-Workbench-T8' } })
    if (response.ok && response.body) return response
    const next = response.headers.get('location')
    await response.body?.cancel().catch(() => {})
    if (!redirect || ![301, 302, 303, 307, 308].includes(response.status) || !next) throw new Error('下载源返回 HTTP ' + response.status)
    const target = new URL(next, url)
    if (target.protocol !== 'https:' || target.username || target.password || target.port ||
        !redirectHosts.has(target.hostname) || (target.hostname === 'github.com' && !target.href.startsWith(releaseFiles))) {
      throw new Error('更新下载地址不受信任')
    }
    url = target.href
  }
  throw new Error('更新下载跳转次数过多')
}

async function boundedBody(response, limit) {
  let size = 0
  const chunks = []
  for await (const chunk of Readable.fromWeb(response.body)) {
    size += chunk.length
    if (size > limit) throw new Error('更新元数据超出允许大小')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

export function displayBytes(n) {
  const units = ['B', 'KiB', 'MiB', 'GiB']
  let u = 0
  while (n >= 1024 && u < units.length - 1) { n /= 1024; u++ }
  return Number(n.toFixed(2)) + ' ' + units[u]
}

export function validateDelivery(data, version) {
  if (!versionParts(version) || data?.kind !== 'split-v1' || !Array.isArray(data.parts) ||
      data.parts.length < 2 || data.parts.length > 96) throw new Error('更新分卷说明无效')
  const archive = 'T8-Pose-Workbench-' + version + '-win-x64.zip'
  function spec(bytes, digest, name) {
    if (!Number.isSafeInteger(bytes) || bytes <= 0 || bytes > 16 * 1024 ** 3 ||
        typeof digest !== 'string' || !/^[a-f0-9]{64}$/.test(digest)) throw new Error('更新分卷校验项无效')
    return Object.freeze({ size:bytes, sha256:digest, name })
  }
  const parts = data.parts.map((part,i) => spec(part?.bytes, part?.sha256, archive + '.' + String(i+1).padStart(3,'0')))
  if (parts.reduce((n,p)=>n+p.size,0) !== data.archiveBytes) throw new Error('更新分卷总量不符')
  return Object.freeze({ archive:spec(data.archiveBytes, data.archiveSha, archive),
    final:spec(data.exeBytes, data.exeSha, portableAssetName(version)), parts:Object.freeze(parts) })
}

export function volumeNotice(bootstrapSize, delivery) {
  return '分卷更新：' + displayBytes(bootstrapSize) + ' 只是引导器，另有 ' + delivery.parts.length +
    ' 卷共 ' + displayBytes(delivery.archive.size) + '。重组校验后才能启动新版，旧版保留。'
}

export function verifyManifest(content, signature, publicKey, version) {
  const encoded = signature.toString('ascii').trim()
  if (!/^[A-Za-z0-9+/]{86}==$/.test(encoded) ||
      !verify(null, content, publicKey, Buffer.from(encoded, 'base64'))) throw new Error('更新签名校验失败')
  const data = JSON.parse(content.toString('utf8'))
  if (data.schema !== 1 || data.repository !== UPDATE_REPO || data.version !== version ||
      data.platform !== 'win32' || data.arch !== 'x64' || data.asset !== portableAssetName(version) ||
      typeof data.notes !== 'string' || !data.notes.trim() || data.notes.length > 6000 ||
      !Number.isSafeInteger(data.size) || data.size <= 0 || data.size > maxPortableSize ||
      typeof data.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(data.sha256)) throw new Error('更新清单与版本不匹配')
  let legacyWeb
  if (data.legacyWeb !== undefined) {
    const web = data.legacyWeb
    if (!web || web.schema !== 1 || web.asset !== legacyWebAssetName(version) ||
        !Number.isSafeInteger(web.size) || web.size <= 0 || web.size > maxLegacyWebSize ||
        typeof web.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(web.sha256)) throw new Error('网页更新清单与版本不匹配')
    legacyWeb = Object.freeze({ asset: web.asset, size: web.size, sha256: web.sha256 })
  }
  const delivery = data.delivery === undefined ? undefined : validateDelivery(data.delivery,version)
  return Object.freeze({ version, asset: data.asset, size: data.size, sha256: data.sha256, notes: data.notes,
    ...(legacyWeb && { legacyWeb }), ...(delivery && { delivery }) })
}

export async function checkPortableUpdate({ fetcher, currentVersion, publicKey }) {
  const signal = AbortSignal.timeout(14_000)
  const latest = JSON.parse((await boundedBody(await get(fetcher, latestUrl, signal), 256 * 1024)).toString('utf8'))
  const version = /^v(\d+\.\d+\.\d+)$/.exec(latest.tag_name)?.[1]
  if (latest.draft || latest.prerelease || !isNewerVersion(version, currentVersion)) return null
  const [content, signature] = await Promise.all([
    get(fetcher, assetUrl(version, UPDATE_MANIFEST), signal, true).then(r => boundedBody(r, 16 * 1024)),
    get(fetcher, assetUrl(version, UPDATE_SIGNATURE), signal, true).then(r => boundedBody(r, 256)),
  ])
  return verifyManifest(content, signature, publicKey, version)
}

export async function fileMatches(path, update) {
  try {
    const info = await lstat(path)
    if (!info.isFile() || info.size !== update.size) return false
    const hash = createHash('sha256')
    for await (const chunk of createReadStream(path)) hash.update(chunk)
    return hash.digest('hex') === update.sha256
  } catch { return false }
}

async function pathInfo(path) {
  try { return await lstat(path) } catch (e) { if (e.code !== 'ENOENT') throw e }
}

export class UpdateCacheError extends Error {}

/** Only the signed, version-specific paths. Never count an unverified file as cached. */
export async function inspectVolumes(update, directory, cacheRoot) {
  const { delivery } = update
  if (!delivery || !cacheRoot) throw new Error('缺少分卷更新配置')
  const cache = join(cacheRoot, 'v' + update.version)
  for (const path of [cacheRoot, cache]) {
    const entry = await pathInfo(path)
    if (entry && !entry.isDirectory()) throw new UpdateCacheError('不可使用链接或文件作为更新目录')
  }
  const path = join(cache, delivery.final.name)
  if (await fileMatches(path, delivery.final)) {
    return {cache, path, ready:true, remaining:0, scratch:0, bootstrap:0, verified:0 }
  }
  if (await pathInfo(path)) throw new UpdateCacheError('同名新版程序校验不符，已保留原文件：' + path)
  let remaining = 0, verified = 0
  for (const part of delivery.parts) {
    const local = join(directory, part.name)
    const stored = join(cache, part.name)
    const source = await pathInfo(local) ? local : stored
    if (!(await pathInfo(source))) remaining += part.size
    else if (await fileMatches(source,part)) verified++
    else throw new UpdateCacheError('分卷 ' + part.name.slice(-3) + ' 校验失败，请先移走损坏的分卷：' + source)
  }
  const bootstrap = await fileMatches(join(directory,update.asset),update) ? 0 : update.size
  return { cache, path, ready:false, remaining, bootstrap, verified,
    scratch:remaining+delivery.archive.size+delivery.final.size }
}

export function downloadDescription(update, plan) {
  if (!plan) return update.notes + '\n\n本次下载文件 ' + displayBytes(update.size) + '。如有后续分卷，以分卷提示为准。旧版会保留。'
  const first = volumeNotice(update.size, update.delivery)
  const notes = update.notes.startsWith(first) ? update.notes.slice(first.length).trim() : update.notes
  return '还需下载 ' + displayBytes(plan.remaining + plan.bootstrap) + '（引导器 ' +
    (plan.bootstrap ? displayBytes(plan.bootstrap) : '已验证') + '，剩余分卷 ' + displayBytes(plan.remaining) + '）。' +
    '\n已验证 ' + plan.verified + '/' + update.delivery.parts.length + ' 卷。更新盘还需约 ' +
    displayBytes(plan.scratch) + '，含临时重组文件。旧版会保留。\n\n' + notes
}

export async function downloadPortableUpdate(options) {
  if (portableAssetName(options.update.version) !== options.update.asset) throw new Error('无效的更新文件名')
  return downloadVerified(options)
}

export async function downloadLegacyWebUpdate(options) {
  const { update } = options
  if (!update.legacyWeb || legacyWebAssetName(update.version) !== update.legacyWeb.asset) throw new Error('无效的网页更新文件名')
  return downloadVerified({ ...options, update: { ...update.legacyWeb, version: update.version } })
}

async function downloadVerified({ fetcher, update, directory, onProgress = () => {} }) {
  await mkdir(directory, { recursive: true })
  const dest = join(directory, update.asset)
  if (await fileMatches(dest, update)) return dest
  // Keep a possibly user-owned file rather than overwriting it.
  if (await lstat(dest).then(() => true, error => { if (error.code === 'ENOENT') return false; throw error })) {
    throw new Error('更新目录已有同名文件且校验不一致，请先处理该文件')
  }
  const stage = await mkdtemp(join(directory, '.t8-update-'))
  const part = join(stage, 'download.part')
  try {
    const response = await get(fetcher, assetUrl(update.version, update.asset), AbortSignal.timeout(15 * 60_000), true)
    let received = 0
    const hash = createHash('sha256')
    const verifyStream = new Transform({ transform(chunk, _enc, done) {
      received += chunk.length
      if (received > update.size) return done(new Error('更新文件大小不符'))
      hash.update(chunk)
      onProgress(received / update.size)
      done(null, chunk)
    } })
    await pipeline(Readable.fromWeb(response.body), verifyStream, createWriteStream(part, { flags: 'wx' }))
    if (received !== update.size || hash.digest('hex') !== update.sha256) throw new Error('更新文件完整性校验失败')
    try {
      await link(part, dest)
    } catch (error) {
      if (!['ENOTSUP', 'EOPNOTSUPP', 'EPERM', 'EXDEV', 'ENOSYS', 'EINVAL'].includes(error.code)) throw error
      // Filesystems such as exFAT may not implement hard links; still refuse any overwrite.
      await copyFile(part, dest, constants.COPYFILE_EXCL)
      if (!(await fileMatches(dest, update))) throw new Error('更新文件写入校验失败')
    }
    return dest
  } finally {
    await unlink(part).catch(() => {})
    await rmdir(stage).catch(() => {})
  }
}

export async function runStartupUpdate({ fetcher, currentVersion, publicKey, directory, confirm, onProgress, offerRestart, prepareRestart, restart,
  cacheRoot, prepareVolumes, onStatus = () => {} }) {
  const update = await checkPortableUpdate({ fetcher, currentVersion, publicKey })
  if (!update) return 'current'
  const plan = update.delivery ? await inspectVolumes(update, directory, cacheRoot) : undefined
  let executable = plan?.path
  if (!plan?.ready) {
    if (!(await confirm(update, plan))) return 'declined'
    onStatus('downloading', update.version)
    const asset = await downloadPortableUpdate({ fetcher, update, directory, onProgress })
    if (plan) {
      if (!prepareVolumes || !(await fileMatches(asset, update))) throw new Error('更新引导器校验失败')
      onStatus('preparing', update.version)
      // Keep this process open. Never launch the bridge as the new workbench.
      if (await prepareVolumes(asset, plan) === false) return 'cancelled'
      if (!(await fileMatches(executable, update.delivery.final))) throw new Error('重组后新版程序校验失败')
    } else executable = asset
  }
  const expected = update.delivery?.final ?? update
  onStatus('ready',update.version,executable,expected)
  if (await offerRestart(update, executable, !!plan?.ready)) {
    const release = prepareRestart ? await prepareRestart() : undefined
    if (release === false) return 'saved'
    let restarting = false
    try {
      if (!(await fileMatches(executable, expected))) throw new Error('新版文件已变动，未启动')
      restarting = await restart(executable) !== false
      return restarting ? 'restarting' : 'saved'
    } finally {
      if (!restarting) release?.()
    }
  }
  return 'saved'
}
