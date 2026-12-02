import assert from 'node:assert/strict'
import { test } from 'node:test'
import { get } from 'node:http'
import { copyFile, mkdir, mkdtemp, readFile, realpath, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { c as pack } from 'tar'
import { createGallery } from '../electron/gallery.mjs'
import { fileDigest } from '../electron/gallery-storage.mjs'
import { createWorkbenchServer } from '../electron/server.mjs'
import { GALLERY_REVISION } from '../scripts/gallery-source.mjs'

const catalog = 'fixed-test-catalog'
const indexes = ['portrait-zh', 'pose-zh', 'costume-zh', 'costume-anime-zh', 'costume-gia-anime-zh', 'costume-shisei-zh']
const originalAsset = 'img/pose.webp'
const systemAsset = 'assets/system-poses/img/p-test.webp'

async function fixtureFile(root, name, data) {
  const file = join(root, name)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, data)
  return file
}

async function withFixture(t) {
  const workspace = await mkdtemp(join(await realpath(tmpdir()), 't8-gallery-test-'))
  t.after(() => rm(workspace, { recursive: true, force: true, maxRetries: 3 }))
  const profile = join(workspace, 'profile')
  const bundle = join(workspace, 'bundle')
  const bundled = join(bundle, 'dist')
  const native = join(profile, 'gallery-' + GALLERY_REVISION.slice(0, 12))
  const options = { bundled, catalog }
  const make = override => createGallery(profile, () => { throw new Error('unexpected online call') }, { ...options, ...override })
  await mkdir(profile)
  await fixtureFile(bundled, systemAsset, 'bundled sample')
  await fixtureFile(bundled, 'index.html', '<title>Workbench</title>')
  await fixtureFile(profile, 'key.json', 'LOCAL_ONLY_TEST_SECRET')
  await fixtureFile(profile, 'Local Storage/history', 'LOCAL_ONLY_TEST_HISTORY')
  const drive = await makeDir('destination')
  async function makeDir(name) {
    const path = join(workspace, name)
    await mkdir(path)
    return path
  }
  async function complete(path = native) {
    for (const name of indexes) {
      await fixtureFile(path, 'data/' + name + '.json', JSON.stringify([{ id: name, 缩略图: '/thumbs/test.webp' }]))
    }
    await fixtureFile(path, originalAsset, 'original gallery sample')
    await fixtureFile(path, 'thumbs/test.webp', 'thumbnail sample')
  }
  return { workspace, profile, bundle, bundled, native, drive, make, makeDir, complete }
}

test('full library moves, keeps profile settings private, stays active on reboot, and serves checked files', async t => {
  const { profile, bundle, native, drive, make, complete } = await withFixture(t)
  await complete()
  const before = await fileDigest(join(native, originalAsset))
  const g = make()
  await g.initialize()
  assert.equal(g.mode, 'full')
  assert.equal(g.storageStatus().canCleanSource, true)
  const result = await g.move(drive)
  assert.equal(result.oldRemoved, true)
  assert.equal(result.oldRetained, false)
  await assert.rejects(stat(native), { code: 'ENOENT' })
  assert.equal(await fileDigest(join(result.path, originalAsset)), before)
  assert.equal(await readFile(join(profile, 'key.json'), 'utf8'), 'LOCAL_ONLY_TEST_SECRET')
  assert.equal(await readFile(join(profile, 'Local Storage/history'), 'utf8'), 'LOCAL_ONLY_TEST_HISTORY')
  await assert.rejects(stat(join(result.path, 'key.json')), { code: 'ENOENT' })
  await assert.rejects(stat(join(result.path, 'Local Storage')), { code: 'ENOENT' })
  const restarted = make()
  await restarted.initialize()
  assert.equal(restarted.root, result.path)
  assert.equal(restarted.systemRoot, result.path)

  // In the test only, remove bundled copy to prove HTTP actually reads the external bytes.
  await rm(join(bundle, 'dist', systemAsset))
  const server = createWorkbenchServer({ bundle, gallery: restarted, token: 'fixture-only', port: 0 })
  await new Promise(r => server.listen(0, '127.0.0.1', r))
  t.after(() => new Promise(r => server.close(r)))
  const base = 'http://127.0.0.1:' + server.address().port
  const headers = { host: '127.0.0.1:0', 'x-t8-desktop-session': 'fixture-only' }
  const getLocal = path => new Promise((resolve, reject) => {
    get(base + '/' + path, { headers }, async res => {
      const chunks = []
      try {
        for await (const chunk of res) chunks.push(chunk)
        resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString() })
      } catch (error) { reject(error) }
    }).on('error', reject)
  })
  const upstreamRes = await getLocal(originalAsset)
  assert.equal(upstreamRes.status, 200)
  assert.equal(upstreamRes.text, 'original gallery sample')
  const systemRes = await getLocal(systemAsset)
  assert.equal(systemRes.status, 200)
  assert.match(systemRes.headers['content-type'], /image\/webp/)
  assert.equal(systemRes.headers['cache-control'], 'no-cache')
  assert.equal(systemRes.text, 'bundled sample')
  assert.equal((await fetch(base + '/' + systemAsset)).status, 403)

  const upgraded = make({ catalog: 'test-next-catalog' })
  await upgraded.initialize()
  assert.equal(upgraded.root, result.path)
  assert.equal(upgraded.systemRoot, undefined)
})

