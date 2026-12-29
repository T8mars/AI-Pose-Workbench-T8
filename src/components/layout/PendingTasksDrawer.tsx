import { ManualPrivacyTag } from '@/components/common/ManualPrivacyTag'
import { isMarked,jobIsPrivate,recipeIsPrivate } from '@/lib/manualPrivacy'
import { Link } from '@tanstack/react-router'
import { ClipboardListIcon, CopyIcon } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { projectTaskDiagnostics, type DiagnosticTaskRow } from '@/lib/pendingTasks'
import { shareTaskDiagnostic, taskRecovery, taskTimeline, TASK_MILESTONE_LABEL, TASK_STATE_LABEL } from '@/lib/taskDiagnostics'
import { recipeHasRestrictedReference } from '@/lib/generationPrivacy'
import { toast } from '@/lib/notifications'
import { PROVIDER_META } from '@/services/aiGenerator'
import { useStudio } from '@/store/studioStore'
import { t } from '@/i18n'

export function PendingTasksDrawer() {
  const { seedanceBatch, activeTask, isTrackingSingleTask, resumeGeneration, hydrated,safeMode,privacyMarks,privacyReady } = useStudio()
  const [open, setOpen] = useState(false)
  const [receipt,setReceipt]=useState('')
  const [tab,setTab]=useState<'pending'|'recent'>('pending')
  const groups=projectTaskDiagnostics(seedanceBatch.batches,seedanceBatch.paused,activeTask,isTrackingSingleTask,seedanceBatch.rescueImages)
  const count = groups.attention.length + groups.pending.length
  const [limit,setLimit] = useState(40)
  const rows = tab === 'pending' ? [...groups.attention,...groups.pending] : groups.recent

  async function copy(id: string) {
    try { await navigator.clipboard.writeText(id); toast.success(t('已复制任务编号')) }
    catch { toast.error(t('无法复制，请手动选择任务编号。')) }
  }

  async function copyReceipt(row:DiagnosticTaskRow,hidden:boolean) {
    const safe=shareTaskDiagnostic(row.diagnostic,hidden)
    setReceipt(safe)
    try { await navigator.clipboard.writeText(safe); toast.success(t('已复制脱敏回执')) }
    catch { toast.error(t('无法复制，请手动复制脱敏回执。')) }
  }

  return <Dialog open={open} onOpenChange={value=>{setOpen(value);if(!value){setReceipt('');setTab('pending');setLimit(40)}}}>
    <DialogTrigger asChild>
      <Button type="button" size="sm" variant="outline" aria-label={t('待处理任务')} title={t('待处理任务')}>
        <ClipboardListIcon />
        <span className="hidden @2xl/header:inline">{t('待处理任务')}</span>
        <span className={groups.attention.length ? 'font-semibold tabular-nums text-amber-700 dark:text-amber-300' : 'tabular-nums'}>{count}</span>
      </Button>
    </DialogTrigger>
    <DialogContent className="fixed inset-y-0 right-0 left-auto top-0 h-dvh max-h-dvh w-full max-w-sm translate-x-0 translate-y-0 content-start overflow-y-auto rounded-none sm:max-w-md">
      <DialogHeader className="pr-6">
        <DialogTitle>{t('待处理任务')}</DialogTitle>
        <DialogDescription>{t('这里只查看本机任务。打开详情不会重新提交。')}</DialogDescription>
      </DialogHeader>
      <div className="flex gap-2">
        <Button type="button" size="sm" variant={tab==='pending'?'secondary':'outline'} aria-pressed={tab==='pending'} onClick={()=>{setTab('pending');setReceipt('')}}>{t('待处理')} ({count})</Button>
        <Button type="button" size="sm" variant={tab==='recent'?'secondary':'outline'} aria-pressed={tab==='recent'} onClick={()=>{setTab('recent');setReceipt('')}}>{t('近期结果')} ({groups.recent.length})</Button>
      </div>
      {seedanceBatch.error && <p role="alert" className="break-words text-sm text-destructive">{t('任务操作未完成，请到任务详情查看。')}</p>}
      {receipt && <label className="space-y-1 text-xs"><span>{t('脱敏回执')}</span>
        <textarea readOnly value={receipt} aria-label={t('脱敏回执')} rows={5}
          className="block w-full resize-y rounded border bg-background px-2 py-1 font-mono" />
      </label>}
      {!hydrated || !seedanceBatch.ready || !privacyReady ? <p role="status">{t('正在读取任务记录…')}</p> : !rows.length
        ? <p className="text-sm text-muted-foreground">{t(tab==='pending'?'暂无待处理任务':'暂无近期结果')}</p>
        : <ul className="space-y-2">
          {rows.slice(0,limit).map((row,index) => {
            const batch=seedanceBatch.batches.find(entry=>entry.id===row.batchId)
            const item=batch?.items.find(entry=>entry.id===row.key)
            const source=(item?.variant?.snapshot||batch?.snapshot||activeTask?.snapshot)?.recipe
            const privateRow=Boolean(item?.resultId && isMarked(privacyMarks,'result',item.resultId)) ||
              !!source&&(jobIsPrivate(row.key,source,privacyMarks)||recipeHasRestrictedReference(source))
            const hidden=safeMode&&privateRow
            const meta = row.provider ? PROVIDER_META[row.provider] : undefined
            const model = meta?.models.find(entry => entry.value === row.model)?.label || row.model
            const action=taskRecovery(row.diagnostic,row.memory)
            const stages=hidden?[]:taskTimeline(row.diagnostic.stages)
            return <li key={row.key} className="space-y-2 text-sm">
              {tab === 'pending' && index === 0 && groups.attention.length > 0 &&
                <h3 className="font-semibold">{t('需要你处理')} ({groups.attention.length})</h3>}
              {tab === 'pending' && index === groups.attention.length &&
                <h3 className="font-semibold">{t('正在处理')} ({groups.pending.length})</h3>}
              <div className="space-y-2 rounded-lg border p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium">{meta ? t(meta.name) : t('生成任务')}</span>
                <span className={row.diagnostic.state === 'unknown' ? 'text-destructive' : 'text-muted-foreground'}>{t(TASK_STATE_LABEL[row.diagnostic.state])}</span>
              </div>
              {row.folderIssue && <p className="text-xs text-amber-700 dark:text-amber-300">{t('成片目录写入未完成，请打开任务详情。')}</p>}
              {action==='hold' && <p className="text-xs text-muted-foreground">{t('移回只保存在本机，不会自动重发。')}</p>}
              {batch && <ManualPrivacyTag kind="job" id={row.key} inherited={recipeIsPrivate(source,privacyMarks)} />}
              {!hidden && model && <p className="break-all text-xs">{model}</p>}
              {stages.length>0 && <details className="text-xs text-muted-foreground">
                <summary className="cursor-pointer">{t('本机阶段记录')}</summary>
                <ol className="space-y-1 py-1">{stages.map(stage=><li key={stage.event}>
                  {t(TASK_MILESTONE_LABEL[stage.event])} · <time dateTime={new Date(stage.time).toISOString()}>{new Date(stage.time).toLocaleString()}</time>
                </li>)}</ol>
              </details>}
              {row.taskId && !hidden && <div className="flex flex-wrap items-center gap-1">
                <code className="select-all break-all text-xs">{row.taskId}</code>
                <Button type="button" size="icon-sm" variant="ghost" aria-label={t('复制任务编号')} onClick={() => void copy(row.taskId!)}><CopyIcon /></Button>
              </div>}
              <div className="flex flex-wrap gap-1">
                {action==='hold' && row.batchId &&
                  <Button type="button" size="sm" variant="outline" onClick={()=>{setTab('pending');void seedanceBatch.drive({requeueLimited:row.key})}}>{t('移回本地待提交')}</Button>}
                {action==='lookup' && <Button type="button" size="sm" variant="outline" onClick={()=>{
                  if(row.batchId)void seedanceBatch.drive({manual:true,resume:row.key});else void resumeGeneration()
                }}>{t('查询原任务')}</Button>}
                {action==='save-only' && !hidden && <Button type="button" size="sm" variant="outline" onClick={()=>void seedanceBatch.drive({saveFetched:row.key})}>{t('仅补保存')}</Button>}
                <Button type="button" size="sm" variant="outline" onClick={()=>void copyReceipt(row,privateRow)}>{t('复制脱敏回执')}</Button>
                <Button asChild type="button" variant="outline" size="sm">
                  <Link to="/studio" search={{ batch: row.batchId, item: row.batchId ? row.key : undefined }} hash={row.batchId ? 'studio-batch-results' : 'studio-legacy-task'} onClick={() => {setOpen(false);setReceipt('');setTab('pending')}}>
                    {t(action==='reconcile'?'核对原任务编号':'查看任务详情')}{row.position ? ' #' + row.position : ''}
                  </Link>
                </Button>
              </div>
              </div>
            </li>
          })}
        </ul>}
      {hydrated && privacyReady && seedanceBatch.ready && rows.length > limit &&
        <Button variant="outline" onClick={()=>setLimit(n=>n+40)}>{t('加载更多')}</Button>}
    </DialogContent>
  </Dialog>
}
