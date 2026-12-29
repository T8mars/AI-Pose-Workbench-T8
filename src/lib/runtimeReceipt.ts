export type RuntimeMode = 'desktop' | 'launcher' | 'web'
export type GalleryMode = 'full' | 'starter' | 'setup'
export type DesktopRuntimeInfo = {
  version: string
  executable: string
  profile: string
  galleryPath: string | null
  galleryMode: GalleryMode
  update?: {stage:'downloading'|'preparing'|'ready'; version:string}
}

export function runtimeVersion(value: unknown): string | undefined {
  return typeof value === 'string' && /^(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})\.(0|[1-9]\d{0,4})(?:-[a-z0-9.-]{1,32})?$/i.test(value) ? value : undefined
}

export function isLoopbackEntry(url: string): boolean {
  try {
    const target = new URL(url)
    return (target.protocol === 'http:' || target.protocol === 'https:') &&
      ['127.0.0.1', '[::1]', 'localhost'].includes(target.hostname)
  } catch { return false }
}

export function runtimeReceipt(info: {
  kind: RuntimeMode; pageVersion?: string; nativeVersion?: string; entry: string; galleryMode?: GalleryMode
}) {
  const target = URL.canParse(info.entry) ? new URL(info.entry) : undefined
  const entry = target && isLoopbackEntry(info.entry) ? target.origin : 'redacted'
  const gallery = info.galleryMode && ['full', 'starter', 'setup'].includes(info.galleryMode) ? info.galleryMode : 'unknown'
  return [
    'AI Pose Workbench / runtime',
    'mode: ' + (['desktop', 'launcher', 'web'].includes(info.kind) ? info.kind : 'web'),
    'page: ' + (runtimeVersion(info.pageVersion) ?? 'unknown'),
    'launcher: ' + (runtimeVersion(info.nativeVersion) ?? 'unknown'),
    'entry: ' + entry,
    'gallery: ' + gallery,
  ].join('\n')
}
