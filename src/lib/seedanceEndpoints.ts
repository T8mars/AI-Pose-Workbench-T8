export const SEEDANCE_BASE_URL = 'https://www.zzai.app'
export const LEGACY_SEEDANCE_BASE_URL = 'https://api.seedance.nz'
export type SeedanceOrigin = typeof SEEDANCE_BASE_URL | typeof LEGACY_SEEDANCE_BASE_URL

export function isSeedanceOrigin(origin: string): origin is SeedanceOrigin {
  return origin === SEEDANCE_BASE_URL || origin === LEGACY_SEEDANCE_BASE_URL
}
export const SEEDANCE_IMAGE_PATH = '/v1/image/generations'
export const SEEDANCE_GALLERY_PATH = '/api/prompt-gallery/v1/mine-api'
export const SEEDANCE_UPLOAD_PATH = '/v1/files/upload'
export const SEEDANCE_UPLOAD_BYTES = 50_000_000

// These result hosts were observed returning images without browser CORS headers.
const SEEDANCE_MEDIA_ORIGINS = new Set([
  'https://media.seedance.nz',
  'https://ark-acg-ap-southeast-1.tos-ap-southeast-1.volces.com',
])

export function isSeedanceMediaOrigin(origin: string) {
  return SEEDANCE_MEDIA_ORIGINS.has(origin)
}
