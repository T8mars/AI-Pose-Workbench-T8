import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, readFile, readdir, realpath, writeFile } from 'node:fs/promises'
import { isAbsolute, relative, resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'

const hex = /^[a-f0-9]{64}$/
export const PUBLIC_ID_SCAN = 'ascii-utf16le-utf16be-v1'
// A public note never authorizes shipping the associated assets. The first
// collections also have WebP pairs; later releases are original PNG sets.
const webpRanges = ['501-600', '1201-1300', '1301-1400', '1401-1500', '1501-1600', '1601-1700']
const pngRanges = Array.from({ length: 20 }, (_, i) => (1701 + 100 * i) + '-' + (1800 + 100 * i))
const expectedRanges = [...webpRanges, ...pngRanges]
const textFile = /\.(?:c?js|mjs|json|map|csv|svg|html?|te?xt|md|css|ya?ml|xml)$/i
const opaqueArchive = /\.(?:zip|7z|rar|tar(?:\.gz)?|tgz|asar|cab|gz|zst|bz2|xz|wim|exe|msi)(?:\.\d+)?$/i

export async function sha256(path) {
  const hash = createHash('sha256')
  for await (const bytes of createReadStream(path)) hash.update(bytes)
  return hash.digest('hex')
}

async function readRegistry(registryFile) {
  const path = registryFile || process.env.T8_FAN_DENY_REGISTRY
  if (!path) throw new Error('Public packaging requires an external T8_FAN_DENY_REGISTRY.')
  const real = await realpath(path)
  const info = await lstat(real)
  if (!info.isFile() || info.size > 2 * 1024 * 1024) throw new Error('Invalid public guard registry.')
  const bytes = await readFile(real)
  const registry = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''))
  if (registry.project !== 'T8' || !Array.isArray(registry.excludedPacks)) throw new Error('Invalid public guard registry.')
  const ranges = new Set()
  const denied = new Set()
  for (const pack of registry.excludedPacks) {
    const range = Array.isArray(pack.idRange) && pack.idRange.length === 2 && pack.idRange.every(Number.isSafeInteger) ? pack.idRange.join('-') : ''
    const pngOnly = pngRanges.includes(range)
    // Only explicitly listed PNG ranges can use one digest per outfit.
    // Downgrading a range with an import archive would omit its thumbnails.
    if (!range || ranges.has(range) || pack.idRange[0] > pack.idRange[1] ||
        pngOnly !== (pack.sourceFormat === 'png-original') ||
        (pngOnly && !hex.test(pack.archiveSHA256)) ||
        !Array.isArray(pack.mediaSHA256Deny) || pack.mediaSHA256Deny.some(value => !hex.test(value)) ||
        new Set(pack.mediaSHA256Deny).size < (pngOnly ? 1 : 2) * (pack.idRange[1] - pack.idRange[0] + 1)) {
      throw new Error('Invalid or incomplete public guard coverage.')
    }
    ranges.add(range)
    for (const value of pack.mediaSHA256Deny) denied.add(value)
  }
  if (!expectedRanges.every(range => ranges.has(range))) throw new Error('Missing required supporter packs in public guard registry.')
  return { real, registrySHA256: createHash('sha256').update(bytes).digest('hex'), ranges: registry.excludedPacks.map(pack => pack.idRange), denied }
}

function within(parent, file) {
  const path = relative(parent, file)
  return path === '' || (!isAbsolute(path) && !/^\.\.(?:[/\\]|$)/.test(path))
}

