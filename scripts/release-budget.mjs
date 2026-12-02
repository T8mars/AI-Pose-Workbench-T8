import { lstat, readFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { legacyWebAssetName, maxLegacyWebSize, maxPortableSize, portableAssetName } from '../electron/update.mjs'

const limits = { portable: maxPortableSize, legacyWeb: maxLegacyWebSize }
const mib = 1024 ** 2
const warn = 16 * mib

export function artifactBudget(kind, size) {
  if (!Object.hasOwn(limits, kind) || !Number.isSafeInteger(size) || size <= 0) throw new Error('Invalid update artifact size')
  const limit = limits[kind]
  if (size > limit) throw new Error(kind + ' exceeds the previous updater limit by ' + (size - limit) +
    ' bytes. Do not sign or publish; rebuild a smaller compatible artifact first.')
  return { kind, size, limit, remaining: limit - size, lowHeadroom: limit - size < warn }
}

export function formatBudget({ kind, size, limit, remaining, lowHeadroom }) {
  return kind + ': ' + size + ' / ' + limit + ' bytes, ' + (remaining / mib).toFixed(2) + ' MiB spare' +
    (lowHeadroom ? ' (low headroom)' : '')
}

async function main() {
  const version = JSON.parse(await readFile('package.json', 'utf8')).version
  const portable = await lstat(join('release', portableAssetName(version)))
  if (!portable.isFile() || portable.isSymbolicLink()) throw new Error('Expected the final Windows portable EXE')
  const report = [artifactBudget('portable', portable.size)]
  try {
    const web = await lstat(join('release', legacyWebAssetName(version)))
    if (!web.isFile() || web.isSymbolicLink()) throw new Error('Expected the final legacy browser artifact')
    report.push(artifactBudget('legacyWeb', web.size))
  } catch (error) {
    if (error.code !== 'ENOENT' || process.argv.includes('--all')) throw error
  }
  for (const row of report) console.log(formatBudget(row))
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main().catch(error => { console.error(error.message); process.exitCode = 1 })
}