test('export/import round-trip does not overwrite archives, replace old libraries or include profile files', async t => {
  const { workspace, profile, native, drive, make, complete } = await withFixture(t)
  await complete()
  await fixtureFile(native, 'data/apiKeys.json', 'KEEP_IN_PLACE_NOT_IN_BACKUP')
  const g = make()
  await g.initialize()
  const archive = join(workspace, 'sample.t8gallery.tar.gz')
  const backup = await g.exportBackup(archive)
  assert.equal(backup.count, 9)
  const sha = await fileDigest(archive)
  await assert.rejects(g.exportBackup(archive), { code: 'EEXIST' })
  assert.equal(await fileDigest(archive), sha)
  const restored = await g.importBackup(archive, drive)
  assert.equal(g.root, restored.path)
  assert.equal(restored.count, backup.count)
  assert.equal(await fileDigest(join(restored.path, originalAsset)), await fileDigest(join(native, originalAsset)))
  assert.equal(await readFile(join(native, 'data/apiKeys.json'), 'utf8'), 'KEEP_IN_PLACE_NOT_IN_BACKUP')
  await assert.rejects(stat(join(restored.path, 'data/apiKeys.json')), { code: 'ENOENT' })
  assert.ok(await stat(join(profile, 'key.json')))
  const restarted = make()
  await restarted.initialize()
  assert.equal(restarted.root, restored.path)
})

test('migration of user-supplied directory preserves source; bad destination leaves active library unchanged', async t => {
  const { profile, drive, make, makeDir, complete } = await withFixture(t)
  const external = await makeDir('existing-user-folder')
  await complete(external)
  await fixtureFile(external, 'private/keep.txt', 'unrelated')
  const g = make()
  await g.initialize()
  await g.useDirectory(external)
  const previous = await readFile(join(profile, 'gallery-directory.json'), 'utf8')
  await assert.rejects(g.move(join(external, 'img')), /当前图库内/)
  assert.equal(await readFile(join(profile, 'gallery-directory.json'), 'utf8'), previous)
  const result = await g.move(drive)
  assert.equal(result.oldRemoved, false)
  assert.equal(result.oldRetained, true)
  assert.equal(await readFile(join(external, 'private/keep.txt'), 'utf8'), 'unrelated')
  assert.equal(await readFile(join(external, originalAsset), 'utf8'), 'original gallery sample')
})

test('starter can move and restore without deleting the bundle; incompatible or altered backups do not activate', async t => {
  const { workspace, bundled, drive, make, makeDir } = await withFixture(t)
  const g = make()
  await g.initialize()
  await g.useStarter()
  const moved = await g.move(drive)
  assert.equal(moved.mode, 'starter')
  assert.equal(moved.oldRemoved, false)
  assert.equal(g.systemRoot, moved.path)
  assert.equal(await readFile(join(bundled, systemAsset), 'utf8'), 'bundled sample')
  const backup = join(workspace, 'starter.t8gallery.tar.gz')
  await g.exportBackup(backup)
  const other = await makeDir('restore-test')
  const invalid = await makeDir('tampered')
  const item = 't8-gallery-manifest.json'
  await copyFile(join(moved.path, item), join(invalid, item))
  await fixtureFile(invalid, systemAsset, 'changed sample')
  const zip = join(workspace, 'tampered.t8gallery.tar.gz')
  await pack({ cwd: invalid, file: zip, gzip: true }, [item, systemAsset])
  await assert.rejects(g.importBackup(zip, other), /校验失败/)
  assert.equal(g.systemRoot, moved.path)
  assert.deepEqual(await readdir(other), [])
  await fixtureFile(invalid, 'private.json', 'unexpected path')
  const extra = join(workspace, 'unexpected.t8gallery.tar.gz')
  await pack({ cwd: invalid, file: extra, gzip: true }, [item, systemAsset, 'private.json'])
  await assert.rejects(g.importBackup(extra, other), /不安全/)
  assert.deepEqual(await readdir(other), [])
  const incompatible = make({ catalog: 'different build' })
  await incompatible.initialize()
  await assert.rejects(incompatible.importBackup(backup, other), /不是当前版本兼容/)
  assert.equal(incompatible.systemRoot, undefined)
  const restored = await g.importBackup(backup, other)
  assert.equal(restored.mode, 'starter')
  assert.equal(moved.path === restored.path, false)
  assert.equal(await readFile(join(restored.path, systemAsset), 'utf8'), 'bundled sample')
  assert.equal(resolve(g.systemRoot), restored.path)
})
