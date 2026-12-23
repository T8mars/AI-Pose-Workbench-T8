import { Button } from '@/components/ui/button'
import { t } from '@/i18n'
import { useStudio } from '@/store/studioStore'

// Used in place of both the studio editor and the gallery's floating dock.
// In particular, do not mount hidden images while local privacy marks load.
export function DraftNotice() {
  const { storageError, hydrated, privacyReady, draftLocked, requestUnlockNsfw, clearRecipe } = useStudio()
  if (storageError) return <div role="alert" className="rounded-xl border p-4 text-sm">
    <p>{t('无法读取浏览器存储，已暂停生成以保护待确认任务；请恢复存储后刷新')}</p>
    <Button type="button" size="sm" className="mt-3" onClick={()=>window.location.reload()}>{t('刷新数据')}</Button>
  </div>
  if (!hydrated || !privacyReady) return <p role="status" className="text-sm text-muted-foreground">
    {hydrated ? t('正在读取本地隐私标签…') : t('正在读取历史记录…')}
  </p>
  if (!draftLocked) return null
  return <div role="status" className="flex flex-wrap items-center gap-3 rounded-xl border bg-card p-4 text-sm">
    <p className="mr-auto">{t('这份草稿含私密内容，请先解锁当前会话。')}</p>
    <Button type="button" size="sm" variant="outline" onClick={clearRecipe}>{t('空白配方')}</Button>
    <Button type="button" size="sm" onClick={()=>requestUnlockNsfw()}>{t('解锁当前会话')}</Button>
  </div>
}
