import { useState } from 'react'
import { LockKeyholeIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { t } from '@/i18n'
import { toast } from '@/lib/notifications'
import { isMarked, type PrivacyKind } from '@/lib/manualPrivacy'
import { useStudio } from '@/store/studioStore'

export function ManualPrivacyTag({kind,id,inherited=false}: {kind:PrivacyKind;id:string;inherited?:boolean}) {
  const {privacyMarks,privacyReady,setPrivacyMark}=useStudio()
  const [pending,setPending]=useState(false)
  const marked=isMarked(privacyMarks,kind,id)
  const restricted=marked||inherited
  const label=restricted?t('私密 · 仅本机'):t('未标记')
  const action=marked?t('移除私密标记'):t('标为私密')
  async function change() {
    if (pending || !privacyReady || inherited && !marked) return
    if (marked && !window.confirm(t('移除本条手动私密标记？原素材上的私密标记仍然有效。'))) return
    setPending(true)
    try {
      await setPrivacyMark(kind,id,!marked)
      toast.success(marked?t('已移除本条私密标记。'):t('已设为私密。已发出的任务不会被撤回。'))
    } catch { toast.error(t('无法保存此隐私标签。')) }
    finally { setPending(false) }
  }
  return <div className="flex min-w-0 flex-wrap items-center gap-1 text-xs">
    <span className="text-muted-foreground">{label}</span>
    {(!inherited||marked) && <Button type="button" size="sm" className="h-7 px-1.5" variant="ghost" disabled={pending||!privacyReady} onClick={()=>void change()}>
      <LockKeyholeIcon className="size-3.5" />{action}
    </Button>}
  </div>
}