export async function scanPublicPayload({ root, index, registryFile } = {}) {
  const data = await readRegistry(registryFile)
  const base = await realpath(root)
  if (within(base, data.real)) throw new Error('Public packaging requires the registry to stay outside the payload.')
  const matcher = /(?:^|[^a-z0-9])T8-OUTFIT-R2-(\d{3,5})(?!\d)/gi
  function assertIds(value, label, until = value.length) {
    for (const match of value.matchAll(matcher)) {
      if (match.index + match[0].length > until) continue
      const id = Number(match[1])
      if (data.ranges.some(([lo, hi]) => id >= lo && id <= hi)) throw new Error('Supporter-only ID in public payload: ' + label)
    }
  }
  let files = 0
  let bytes = 0
  async function inspect(path, label) {
    assertIds(label, label)
    if (opaqueArchive.test(label)) throw new Error('Opaque archive in public payload: ' + label)
    const digest = createHash('sha256')
    const scanText = textFile.test(label)
    let first = true
    // IDs are ASCII but Windows tooling can serialize them in either UTF-16
    // byte order (with or without a BOM). Keep separate stream tails.
    const scans = scanText ? [
      { tail: '', feed: b => b.toString('latin1'), finish: () => '' },
      ...['utf-16le', 'utf-16be'].map(encoding => {
        const decoder = new TextDecoder(encoding)
        return { tail: '', feed: b => decoder.decode(b, { stream: true }), finish: () => decoder.decode() }
      }),
    ] : []
    for await (const block of createReadStream(path)) {
      if (first) {
        first = false
        const magic = block.subarray(0, 8).toString('hex')
        // Reject even a renamed opaque nested archive; a hash scan cannot see its members.
        if (/^(?:504b(?:0304|0506|0708)|377abcaf271c|52617221|1f8b08|4d534346|fd377a585a00)/.test(magic)) {
          throw new Error('Opaque archive in public payload: ' + label)
        }
      }
      bytes += block.length
      digest.update(block)
      for (const scan of scans) {
        const value = scan.tail + scan.feed(block)
        // Defer the suffix to the next chunk to avoid partial-ID false positives.
        assertIds(value, label, Math.max(0, value.length - 32))
        scan.tail = value.slice(-64)
      }
    }
    for (const scan of scans) assertIds(scan.tail + scan.finish(), label)
    if (data.denied.has(digest.digest('hex'))) throw new Error('Supporter-only SHA-256 in public payload: ' + label)
    files++
  }
  async function walk(path, prefix = '') {
    for (const item of await readdir(path, { withFileTypes: true })) {
      const label = prefix + item.name
      const full = join(path, item.name)
      if (item.isDirectory()) {
        assertIds(label, label)
        if ((await realpath(full)) !== full) throw new Error('Linked directory in public payload: ' + label)
        await walk(full, label + '/')
      } else if (item.isFile()) await inspect(full, label)
      else throw new Error('Non-regular entry in public payload: ' + label)
    }
  }
  if (index) {
    const source = await realpath(index)
    await inspect(source, 'maintainedAssets.json')
  }
  await walk(base)
  if (files <= (index ? 1 : 0)) throw new Error('Empty public payload.')
  return { schema: 1, idScan: PUBLIC_ID_SCAN, registrySHA256: data.registrySHA256, ranges: data.ranges.length, denyHashes: data.denied.size, files, bytes, idMatches: 0, hashMatches: 0 }
}

export async function writePublicArtifactGuard(artifact, guard) {
  if (guard?.idScan !== PUBLIC_ID_SCAN) throw new Error('Public payload must be rescanned with the current ID scanner.')
  const { size } = await lstat(artifact)
  const verified = { ...guard, artifactBytes: size, artifactSHA256: await sha256(artifact) }
  await writeFile(artifact + '.public-scan.json', JSON.stringify(verified, null, 2) + '\n')
  return verified
}

export async function requirePublicArtifactGuard(artifact, registryFile) {
  const receipt = JSON.parse((await readFile(artifact + '.public-scan.json', 'utf8')).replace(/^\uFEFF/, ''))
  const registry = await readRegistry(registryFile)
  const info = await lstat(artifact)
  if (receipt.schema !== 1 || receipt.idScan !== PUBLIC_ID_SCAN || receipt.registrySHA256 !== registry.registrySHA256 ||
      receipt.idMatches !== 0 || receipt.hashMatches !== 0 || receipt.ranges !== registry.ranges.length ||
      receipt.denyHashes !== registry.denied.size || !Number.isSafeInteger(receipt.files) || receipt.files < 1 ||
      !info.isFile() || info.size !== receipt.artifactBytes || receipt.artifactSHA256 !== await sha256(artifact)) {
    throw new Error('Portable bytes do not match a current clean public scan.')
  }
  return receipt
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [root, index] = process.argv.slice(2)
  if (!root) throw new Error('Usage: node scripts/public-release-guard.mjs <payload-root> [system-index]')
  console.log(JSON.stringify(await scanPublicPayload({ root, index })))
}
