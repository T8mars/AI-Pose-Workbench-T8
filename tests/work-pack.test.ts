import test from 'node:test'
import assert from 'node:assert/strict'
import { zipSync } from 'fflate'
import { exportWorkPack, inspectWorkPack, localWorkImage, parseWorkManifest, safeWorkPrompt } from '../src/lib/workPack'
import { readWorkPackZip } from '../src/lib/workPackZip'
import { previewImageSize, workImageSize } from '../src/lib/workPackRaster'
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

test('preview dimensions are advisory only; GIF remains disallowed in work packs', async () => {
  const gif = new Blob([Uint8Array.from([71,73,70,56,57,97,0,4,0,2])])
  assert.deepEqual(await previewImageSize(gif), { width:1024, height:512 })
  await assert.rejects(workImageSize(gif), /有效 PNG/)
  await assert.rejects(previewImageSize(gif.slice(0,7)))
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

test('work package prompt stays identical in preview and round-trip at the 1600-code-point boundary', async () => {
  const read = async () => new Blob([file])
  const prefix = '景'.repeat(1598) + '🌿'
  for (const separator of [' ', '\n', '\t', '\u2028', '\u2029']) {
    const prompt = prefix + separator + '尾段'
    assert.equal(safeWorkPrompt(prompt), prefix)
    const zip = await exportWorkPack(result, { selected: [], safeMode: true, prompt }, { raster, read })
    assert.equal((await inspectWorkPack(zip, true, raster, encode)).prompt, prefix)
  }
  assert.equal(safeWorkPrompt('上半身\u2028任务编号：1234\u2029下半身'), '上半身\n下半身')
  // Older v1 exports retained line separators pasted from documents.
  const zip = await exportWorkPack(result, { selected: [], safeMode: true }, { raster, read })
  const entries = readWorkPackZip(zip)
  const manifest = { ...parseWorkManifest(entries), prompt: '第一行\u2028第二行' }
  entries.set('manifest.json', new TextEncoder().encode(JSON.stringify(manifest)))
  assert.equal(parseWorkManifest(entries).prompt, manifest.prompt)
})

test('preserves named built-in model choices but omits custom and connection-specific identifiers', async () => {
  const read = async () => new Blob([file])
  for (const [provider, model] of [
    ['gpt','gpt-image-2.6-flare'], ['doubao','doubao-seedream-5-0'],
    ['qwen','qwen-image-3.0-pro'], ['gemini','gemini-3.1-flash-image-preview'], ['seedance','qwen-image-global-2.1'],
  ] as const) {
    const zip = await exportWorkPack({ ...result, provider, model }, { selected: [], safeMode: true }, { raster, read })
    const record = await inspectWorkPack(zip, true, raster, encode)
    assert.equal(record.model, model)
    assert.equal(record.provider, provider)
  }
  for (const model of ['custom', 'personal-model-name', 'gpt-image-2.6-flare']) {
    const zip = await exportWorkPack({ ...result, model }, {
      selected: [], safeMode: true, connectionValues: ['gpt-image-2.6-flare'],
    }, { raster, read })
    assert.equal(parseWorkManifest(readWorkPackZip(zip)).model, 'local-work-pack')
  }
})

test('cancelling a package operation stops before decoding the next selected reference', async () => {
  const read = async () => new Blob([file])
  const options = { selected: ['extra:0'], safeMode: true }
  const zip = await exportWorkPack(result, options, { raster, read })
  for (const direction of ['export', 'import']) {
    const controller = new AbortController()
    let reads = 0
    const stop = async (blob: Blob) => {
      reads++
      controller.abort()
      return raster(blob)
    }
    const task = direction === 'export'
      ? exportWorkPack(result, { ...options, signal: controller.signal }, { raster: stop, read })
      : inspectWorkPack(zip, true, stop, encode, controller.signal)
    await assert.rejects(task, { name: 'AbortError' })
    assert.equal(reads, 1)
  }
})
