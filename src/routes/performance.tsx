import { useEffect, useState, useSyncExternalStore } from 'react'
import { createFileRoute, Link } from '@tanstack/react-router'
import { ActivityIcon, CheckCircle2Icon, DownloadIcon, HardDriveIcon, ImagesIcon, RefreshCwIcon, ShieldCheckIcon, Trash2Icon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useStudio } from '@/store/studioStore'
import { historyImageUsage } from '@/lib/historyMedia'
import { clearIdlePreviews, previewUsage } from '@/lib/previewCache'
import { configureRuntime, isLowMemory, PREVIEW_BUDGETS, runtimeSample, runtimeSettings, watchRuntime } from '@/lib/runtimeHealth'
import { t } from '@/i18n'

export const Route = createFileRoute('/performance')({
  staticData:{ title:'存储与性能' },
  component:PerformancePage,
})

function size(bytes?:number) {
  if(bytes===undefined)return '—'
  if(bytes>=1024**3)return (bytes/1024**3).toFixed(2)+' GiB'
  if(bytes>=1024**2)return (bytes/1024**2).toFixed(1)+' MiB'
  return Math.ceil(bytes/1024)+' KiB'
}

function PerformancePage(){
  const {history,customFaces,customCostumes,customPoses}=useStudio()
  const prefs=useSyncExternalStore(watchRuntime,runtimeSettings)
  const sample=useSyncExternalStore(watchRuntime,runtimeSample)
  const [busy,setBusy]=useState(false)
  const [note,setNote]=useState('')
  const [refresh,setRefresh]=useState(0)
  const [http,setHttp]=useState<number>()
  const [storage,setStorage]=useState<StorageEstimate>()
  const bridge=window.workbenchHealth
  const previews=previewUsage()
  const media=historyImageUsage()
  useEffect(()=>{
    let active=true
    void bridge?.httpBytes().then(n=>{if(active)setHttp(n)}).catch(()=>{})
    void navigator.storage?.estimate().then(v=>{if(active)setStorage(v)}).catch(()=>{})
    return ()=>{active=false}
  },[bridge,refresh])
  const customize=(patch:Parameters<typeof configureRuntime>[0])=>{
    setNote(configureRuntime(patch)?t('偏好已保存'):t('本次生效，但无法写入偏好设置。'))
  }
  const act=async(action:'clear'|'report')=>{
    if(busy)return
    setBusy(true);setNote('')
    try{
      if(action==='clear'){
        clearIdlePreviews()
        await bridge?.clearHttp()
        setRefresh(i=>i+1)
        setNote(t('已释放闲置预览。打开中的预览会在关闭后释放。'))
      } else if(await bridge?.exportReport()) setNote(t('诊断报告已保存'))
    }catch{setNote(t('操作未完成，请重试。'))}
    finally{setBusy(false)}
  }
  const cards=[
    {icon:ActivityIcon,label:t('界面进程内存'),value:sample?sample.rendererMiB+' MiB':'—',
      detail:sample?t('系统可用 {n}',{n:size(sample.availableMiB*1024**2)}):t('仅桌面版可读取进程内存')},
    {icon:ImagesIcon,label:t('预览缓存估算'),value:size(previews.bytes),
      detail:t('当前预算 {n}',{n:size(previews.budget)})},
    {icon:HardDriveIcon,label:t('本地数据占用估算'),value:size(storage?.usage),
      detail:t('含个人图库、草稿与历史，不含程序文件')},
  ]
  const state=sample?.pressure
  return <div className="mx-auto w-full max-w-5xl space-y-5 pb-16">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-2xl font-semibold tracking-tight">{t('存储与性能')}</h1>
      <Button size="sm" variant="outline" onClick={()=>setRefresh(i=>i+1)}><RefreshCwIcon/>{t('刷新数据')}</Button>
    </header>
    <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
      {cards.map(({icon:Icon,label,value,detail})=><section key={label} className="rounded-2xl border bg-card p-5">
        <div className="flex items-center gap-2 text-sm text-muted-foreground"><Icon className="size-4"/>{label}</div>
        <div className="mt-3 text-2xl font-semibold tabular-nums">{value}</div>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">{detail}</p>
      </section>)}
    </div>
    <section className="divide-y rounded-2xl border bg-card px-5 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 py-4">
        <h2 className="flex items-center gap-2 font-semibold"><ShieldCheckIcon className="size-4"/>{t('内存保护')}</h2>
        {state&&<span className="rounded-md bg-muted px-2 py-1 text-xs">
          {{normal:t('运行正常'),trim:t('回收闲置预览'),warning:t('内存占用较高'),critical:t('暂停新提交')}[state]}
        </span>}
      </div>
      <div className="flex items-center justify-between gap-4 py-4">
        <label htmlFor="perf-low">{t('低内存模式')}<span className="mt-1 block text-xs leading-5 text-muted-foreground">
          {t('缩小列表预览，限制新任务并发，不改变出图分辨率。')}</span></label>
        <Switch id="perf-low" checked={isLowMemory()} onCheckedChange={low=>customize({low})}/>
      </div>
      <div className="flex items-center justify-between gap-4 py-4">
        <label htmlFor="perf-budget">{t('预览缓存上限')}<span className="mt-1 block text-xs leading-5 text-muted-foreground">
          {t('先释放最久未用的预览。低内存模式下预算降至 16 MiB。')}</span></label>
        <select id="perf-budget" className="rounded-lg border bg-background px-3 py-2" value={prefs.budget} onChange={e=>customize({budget:Number(e.target.value)})}>
          {PREVIEW_BUDGETS.map(n=><option key={n} value={n}>{n} MiB</option>)}
        </select>
      </div>
      <div className="flex items-center justify-between gap-4 py-4">
        <label htmlFor="perf-trim">{t('自动释放闲置预览')}<span className="mt-1 block text-xs leading-5 text-muted-foreground">
        {t('闲置 90 秒后释放，内存紧张时提前释放。')}</span></label>
        <Switch id="perf-trim" checked={prefs.autoTrim} onCheckedChange={autoTrim=>customize({autoTrim})}/>
      </div>
    </section>
    <section className="space-y-3 rounded-2xl border p-5 text-sm">
      <h2 className="font-semibold">{t('本地存储')}</h2>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link to="/history" className="underline underline-offset-4">{t('历史记录')} · {history.length}</Link>
        <span className="text-muted-foreground">{t('历史独立图像 {n} 张',{n:media.count})} · {size(media.bytes)}</span>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link to="/settings" className="underline underline-offset-4">{t('内置图库管理')}</Link>
        <span className="text-muted-foreground">{t('当前可见的自定义素材 {n} 项',{n:customFaces.items.length+customCostumes.items.length+customPoses.items.length})}</span>
      </div>
      {bridge&&<div className="flex justify-between"><span>{t('网络缓存')}</span><span className="tabular-nums">{size(http)}</span></div>}
      <p className="flex gap-2 rounded-xl bg-muted p-3 text-xs leading-5"><CheckCircle2Icon className="mt-0.5 size-4 shrink-0" />
        {t('仅清理闲置预览和桌面网络缓存，不删除原图、历史、草稿、任务、图库或密钥。')}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" disabled={busy} onClick={()=>act('clear')}><Trash2Icon/>{t('清理临时缓存')}</Button>
        {bridge&&<Button type="button" variant="outline" disabled={busy} onClick={()=>act('report')}><DownloadIcon/>{t('导出诊断报告')}</Button>}
      </div>
      {bridge&&<p className="text-xs leading-5 text-muted-foreground">{t('报告只包含版本、系统类型、内存采样和异常代码，不含图片、提示词、路径或密钥。')}</p>}
      <p role="status" className="text-sm">{note}</p>
    </section>
  </div>
}
