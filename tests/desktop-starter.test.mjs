import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createGallery, isGalleryIndex } from '../electron/gallery.mjs'
import { createRestartReservation, RESTART_REPLY, RESTART_RELEASE, RESTART_REQUEST } from '../electron/restart.mjs'

const indexes = ['portrait-zh', 'pose-zh', 'costume-zh', 'costume-anime-zh', 'costume-gia-anime-zh', 'costume-shisei-zh']
test('a fresh profile requires opt-in, persists the bundled selection, and prefers a valid full gallery without overwriting it', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 't8-gallery-fixture-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const profile = join(root, 'profile')
  const library = join(root, 'full')
  const fetch = () => assert.fail('No archive fetch expected')
  const fresh = createGallery(profile, fetch)
  await fresh.initialize()
  assert.equal(fresh.mode, 'setup')
  assert.equal(fresh.status.phase, 'missing')
  assert.equal(isGalleryIndex('data/pose-zh.json'), true)
  assert.equal(isGalleryIndex('data/i18n/en/poses.json'), false)
  await fresh.useStarter()
  const resumed = createGallery(profile, fetch)
  await resumed.initialize()
  assert.equal(resumed.mode, 'starter')
  await Promise.all(['img', 'thumbs', 'data'].map(folder => mkdir(join(library, folder), { recursive: true })))
  await Promise.all(indexes.map(name => writeFile(join(library, 'data', name + '.json'), '[{"id":"example","缩略图":"thumbs/a.jpg"}]')))
  await resumed.useDirectory(library)
  assert.equal(resumed.mode, 'full')
  const pointer = await readFile(join(profile, 'gallery-directory.json'), 'utf8')
  await resumed.useStarter()
  assert.equal(await readFile(join(profile, 'gallery-directory.json'), 'utf8'), pointer)
  const corruptIndex = join(library, 'data', 'pose-zh.json')
  await writeFile(corruptIndex, '[null]')
  const withCorruption = createGallery(profile, fetch)
  await withCorruption.initialize()
  assert.equal(withCorruption.status.phase, 'corrupt')
  assert.equal(withCorruption.mode, 'starter')
  assert.equal(await readFile(corruptIndex, 'utf8'), '[null]')
  assert.equal(await readFile(join(profile, 'gallery-directory.json'), 'utf8'), pointer)
})

test('main-process restart reservation rejects wrong sender/nonce and timeouts, releasing the renderer barrier on cancellation', async () => {
  const ipc = new EventEmitter()
  const origin = 'http://127.0.0.1:4273'
  const contents = new EventEmitter()
  contents.mainFrame = { url: origin + '/studio' }
  contents.getURL = () => contents.mainFrame.url
  contents.isDestroyed = () => false
  const sent = []
  contents.send = (...args) => { sent.push(args) }
  const reserve = createRestartReservation({ ipc, contents, isWorkbenchPage: url => url === origin + '/studio', timeoutMs: 30 })
  const request = reserve()
  const [channel, nonce] = sent[0]
  assert.equal(channel, RESTART_REQUEST)
  ipc.emit(RESTART_REPLY, { sender: {}, senderFrame: contents.mainFrame }, nonce, 'ready')
  ipc.emit(RESTART_REPLY, { sender: contents, senderFrame: contents.mainFrame }, 'other-nonce', 'ready')
  ipc.emit(RESTART_REPLY, { sender: contents, senderFrame: contents.mainFrame }, nonce, 'busy')
  assert.deepEqual(await request, { state: 'busy' })
  assert.deepEqual(sent.at(-1), [RESTART_RELEASE, nonce])
  const reserved = reserve()
  const id = sent.at(-1)[1]
  ipc.emit(RESTART_REPLY, { sender: contents, senderFrame: contents.mainFrame }, id, 'ready')
  const active = await reserved
  assert.equal(active.state, 'ready')
  active.release()
  assert.deepEqual(sent.at(-1), [RESTART_RELEASE, id])
  assert.deepEqual(await reserve(), { state: 'unavailable' })
  contents.mainFrame.url = origin + '/setup.html'
  assert.deepEqual(await reserve(), { state: 'unavailable' })
})
