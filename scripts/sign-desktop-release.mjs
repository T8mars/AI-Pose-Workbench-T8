import { createHash, createPrivateKey, createPublicKey, sign } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { UPDATE_MANIFEST, UPDATE_REPO, UPDATE_SIGNATURE, portableAssetName, verifyManifest } from '../electron/update.mjs'
import { UPDATE_PUBLIC_KEY } from '../electron/update-trust.mjs'
import { packageLegacyWeb } from './package-legacy-web.mjs'
import { releaseDelivery } from './volume-manifest.mjs'
import { artifactBudget, formatBudget } from './release-budget.mjs'

const keyFile = process.env.T8_DESKTOP_SIGNING_KEY_FILE
if (!keyFile) throw new Error('Set T8_DESKTOP_SIGNING_KEY_FILE to the private key file (outside the repository).')
const key = createPrivateKey(await readFile(keyFile))
if (createPublicKey(key).export({ type: 'spki', format: 'pem' }) !== UPDATE_PUBLIC_KEY) {
  throw new Error('Desktop signing key does not match the public key embedded in the app')
}
const manifest = JSON.parse(await readFile('package.json', 'utf8'))
const { version } = manifest
// When using split delivery, sign the small pinned-volume bootstrap, never mislabel
// the assembled large portable EXE as a file old updaters can download directly.
const dir = process.env.T8_UPDATE_ASSET_DIR || 'release'
const asset = portableAssetName(version)
const executable = join(dir, asset)
const info = await stat(executable)
if (!info.isFile()) throw new Error('Expected the portable build from this version')
console.log(formatBudget(artifactBudget('portable', info.size)))
const hash = createHash('sha256')
for await (const chunk of createReadStream(executable)) hash.update(chunk)
const release = await releaseDelivery(dir,version,(await readFile('release-notes/' + version + '.md','utf8')).trim())
const dist = process.env.T8_RELEASE_DIST || 'dist'
const buildInfo = JSON.parse(await readFile(join(dist, 't8-build.json'), 'utf8'))
if (buildInfo.version !== version) throw new Error('The legacy Web bundle must contain the current app version')
const legacyWeb = await packageLegacyWeb({ dist, output: dir, version })
console.log(formatBudget(artifactBudget('legacyWeb', legacyWeb.size)))
const content = Buffer.from(JSON.stringify({ schema: 1, repository: UPDATE_REPO, version, platform: 'win32', arch: 'x64',
  asset, size: info.size, sha256: hash.digest('hex'), ...release, legacyWeb }, null, 2) + '\n')
if (content.length > 16 * 1024) throw new Error('Update manifest exceeds legacy client limit (16 KiB)')
const signature = Buffer.from(sign(null, content, key).toString('base64') + '\n')
const verified = verifyManifest(content, signature, UPDATE_PUBLIC_KEY, version)
await writeFile(join(dir, UPDATE_MANIFEST), content)
await writeFile(join(dir, UPDATE_SIGNATURE), signature)
await writeFile(join(dir, asset + '.sha256'), verified.sha256 + '  ' + asset + '\n')
console.log(version + ' manifest signed; portable SHA-256 ' + verified.sha256)
console.log('Attach browser update bundle: ' + verified.legacyWeb.asset + ' SHA-256 ' + verified.legacyWeb.sha256)
