import { BookmarkIcon } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { useStudio } from '@/store/studioStore'
import type { GenerationHistoryItem } from '@/types/gallery'
import { t } from '@/i18n'
import { toast } from '@/lib/notifications'

export function RetainHistoryButton({ item }: { item: GenerationHistoryItem }) {
  const { retainHistoryItem } = useStudio()
  const [saving, setSaving] = useState(false)
  return <Button type="button" size="sm" variant={item.retained ? 'secondary' : 'outline'} aria-pressed={Boolean(item.retained)}
    disabled={saving} onClick={async () => {
      setSaving(true)
      try { await retainHistoryItem(item.id, !item.retained) }
      catch (error) { toast.error(t(error instanceof Error ? error.message : '历史记录保存失败')) }
      finally { setSaving(false) }
    }}>
    <BookmarkIcon fill={item.retained ? 'currentColor' : 'none'} />{t(item.retained ? '已保留成片' : '保留成片')}
  </Button>
}
