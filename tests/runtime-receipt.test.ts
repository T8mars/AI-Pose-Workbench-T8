import assert from 'node:assert/strict'
import test from 'node:test'
import { isLoopbackEntry, runtimeReceipt, runtimeVersion } from '../src/lib/runtimeReceipt'

test('reports the actual page and launcher versions independently and redacts all private path information', () => {
  const privateStuff = {
    kind: 'desktop' as const, pageVersion: '2.2.6', nativeVersion: '2.3.2',
    entry: 'http://127.0.0.1:4273/settings?token=secret#credential',
    profile: 'C:/Users/private-folder',
    apiKey: 'key-test',
    galleryMode: 'starter' as const,
  }
  assert.equal(runtimeReceipt(privateStuff),
    'AI Pose Workbench / runtime\nmode: desktop\npage: 2.2.6\nlauncher: 2.3.2\nentry: http://127.0.0.1:4273\ngallery: starter')
  assert.doesNotMatch(runtimeReceipt(privateStuff), /token|secret|private-folder|key-test|credential/)
  assert.match(runtimeReceipt({...privateStuff, entry: 'https://internal.test/private'}), /entry: redacted/)
})

test('does not guess through invalid build metadata or mixed loopback hosts', () => {
  assert.equal(runtimeVersion('other or unknown'), undefined)
  assert.equal(runtimeVersion('2.3.2\nsecret'), undefined)
  assert.equal(isLoopbackEntry('http://localhost:4173'), true)
  assert.equal(isLoopbackEntry('https://[::1]:4173'), true)
  assert.equal(isLoopbackEntry('http://127.0.0.1.invalid:4173'), false)
})
