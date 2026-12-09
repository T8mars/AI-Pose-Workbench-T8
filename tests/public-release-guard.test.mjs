import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { scanPublicPayload, writePublicArtifactGuard, requirePublicArtifactGuard } from '../scripts/public-release-guard.mjs'
import { deniedFixture, writePublicGuardFixture } from './public-release-guard-fixture.mjs'

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 't8-public-guard-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const root = join(dir, 'public')
  await mkdir(root)
  const registryFile = await writePublicGuardFixture(join(dir, 'registry.json'))
  const index = join(dir, 'index.json')
  await writeFile(index, '{"costume":[{"id":"T8-OUTFIT-R2-500"},{"id":"T8-OUTFIT-R2-601"}]}')
  await writeFile(join(root, 'normal.webp'), Buffer.from('public fixture'))
  return { dir, root, registryFile, index }
}

test('three private ranges are excluded; published clothing immediately outside the ranges stays allowed', async t => {
  const f = await fixture(t)
  const report = await scanPublicPayload(f)
  assert.deepEqual([report.idMatches, report.hashMatches, report.ranges, report.files], [0, 0, 3, 2])
  for (const id of [501, 600, 1201, 1300, 1301, 1400]) {
    // Straddle a read block; filenames/metadata location do not whitelist the ID.
    await writeFile(f.index, ' '.repeat(65530) + JSON.stringify(['t8-outfit-r2-' + id]))
    await assert.rejects(scanPublicPayload(f), /Supporter-only ID/)
  }
})

test('a renamed neutral private payload, opaque nested archive and missing registry block packaging', async t => {
  const f = await fixture(t)
  const renamed = join(f.root, 'totally-normal.png')
  await writeFile(renamed, deniedFixture)
  await assert.rejects(scanPublicPayload(f), /Supporter-only SHA-256.*totally-normal.png/)
  await writeFile(renamed, Buffer.from('504b030400000000', 'hex'))
  await assert.rejects(scanPublicPayload(f), /Opaque archive/)
  await rm(renamed)
  await assert.rejects(scanPublicPayload({ ...f, registryFile: join(f.dir, 'missing.json') }), /ENOENT/)
  await writeFile(f.registryFile, '{"project":"T8","excludedPacks":[]}')
  await assert.rejects(scanPublicPayload(f), /Missing required supporter packs/)
})

test('portable review is bound to the external registry and exact artifact bytes', async t => {
  const f = await fixture(t)
  const artifact = join(f.dir, 'portable-fixture.exe')
  await writeFile(artifact, 'neutral portable fixture before change')
  await assert.rejects(requirePublicArtifactGuard(artifact, f.registryFile), /ENOENT/)
  const reviewed = await writePublicArtifactGuard(artifact, await scanPublicPayload(f))
  assert.deepEqual(await requirePublicArtifactGuard(artifact, f.registryFile), reviewed)
  await writeFile(artifact, 'neutral portable fixture after change ')
  await assert.rejects(requirePublicArtifactGuard(artifact, f.registryFile), /do not match/)
})
