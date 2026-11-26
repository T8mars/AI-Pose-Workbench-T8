import test from 'node:test'
import assert from 'node:assert/strict'
import { zipSync } from 'fflate'
import { exportWorkPack, inspectWorkPack, localWorkImage, parseWorkManifest, safeWorkPrompt } from '../src/lib/workPack'
import { readWorkPackZip } from '../src/lib/workPackZip'
import { workImageSize } from '../src/lib/workPackRaster'
import type { GenerationHistoryItem } from '../src/types/gallery'

const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/X2sAAAAASUVORK5CYII='
const file = Uint8Array.from(Buffer.from(png.split(',')[1], 'base64'))
const result: GenerationHistoryItem = {
  id: 'task-fixture-id', batchId: 'batch-fixture-id', createdAt: 0, provider: 'seedance', model: 'qwen-image-global-2.1',
  imageUrl: png, sourceImageUrl: 'https://test.invalid/temp?token=fake', prompt: '', recipeSummary: 'not-exported',
  importedWork: { restricted: false, refs: [{ slot: 'extra', imageUrl: png }, { slot: 'extra', imageUrl: 'https://test.invalid/ref.png' }] },
}
const raster = async (blob: Blob) => ({ blob, ...await workImageSize(blob, true) })
const encode = async () => png

test('work package uses only selected refs, fixed file names and safe metadata', async () => {
  const sources: string[] = []
  const zip = await exportWorkPack(result, {
    selected: ['extra:0'],
    prompt: ['双人正面站姿', 'plain-local-fixture-key', 'https://test.invalid/temp?token=fake', 'C:\\data\\private.txt', '任务编号 1234567890000'].join('\n'),
    connectionValues: ['plain-local-fixture-key'], safeMode: true,
  }, { raster, read: async (url) => { sources.push(url); return new Blob([file]) } })
  assert.deepEqual(sources, [png, png])
  const entries = readWorkPackZip(zip)
  assert.deepEqual([...entries.keys()].sort(), ['images/output.png','images/ref-01.png','manifest.json'])
  const manifest = parseWorkManifest(entries)
  assert.equal(manifest.prompt, '双人正面站姿')
  assert.doesNotMatch(new TextDecoder().decode(entries.get('manifest.json')), /plain-local|private|fixture-id|test\.invalid|recipeSummary/)
  const record = await inspectWorkPack(zip, true, raster, encode)
  assert.equal(record.importedWork.refs.length, 1)
  assert.equal(record.importedWork.refs[0].slot, 'extra')
  assert.match(record.id, /^work-pack:[a-f0-9]{64}$/)
  assert.ok(!('snapshot' in record))
})

test('package parsing rejects unsupported archive layout, invalid checksums, metadata and unsafe mode', async () => {
  const zip = await exportWorkPack(result, { selected: [], safeMode: true }, { raster, read: async () => new Blob([file]) })
  const contents = Object.fromEntries(readWorkPackZip(zip))
  const manifest = JSON.parse(new TextDecoder().decode(contents['manifest.json']))
  assert.throws(() => readWorkPackZip(zipSync(contents, { level: 6 })), /格式/)
  assert.throws(() => readWorkPackZip(zipSync({ ...contents, 'notes.txt': file }, { level: 0 })), /格式/)
  const withManifest = (changes: object) => zipSync({ ...contents, 'manifest.json': new TextEncoder().encode(JSON.stringify({ ...manifest, ...changes })) }, { level: 0 })
  assert.throws(() => parseWorkManifest(readWorkPackZip(withManifest({ version: 99 }))), /格式/)
  assert.throws(() => parseWorkManifest(readWorkPackZip(withManifest({ providerUrl: 'test.invalid' }))), /格式/)
  await assert.rejects(inspectWorkPack(withManifest({ restricted: true }), true, raster, encode), /安全模式/)
  await assert.rejects(inspectWorkPack(withManifest({ output: { ...manifest.output, sha256: '0'.repeat(64) } }), true, raster, encode), /校验失败/)
  await assert.rejects(exportWorkPack(result, { selected: ['extra:1'], safeMode: true }, { raster, read: async () => new Blob([file]) }), /外部链接/)
})

test('resource filter accepts local raster URLs only and retains plain optional text', async () => {
  assert.equal(localWorkImage('/assets/system-portraits/img/fixture.webp'), true)
  assert.equal(localWorkImage('/assets/fixture.png?parameter=1'), false)
  assert.equal(localWorkImage('https://example.invalid/fixture.png'), false)
  assert.equal(localWorkImage('/workspace/asset.png'), false)
  assert.equal(localWorkImage('/assets/data/../fixture.png'), false)
  assert.equal(safeWorkPrompt('楼梯回望\n密钥：不应保留\nBearer example-private\nF:\\私有\\目录'), '楼梯回望')
  assert.deepEqual(await workImageSize(new Blob([file])), { width: 1, height: 1 })
})
