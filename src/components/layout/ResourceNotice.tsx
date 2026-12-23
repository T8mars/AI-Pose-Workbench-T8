import { useEffect, useSyncExternalStore } from 'react'
import { Link } from '@tanstack/react-router'
import { TriangleAlertIcon } from 'lucide-react'
import { t } from '@/i18n'
import { runtimeSample, startRuntimeMonitor, watchRuntime } from '@/lib/runtimeHealth'
import { toast } from '@/lib/notifications'

export function ResourceNotice() {
  const sample=useSyncExternalStore(watchRuntime,runtimeSample)
  useEffect(()=>startRuntimeMonitor(),[])
  useEffect(()=>{
    if(sample?.recovered) toast.info(t('工作台已重新载入，请核对草稿和任务状态。未自动重提。'))
  },[sample?.recovered])
  if(!sample || !['warning','critical'].includes(sample.pressure)) return null
  return <aside role="alert" className="flex flex-wrap items-center gap-2 border-b bg-amber-50 px-5 py-3 text-sm text-amber-950 dark:bg-amber-950 dark:text-amber-100">
    <TriangleAlertIcon aria-hidden className="size-4" />
    <strong>{t('内存占用较高')}</strong>
    <span>{sample.pressure==='critical'?t('已暂停新提交，已有任务仍可查询。'):t('已减少预览加载，请保存当前工作。')}</span>
    <Link to="/performance" className="ml-auto underline underline-offset-4">{t('存储与性能')}</Link>
  </aside>
}
