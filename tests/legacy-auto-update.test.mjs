import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { mkdtemp, mkdir, readFile, rm, writeFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { legacyWebAssetName, portableAssetName, UPDATE_REPO } from '../electron/update.mjs'
import { writePublicGuardFixture } from './public-release-guard-fixture.mjs'
import { packageLegacyWeb } from '../scripts/package-legacy-web.mjs'
import { legacyUpdateControl } from '../server/legacyUpdate.mjs'
import { activateLegacyWeb, chooseLegacyPreview, confirmLegacyPreview, readyLegacyWeb, stageLegacyWeb, legacyWebPath } from '../server/legacyWebUpdate.mjs'

const { publicKey, privateKey } = generateKeyPairSync('ed25519')
const currentVersion = '2.2.2'
const version = '2.2.3'
const token = 'a'.repeat(64)
const origin = 'http://127.0.0.1:4173'
const digest = body => createHash('sha256').update(body).digest('hex')

async function build(dir, label) {
  await mkdir(join(dir, 'assets'), { recursive: true })
  await writeFile(join(dir, 't8-build.json'), JSON.stringify({ version: label }))
  await writeFile(join(dir, 'index.html'), '<script type="module" src="/assets/index-smoke.js"></script>')
  await writeFile(join(dir, 'assets/index-smoke.js'), 'globalThis.buildLabel = ' + JSON.stringify(label))
}

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 't8-legacy-update-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const dist = join(root, 'candidate')
  const out = join(root, 'release')
  await build(join(root, 'dist'), currentVersion)
  await build(dist, version)
  await writeFile(join(root, 'user-data.json'), '{"fixture":"keep"}')
  const registryFile = await writePublicGuardFixture(join(root, "registry.json"))
  const bundle = await packageLegacyWeb({ dist, output: out, version, registryFile })
  const archive = join(out, bundle.asset)
  return { root, archive, bundle, update: { version, legacyWeb: bundle } }
}

function transport(bundle, bytes, { damaged, omitWeb } = {}) {
  const asset = portableAssetName(version)
  const info = { schema: 1, repository: UPDATE_REPO, version, platform: 'win32', arch: 'x64', size: 1,
    asset, sha256: digest('e'), notes: 'Signed fixture notes', ...(omitWeb ? {} : { legacyWeb: bundle }) }
  const content = Buffer.from(JSON.stringify(info))
  const signature = sign(null, content, privateKey).toString('base64')
  const requested = []
  return {
    requested,
    fetcher(url) {
      requested.push(url)
      if (url.endsWith('/releases/latest')) return Response.json({ tag_name: 'v' + version, draft: false, prerelease: false })
      if (url.endsWith('windows-x64-update.json')) return new Response(content)
      if (url.endsWith('windows-x64-update.sig')) return new Response(signature)
      if (url.endsWith('/' + legacyWebAssetName(version))) return new Response(damaged ? Buffer.alloc(bytes.length) : bytes)
      throw new Error('unexpected request')
    },
  }
}

function client(handler) {
  return (method = 'GET', action, overrides = {}) => new Promise(resolve => {
    const req = { url: '/__desktop/update', method, socket: { remoteAddress: '127.0.0.1' }, headers: {
      host: '127.0.0.1:4173', 'sec-fetch-site': 'same-origin',
      ...(method === 'POST' && { origin, 'x-desktop-token': token, 'x-t8-update-version': version, 'x-t8-update-action': action }),
      ...overrides } }
    let status
    handler(req, { writeHead(value) { status = value }, end(body) { resolve({ status, ...JSON.parse(body) }) } }, () => assert.fail('route was skipped'))
  })
}

async function phase(get, expected) {
  for (let i = 0; i < 250; i++) {
    const state = await get()
    if (state.phase === expected) return state
    await delay(20)
  }
  assert.fail('never reached ' + expected)
}

