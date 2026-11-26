import assert from 'node:assert/strict'
import test from 'node:test'
import { handleProxy } from '../functions/api/proxy'
import { LEGACY_SEEDANCE_BASE_URL, SEEDANCE_BASE_URL, SEEDANCE_GALLERY_PATH } from '../src/lib/seedanceEndpoints'
import { createGalleryWork, GalleryRequestError, galleryWorkUrl, getGalleryCover, listGalleryWorks, validatePublishFields } from '../src/services/zzaiGallery'
import type { GenerationHistoryItem } from '../src/types/gallery'

const work = { id: 7, title: '公开样图', slug: 'community-test', status: 'pending', source_name: 'AI Pose Workbench' }
const fields = { title: work.title, prompt: 'An illustration', model: 'minimax-h3-image' }

test('gallery proxy scopes methods, hosts and paths and preserves Retry-After', async (t) => {
  const forwarded = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 429, headers: { 'retry-after': '17' } }))
  const path = SEEDANCE_BASE_URL + SEEDANCE_GALLERY_PATH
  const proxy = (target: string, method = 'GET') => handleProxy({
    request: new Request('http://localhost/api/proxy', { method, headers: { 'x-target-url': target, Authorization: 'Bearer test-only' } }),
  })
  for (const target of [path, path + '/7', path + '?limit=20&offset=0']) {
    const response = await proxy(target)
    assert.equal(response.status, 429)
    assert.equal(response.headers.get('retry-after'), '17')
  }
  assert.equal((await proxy(path, 'POST')).status, 429)
  assert.equal((await proxy(path + '/7', 'POST')).status, 403)
  assert.equal((await proxy(path + '/abc')).status, 403)
  assert.equal((await proxy(path + '?redirect=https://example.org')).status, 403)
  assert.equal((await proxy(LEGACY_SEEDANCE_BASE_URL + SEEDANCE_GALLERY_PATH)).status, 403)
  assert.equal(forwarded.mock.callCount(), 4)
  for (const call of forwarded.mock.calls) {
    const init = call.arguments[1] as RequestInit
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer test-only')
    assert.equal(init.redirect, 'manual')
  }
})

test('ZZAI original link is reused, old/local image is uploaded, and a publication uses the confirmed metadata', async (t) => {
  const cover = 'https://media.seedance.nz/demo.png'
  const source = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB'
  const realFetch = globalThis.fetch
  const requests: { path: string; init: RequestInit }[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url.startsWith('data:')) return realFetch(url)
    assert.equal(url, '/api/proxy')
    const headers = new Headers(init.headers)
    assert.equal(headers.get('Authorization'), 'Bearer test-only')
    const path = new URL(headers.get('x-target-url')!).pathname
    requests.push({ path, init })
    if (path === '/v1/files/upload') return Response.json({ url: cover })
    if (init.method === 'POST') return Response.json({ success: true, data: work }, { status: 201 })
    return Response.json({ success: true, data: { items: [work, { ...work, id: 8, source_name: 'Another app' }], total: 33 } })
  })
  const item: GenerationHistoryItem = {
    id: 'result', createdAt: 1, provider: 'seedance', imageUrl: source, sourceImageUrl: cover,
    recipeSummary: 'sample', ...{ model: fields.model, prompt: fields.prompt },
  }
  assert.equal(await getGalleryCover(item, 'test-only'), cover)
  assert.equal(requests.length, 0)
  assert.equal(await getGalleryCover(item, 'test-only', true), cover)
  assert.equal(await getGalleryCover({ ...item, provider: 'comfyui' }, 'test-only'), cover)
  assert.equal(await getGalleryCover({ ...item, sourceImageUrl: undefined }, 'test-only'), cover)
  for (const entry of requests) {
    assert.equal(entry.path, '/v1/files/upload')
    assert.equal(((entry.init.body as FormData).get('file') as Blob).type, 'image/png')
  }

  assert.equal((await createGalleryWork(fields, cover, 'test-only', { width: 20, height: 10 })).id, 7)
  const payload = JSON.parse(requests[3].init.body as string)
  assert.deepEqual({ ...fields, cover_url: cover, media_type: 'image', media_width: 20, media_height: 10, status: 'published' },
    Object.fromEntries(Object.entries(payload).filter(([key]) => !['category', 'source_name', 'source_url'].includes(key))))
  assert.equal(payload.source_name, 'AI Pose Workbench')
  assert.deepEqual(await listGalleryWorks('test-only', 0), { works: [work], more: true, nextOffset: 20 })
})

test('local validation, gallery links, and rate-limit messages match the partner contract', async (t) => {
  assert.equal(validatePublishFields(fields), '')
  assert.ok(validatePublishFields({ ...fields, title: '字'.repeat(121) }))
  assert.ok(validatePublishFields({ ...fields, model: 'https://example.com' }))
  assert.equal(galleryWorkUrl('../unsafe'), undefined)
  assert.equal(galleryWorkUrl('community-test'), 'https://www.openzhenzhen.com/prompt-gallery/community-test')
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 429, headers: { 'Retry-After': '8' } }))
  await assert.rejects(createGalleryWork(fields, 'https://media.seedance.nz/demo.png', 'test-only'),
    (error) => error instanceof GalleryRequestError && error.status === 429 && error.retryAfter === 8)
})
