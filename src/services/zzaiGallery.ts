import { portableWorkRaster } from '@/lib/workPackRaster'
import { T8_PROJECT_URL } from '@/lib/projectLinks'
import { SEEDANCE_BASE_URL, SEEDANCE_GALLERY_PATH, SEEDANCE_UPLOAD_BYTES, SEEDANCE_UPLOAD_PATH } from '@/lib/seedanceEndpoints'

export const PUBLIC_GALLERY_URL = 'https://www.openzhenzhen.com/prompt-gallery'
export const GALLERY_SOURCE = 'AI Pose Workbench'
export type GalleryStatus = 'pending' | 'published' | 'failed' | 'draft'
export type GalleryWork = { id: number; slug: string; title: string; status: GalleryStatus; publication_error?: string; source_name?: string }
export type PublishFields = { title: string; prompt: string; model: string }
export type PublicGalleryCover = Awaited<ReturnType<typeof prepareGalleryCover>>

export const publicationFailures: Record<string, { label: string; retry: boolean }> = {
  content_rejected: { label: '图片未通过真真 AI 内容审核。', retry: false },
  invalid_media: { label: '真真 AI 无法读取原图，可重新上传后发布。', retry: true },
  conversion_failed: { label: '真真 AI 复制图片失败。', retry: true },
  timeout: { label: '真真 AI 复制图片超时。', retry: true },
  service_unavailable: { label: '真真 AI 发布服务暂不可用，请稍后重试。', retry: true },
  account_unavailable: { label: '账号不可用，请联系真真 AI 客服。', retry: false },
}

export function galleryWorkUrl(slug: string) {
  return /^[A-Za-z0-9_-]+$/.test(slug) ? PUBLIC_GALLERY_URL + '/' + slug : undefined
}

export function validatePublishFields({ title, prompt, model }: PublishFields) {
  if (!title.trim() || Array.from(title.trim()).length > 120) return '作品标题须为 1–120 个字符。'
  if (!prompt.trim() || Array.from(prompt.trim()).length > 20_000) return '公开说明须为 1–20,000 个字符。'
  if (!/^[A-Za-z0-9 ._/[\]()+:&'-]{1,128}$/.test(model.trim()) || /:\/\//.test(model)) return '请填写有效的实际模型 ID（最多 128 个字符）。'
  return ''
}

function publicImageUrl(value: unknown) {
  if (typeof value !== 'string' || value.length > 4096) return undefined
  let url: URL
  try { url = new URL(value) } catch { return undefined }
  const { protocol, hostname, username, password } = url
  if (!['https:', 'http:'].includes(protocol) || username || password || !hostname.includes('.') ||
      /(?:\.local|\.localhost|\.internal|\.test)$|^(?:0|10|127|169\.254|192\.168|172\.(?:1[6-9]|2\d|3[01]))\./i.test(hostname) ||
      url.origin === globalThis.location?.origin) return undefined
  return value
}

export class GalleryRequestError extends Error {
  readonly status: number
  readonly retryAfter: number

  constructor(status: number, retryAfter = 0, collection = false) {
    const labels: Record<number, string> = {
      400: '画廊拒绝了作品信息，请检查标题、提示词和模型。',
      401: '真真 AI 密钥不可用，请检查密钥、额度和状态。',
      403: '当前密钥或账号无法使用画廊，请核对站点或联系真真 AI 客服。',
      404: '找不到该作品，请使用发布时的真真 AI 密钥。',
      413: '图片超过画廊上传大小限制。',
      429: '画廊请求太频繁，请稍后再试。',
    }
    super(status === 404 && collection
      ? '真真 AI 画廊接口当前返回 HTTP 404，请稍后再试。'
      : labels[status] ?? '真真 AI 发布服务暂时不可用。')
    this.status = status
    this.retryAfter = retryAfter
  }
}

async function request(path: string, key: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers)
  headers.set('x-target-url', SEEDANCE_BASE_URL + path)
  headers.set('Authorization', 'Bearer ' + key.trim())
  const timeout = AbortSignal.timeout(30_000)
  const response = await fetch('/api/proxy', {
    ...init, headers, cache: 'no-store', redirect: 'error',
    signal: init.signal ? AbortSignal.any([init.signal, timeout]) : timeout,
  })
  if (!response.ok) {
    const raw = response.headers.get('Retry-After')
    const retryAfter = raw ? Number(raw) || Math.max(0, (Date.parse(raw) - Date.now()) / 1000) : 0
    void response.body?.cancel().catch(() => {})
    throw new GalleryRequestError(response.status, Number.isFinite(retryAfter) ? Math.ceil(retryAfter) : 0,
      path.split('?')[0] === SEEDANCE_GALLERY_PATH)
  }
  return await response.json()
}

// Called only by the explicit preview action. Neither the modal nor the preview
// makes an upload. Publish uses these exact detached bytes, never an old URL.
export async function prepareGalleryCover(source: string, signal?: AbortSignal) {
  const url = new URL(source, location.href)
  const trustedLocal = (url.protocol === 'http:' || url.protocol === 'https:') && url.origin === location.origin
  const embedded = url.protocol === 'data:' || (url.protocol === 'blob:' && url.origin === location.origin)
  if (!trustedLocal && !embedded && !publicImageUrl(source)?.startsWith('https://')) throw new Error('无法读取生成图片，请检查本地记录。')
  const timeout = AbortSignal.timeout(30_000)
  const response = await fetch(url.href, {
    credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
  })
  if (!response.ok) throw new Error('无法读取生成图片，请检查本地记录。')
  if (Number(response.headers.get('Content-Length')) > SEEDANCE_UPLOAD_BYTES) throw new Error('用于发布的图片须小于或等于 50 MB。')
  // A server need not provide Content-Length; bound memory before decoding.
  if (!response.body) throw new Error('无法读取生成图片，请检查本地记录。')
  const reader = response.body.getReader()
  const chunks: BlobPart[] = []
  let bytes = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      bytes += value.length
      if (bytes > SEEDANCE_UPLOAD_BYTES) throw new Error('用于发布的图片须小于或等于 50 MB。')
      chunks.push(value.slice())
    }
  } finally { await reader.cancel().catch(() => {}) }
  signal?.throwIfAborted()
  const cover = await portableWorkRaster(new Blob(chunks), false, SEEDANCE_UPLOAD_BYTES)
  signal?.throwIfAborted()
  return cover
}

