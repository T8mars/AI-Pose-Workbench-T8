import { t } from '@/i18n'
import { GalleryRequestError, type GalleryStatus } from '@/services/zzaiGallery'

export const GALLERY_STATUS_LABELS: Record<GalleryStatus | 'unknown', string> = {
  unknown: '待核对回执', pending: '正在发布…', published: '已公开', failed: '发布失败', draft: '草稿',
}

export function galleryErrorMessage(error: unknown) {
  if (error instanceof GalleryRequestError && error.status === 429 && error.retryAfter > 0) {
    return t('画廊请求太频繁，请在 {seconds} 秒后重试。', { seconds: error.retryAfter })
  }
  return error instanceof Error ? t(error.message) : t('画廊请求失败，请稍后再试。')
}