test('download does not install; ready survives a manual restart; approval starts verified successor on next startup', async (t) => {
  const f = await fixture(t)
  const http = transport(f.bundle, await readFile(f.archive))
  let launches = 0
  const opts = { ...http, publicKey, token, currentVersion, root: f.root, directory: join(f.root, 'downloads'),
    async restart() { launches++ } }
  const get = client(legacyUpdateControl(opts))
  const initial = await phase(get, 'available')
  assert.equal(initial.currentVersion, currentVersion)
  assert.equal(initial.notes, 'Signed fixture notes')
  assert.equal(http.requested.length, 3)
  assert.equal((await get('POST', 'install')).status, 409)
  assert.equal((await get('POST', 'download', { 'x-desktop-token': 'b'.repeat(64) })).status, 403)
  assert.equal(http.requested.length, 3, 'No archive before approval')
  assert.equal((await get('POST', 'download')).status, 202)
  await phase(get, 'ready')
  assert.equal(chooseLegacyPreview(f.root), undefined)
  assert.equal(launches, 0)
  const afterManualRestart = client(legacyUpdateControl(opts))
  assert.equal((await phase(afterManualRestart, 'ready')).currentVersion, currentVersion)
  assert.equal((await afterManualRestart('POST', 'install')).status, 202)
  await phase(afterManualRestart, 'restarting')
  for (let i = 0; i < 25 && !launches; i++) await delay(20)
  assert.equal(launches, 1)
  const next = chooseLegacyPreview(f.root)
  assert.ok(next?.attempt)
  assert.equal(next.version, version)
  assert.equal((await readFile(join(next.dir, 'assets/index-smoke.js'), 'utf8')).includes(version), true)
  confirmLegacyPreview(f.root, next)
  assert.equal(chooseLegacyPreview(f.root).version, version)
  const started = client(legacyUpdateControl({ ...opts, currentVersion: next.version }))
  assert.equal((await phase(started, 'current')).version, undefined)
  assert.equal(http.requested.filter(url => url.endsWith('.tar.gz')).length, 1)
  assert.equal(await readFile(join(f.root, 'user-data.json'), 'utf8'), '{"fixture":"keep"}')
  assert.equal(JSON.parse(await readFile(join(f.root, 'dist', 't8-build.json'), 'utf8')).version, currentVersion)
})

test('corrupt download never activates; portable-only release does not claim it can install in legacy', async (t) => {
  const f = await fixture(t)
  for (const omitWeb of [false, true]) {
    const http = transport(f.bundle, await readFile(f.archive), { damaged: true, omitWeb })
    const get = client(legacyUpdateControl({ ...http, token, currentVersion, publicKey,
      root: f.root, directory: join(f.root, 'downloads'), restart: () => assert.fail('must not restart') }))
    await phase(get, omitWeb ? 'portable-only' : 'available')
    assert.equal((await get('POST', 'download')).status, omitWeb ? 409 : 202)
    if (!omitWeb) await phase(get, 'download-failed')
    assert.equal(chooseLegacyPreview(f.root), undefined)
    assert.equal(readyLegacyWeb(f.root, f.update), undefined)
  }
})

test('failed launcher and incomplete boot preserve the last running version', async (t) => {
  const f = await fixture(t)
  const candidate = await stageLegacyWeb(f.root, f.update, f.archive)
  await assert.rejects(activateLegacyWeb(f.root, currentVersion, candidate, async () => { throw new Error('fixture spawn failed') }), /fixture spawn failed/)
  assert.equal(chooseLegacyPreview(f.root), undefined)
  assert.deepEqual(readyLegacyWeb(f.root, f.update), candidate)
  await activateLegacyWeb(f.root, currentVersion, candidate, async () => {})
  const attempt = chooseLegacyPreview(f.root)
  assert.equal(attempt.version, version)
  assert.ok(attempt.attempt)
  // No successful bind/confirmation: another process start uses the untouched baseline.
  assert.equal(chooseLegacyPreview(f.root), undefined)
  assert.ok((await readdir(join(f.root, '.t8-web-updates'))).some(p => p.endsWith('.attempt')))
})

test('only project browser build outputs go into the packaged archive', async (t) => {
  const f = await fixture(t)
  assert.equal(legacyWebPath('assets/logo.webp'), true)
  for (const p of ['server.mjs', 'user-data.json', 'assets/signing-key.pem', 'assets/.env', 'assets/metadata.txt']) assert.equal(legacyWebPath(p), false)
  await writeFile(join(f.root, 'candidate', 'user-data.json'), '{}')
  await assert.rejects(packageLegacyWeb({ dist: join(f.root, 'candidate'), output: join(f.root, 'release'), version }), /Unsupported entry/)
})