export async function uploadGalleryCover(cover: PublicGalleryCover, key: string) {
  const { blob } = cover
  if (blob.type !== 'image/png' || !blob.size || blob.size > SEEDANCE_UPLOAD_BYTES) throw new Error('无法识别生成图片的格式。')
  const form = new FormData()
  form.set('file', blob, 'workbench.png')
  const upload = await request(SEEDANCE_UPLOAD_PATH, key, { method: 'POST', body: form })
  const url = publicImageUrl(upload?.url)
  if (!url) throw new Error('真真 AI 未返回可用于发布的图片地址。')
  return url
}

function isWork(item: unknown): item is GalleryWork {
  if (!item || typeof item !== 'object') return false
  const value = item as GalleryWork
  return Number.isSafeInteger(value.id) && value.id > 0 && typeof value.slug === 'string' &&
    typeof value.title === 'string' && ['pending', 'published', 'failed', 'draft'].includes(value.status)
}

function readWork(body: { success?: boolean; data?: unknown }) {
  if (!body?.success || !isWork(body.data)) throw new Error('真真 AI 未返回有效的作品回执。')
  return body.data
}

export async function createGalleryWork(fields: PublishFields, coverUrl: string, key: string, dimensions?: { width: number; height: number }) {
  const invalid = validatePublishFields(fields)
  if (invalid || !publicImageUrl(coverUrl)) throw new Error(invalid || '画廊封面地址无效。')
  const size = dimensions && [dimensions.width, dimensions.height].every((value) => Number.isInteger(value) && value > 0 && value <= 20_000)
    ? { media_width: dimensions.width, media_height: dimensions.height } : {}
  return readWork(await request(SEEDANCE_GALLERY_PATH, key, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: fields.title.trim(), prompt: fields.prompt.trim(), model: fields.model.trim(),
      media_type: 'image', cover_url: coverUrl, ...size, category: 'character',
      source_name: GALLERY_SOURCE, source_url: T8_PROJECT_URL, status: 'published',
    }),
  }))
}

export async function getGalleryWork(id: number, key: string, signal?: AbortSignal) {
  const work = readWork(await request(SEEDANCE_GALLERY_PATH + '/' + id, key, { signal }))
  if (work.id !== id) throw new Error('真真 AI 返回的作品编号不一致。')
  return work
}

export async function listGalleryWorks(key: string, offset: number, signal?: AbortSignal) {
  const limit = 20
  const body = await request(SEEDANCE_GALLERY_PATH + '?limit=' + limit + '&offset=' + offset, key, { signal })
  if (!body?.success || !Array.isArray(body.data?.items)) throw new Error('真真 AI 未返回有效的作品列表。')
  return {
    works: (body.data.items as unknown[]).filter(isWork).filter((item) => item.source_name === GALLERY_SOURCE),
    more: offset + limit < Number(body.data.total),
    nextOffset: offset + limit,
  }
}
