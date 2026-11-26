import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  checkPortableUpdate, isNewerVersion, portableAssetName, runStartupUpdate, UPDATE_REPO, verifyManifest,
} from '../electron/update.mjs'

const version = '2.1.0'
const currentVersion = '2.0.0'
const { privateKey, publicKey } = generateKeyPairSync('ed25519')
const executable = Buffer.from('MZ test fixture; never executed')
const sha256 = createHash('sha256').update(executable).digest('hex')
const asset = portableAssetName(version)
const content = Buffer.from(JSON.stringify({ schema: 1, repository: UPDATE_REPO, version, platform: 'win32', arch: 'x64',
  asset, size: executable.length, sha256, notes: '测试更新日志' }))
const signature = Buffer.from(sign(null, content, privateKey).toString('base64'))

function transport({ tag = 'v2.1.0', binary = executable, manifest = content, redirect } = {}) {
  const urls = []
  async function fetcher(url, options) {
    urls.push(url)
    assert.equal(options.credentials, 'omit')
    assert.equal(options.redirect, 'manual')
    assert.equal(options.headers.Authorization, undefined)
    if (url.endsWith('/releases/latest')) return Response.json({ tag_name: tag, draft: false, prerelease: false })
    if (url.endsWith('/windows-x64-update.json')) return new Response(manifest)
    if (url.endsWith('/windows-x64-update.sig')) return new Response(signature)
    if (url.endsWith('/' + asset)) return redirect ? Response.redirect(redirect, 302) : new Response(binary)
    throw new Error('Unexpected URL: ' + url)
  }
  return { fetcher, urls }
}

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 't8-update-test-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  return directory
}

test('startup ignores old and non-stable tags; version ordering is numeric', async () => {
  assert.equal(isNewerVersion('2.10.0', '2.9.999'), true)
  assert.equal(isNewerVersion('2.0.0', '2.1.0'), false)
  for (const tag of ['v2.0.0', 'v1.99.0', 'v3.0.0-beta.1']) {
    const http = transport({ tag })
    assert.equal(await checkPortableUpdate({ fetcher: http.fetcher, currentVersion, publicKey }), null)
    assert.equal(http.urls.length, 1)
  }
})

test('newer release accepts only matching signatures and exact asset names', async () => {
  const http = transport()
  assert.equal((await checkPortableUpdate({ fetcher: http.fetcher, currentVersion, publicKey })).notes, '测试更新日志')
  assert.throws(() => verifyManifest(content, signature, publicKey, '2.2.0'), /版本/)
  const tampered = transport({ manifest: Buffer.from(content.toString().replace('测试', '伪造')) })
  await assert.rejects(checkPortableUpdate({ fetcher: tampered.fetcher, currentVersion, publicKey }), /签名/)
})

test('declining at startup performs no executable download and never restarts', async (t) => {
  const directory = await fixture(t)
  const http = transport()
  const called = await runStartupUpdate({ ...http, currentVersion, publicKey, directory,
    confirm: update => { assert.equal(update.notes, '测试更新日志'); return false },
    offerRestart: () => assert.fail('unexpected restart prompt'), restart: () => assert.fail('unexpected restart') })
  assert.equal(called, 'declined')
  assert.equal(http.urls.length, 3)
  assert.deepEqual(await readdir(directory), [])
})

test('approved signed update is saved beside the old file; only a second confirmation restarts', async (t) => {
  const directory = await fixture(t)
  const http = transport()
  const old = join(directory, portableAssetName(currentVersion))
  await writeFile(old, 'old app')
  let restarted = false
  const options = { ...http, currentVersion, publicKey, directory, confirm: () => true, offerRestart: () => false,
    restart: path => { assert.equal(path, join(directory, asset)); restarted = true } }
  assert.equal(await runStartupUpdate(options), 'saved')
  assert.deepEqual(await readFile(join(directory, asset)), executable)
  assert.equal(await readFile(old, 'utf8'), 'old app')
  assert.equal(restarted, false)
  assert.equal(await runStartupUpdate({ ...options, offerRestart: () => true }), 'restarting')
  assert.equal(http.urls.filter(url => url.endsWith('/' + asset)).length, 1)
  assert.equal(restarted, true)
})

test('a confirmed, downloaded update stays saved when the final restart guard refuses', async (t) => {
  const directory = await fixture(t)
  let checked = 0
  assert.equal(await runStartupUpdate({ ...transport(), currentVersion, publicKey, directory,
    confirm: () => true, offerRestart: () => true,
    prepareRestart: async () => { checked++; return false },
    restart: () => assert.fail('guard refusal must not relaunch'),
  }), 'saved')
  assert.equal(checked, 1)
  assert.deepEqual(await readFile(join(directory, asset)), executable)
})

test('reject damaged files, unapproved redirects and an unrelated file with the update name', async (t) => {
  const directory = await fixture(t)
  const damaged = transport({ binary: Buffer.alloc(executable.length, 0x45) })
  const opts = { currentVersion, publicKey, directory, confirm: () => true,
    offerRestart: () => assert.fail('unexpected prompt'), restart: () => assert.fail('unexpected restart') }
  await assert.rejects(runStartupUpdate({ ...damaged, ...opts }), /完整性/)
  assert.deepEqual(await readdir(directory), [])
  const redirect = transport({ redirect: 'https://example.com/fake.exe' })
  await assert.rejects(runStartupUpdate({ ...redirect, ...opts }), /不受信任/)
  await writeFile(join(directory, asset), 'user file')
  await assert.rejects(runStartupUpdate({ ...transport(), ...opts }), /同名/)
  assert.equal(await readFile(join(directory, asset), 'utf8'), 'user file')
})
