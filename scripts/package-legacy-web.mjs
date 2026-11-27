import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, readdir, readFile, rename, stat, unlink } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { c as createTar } from 'tar'
import { legacyWebAssetName, maxLegacyWebSize } from '../electron/update.mjs'
import { legacyWebPath } from '../server/legacyWebUpdate.mjs'

export async function packageLegacyWeb({ dist, output, version }) {
  const asset = legacyWebAssetName(version)
  const built = JSON.parse(await readFile(join(dist, 't8-build.json'), 'utf8'))
  if (built.version !== version) throw new Error('Build version must match update version')
  const files = []
  const seen = new Set()
  async function walk(dir, prefix = '') {
    for (const item of await readdir(dir, { withFileTypes: true })) {
      const rel = prefix + item.name
      if (item.isDirectory() && (rel === 'assets' || rel.startsWith('assets/'))) {
        await walk(join(dir, item.name), rel + '/')
      } else if (item.isFile() && legacyWebPath(rel) && !seen.has(rel.toLowerCase())) {
        seen.add(rel.toLowerCase())
        files.push(rel)
      } else throw new Error('Unsupported entry in browser build: ' + rel)
    }
  }
  await walk(dist)
  if (!files.includes('index.html') || files.length < 3) throw new Error('No complete browser build to package')
  await mkdir(output, { recursive: true })
  const temporary = join(output, asset + '.' + randomUUID() + '.part')
  try {
    await createTar({ cwd: resolve(dist), file: temporary, gzip: { level: 4 },
      portable: true, noDirRecurse: true, mtime: new Date(0), strict: true }, files.sort())
    const { size } = await stat(temporary)
    if (size <= 0 || size > maxLegacyWebSize) throw new Error('Browser build size is outside the update limit')
    const hash = createHash('sha256')
    for await (const chunk of createReadStream(temporary)) hash.update(chunk)
    await rename(temporary, join(output, asset))
    return { schema: 1, asset, size, sha256: hash.digest('hex') }
  } finally {
    await unlink(temporary).catch(() => {})
  }
}
