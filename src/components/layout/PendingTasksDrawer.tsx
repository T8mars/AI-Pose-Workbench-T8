import { Link } from '@tanstack/react-router'
import { ClipboardListIcon, CopyIcon } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { projectPendingTasks, type PendingPhase } from '@/lib/pendingTasks'
import { toast } from '@/lib/notifications'
import { PROVIDER_META } from '@/services/aiGenerator'
import { useStudio } from '@/store/studioStore'
import { t } from '@/i18n'

const labels: Record<PendingPhase, string> = {
  queued: '未提交', preparing: '正在准备参考图', submitting: '提交中', running: '正在跟踪', paused: '已暂停', attention: '待恢复查询', unknown: '提交回执待核对',
}

export function PendingTasksDrawer() {
  const { seedanceBatch, activeTask, isTrackingSingleTask, hydrated } = useStudio()
  const [open, setOpen] = useState(false)
  const rows = projectPendingTasks(seedanceBatch.batches, seedanceBatch.paused, activeTask, isTrackingSingleTask)

  async function copy(id: string) {
    try { await navigator.clipboard.writeText(id); toast.success(t('已复制任务编号')) }
    catch { toast.error(t('无法复制，请手动选择任务编号。')) }
  }

  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild>
      <Button type="button" size="sm" variant="outline" aria-label={t('待处理任务')} title={t('待处理任务')}>
        <ClipboardListIcon />
        <span className="hidden @2xl/header:inline">{t('待处理任务')}</span>
        <span className="tabular-nums">{rows.length}</span>
      </Button>
    </DialogTrigger>
    <DialogContent className="fixed inset-y-0 right-0 left-auto top-0 h-dvh max-h-dvh w-full max-w-sm translate-x-0 translate-y-0 content-start overflow-y-auto rounded-none sm:max-w-md">
      <DialogHeader className="pr-6">
        <DialogTitle>{t('待处理任务')}</DialogTitle>
        <DialogDescription>{t('这里只查看本机任务。打开详情不会重新提交。')}</DialogDescription>
      </DialogHeader>
      {!hydrated || !seedanceBatch.ready ? <p role="status">{t('正在读取任务记录…')}</p> : !rows.length
        ? <p className="text-sm text-muted-foreground">{t('暂无待处理任务')}</p>
        : <ul className="space-y-2">
          {rows.map(row => {
            const meta = row.provider ? PROVIDER_META[row.provider] : undefined
            const model = meta?.models.find(entry => entry.value === row.model)?.label || row.model
            return <li key={row.key} className="space-y-2 rounded-lg border p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium">{meta ? t(meta.name) : t('生成任务')}</span>
                <span className={row.phase === 'unknown' ? 'text-destructive' : 'text-muted-foreground'}>{t(labels[row.phase])}</span>
              </div>
              {model && <p className="break-all text-xs">{model}</p>}
              {row.phase === 'unknown' && <p className="text-xs text-muted-foreground">{t('先到渠道核对任务编号，不要重新提交。')}</p>}
              {row.taskId && <div className="flex flex-wrap items-center gap-1">
                <code className="select-all break-all text-xs">{row.taskId}</code>
                <Button type="button" size="icon-sm" variant="ghost" aria-label={t('复制任务编号')} onClick={() => void copy(row.taskId!)}><CopyIcon /></Button>
              </div>}
              <Button asChild type="button" variant="outline" size="sm">
                <Link to="/studio" search={{ batch: row.batchId, item: row.batchId ? row.key : undefined }} hash={row.batchId ? 'studio-batch-results' : 'studio-legacy-task'} onClick={() => setOpen(false)}>
                  {t('查看任务详情')}{row.position ? ' #' + row.position : ''}
                </Link>
              </Button>
            </li>
          })}
        </ul>}
    </DialogContent>
  </Dialog>
}
