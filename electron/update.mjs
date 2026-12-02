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
  return Object.freeze({ version, asset: data.asset, size: data.size, sha256: data.sha256, notes: data.notes, ...(legacyWeb && { legacyWeb }) })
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

async function fileMatches(path, update) {
  try {
    const info = await lstat(path)
    if (!info.isFile() || info.size !== update.size) return false
    const hash = createHash('sha256')
    for await (const chunk of createReadStream(path)) hash.update(chunk)
    return hash.digest('hex') === update.sha256
  } catch { return false }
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

export async function runStartupUpdate({ fetcher, currentVersion, publicKey, directory, confirm, onProgress, offerRestart, prepareRestart, restart }) {
  const update = await checkPortableUpdate({ fetcher, currentVersion, publicKey })
  if (!update) return 'current'
  if (!(await confirm(update))) return 'declined'
  const executable = await downloadPortableUpdate({ fetcher, update, directory, onProgress })
  if (await offerRestart(update, executable)) {
    const release = prepareRestart ? await prepareRestart() : undefined
    if (release === false) return 'saved'
    let restarting = false
    try {
      if (!(await fileMatches(executable, update))) throw new Error('新版文件已变动，未启动')
      restarting = await restart(executable) !== false
      return restarting ? 'restarting' : 'saved'
    } finally {
      if (!restarting) release?.()
    }
  }
  return 'saved'
}
