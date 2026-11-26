import { useEffect, useState } from 'react'
import { t } from '@/i18n'

export function StarterGalleryBanner() {
  const [starter, setStarter] = useState<{ phase?: string }>()
  useEffect(() => {
    if (!(window as Window & { desktopRestart?: unknown }).desktopRestart) return
    const controller = new AbortController()
    void fetch('/__desktop/gallery', { cache: 'no-store', signal: controller.signal })
      .then(async response => {
        if (!response.ok) return
        const state = await response.json()
        if (state?.mode === 'starter') setStarter({ phase: state.phase })
      }).catch(() => {})
    return () => controller.abort()
  }, [])
  if (!starter) return null
  return <aside className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/35 px-4 py-2 text-xs" aria-label={t('随包图库')}>
    <div><strong>{t('正在使用随包图库')}</strong> · {t('选图、预览和复制提示词不需要联网。')}
      {starter.phase === 'corrupt' && <p className="text-muted-foreground">{t('原图库暂不可读，未覆盖原目录。')}</p>}
    </div>
    <a className="font-medium underline underline-offset-2" href="/setup.html">{t('同步或选择完整图库')}</a>
  </aside>
}
