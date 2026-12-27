import { useEffect, useMemo, useRef, useState } from 'react'
import { t } from '@/i18n'
import { seriesStatus, checkSeries, type PlanCheck } from '@/lib/seriesStatus'
import { useStudio } from '@/store/studioStore'
import { Button } from '@/components/ui/button'
import { PhotoSurvey } from './PhotoSurvey'
import type { FolderOrigin } from '@/lib/folderBridge'

export function PlanSurvey({planId,close,locate}:{planId:string;close:()=>void;locate?:(batch:string,item:string)=>boolean}) {
  const [moved,setMoved]=useState(false)
  const {seedanceBatch:queue,history,privacyMarks,privacyReady}=useStudio()
  const [check,setCheck]=useState<PlanCheck>()
  const [busy,setBusy]=useState(false)
  const mounted=useRef(false)
  const report=useMemo(()=>privacyReady?seriesStatus(planId,queue.batches,queue.shoots,history,privacyMarks,check):undefined,
    [planId,queue.batches,queue.shoots,history,privacyMarks,privacyReady,check])
  useEffect(()=>{
    mounted.current=true
    return ()=>{mounted.current=false}
  },[])
  async function verify(){
    if(!report||busy)return
    setBusy(true)
    try{
      const result=await checkSeries(report.id,report.folders,()=>mounted.current)
      if(mounted.current)setCheck(result)
    }finally{if(mounted.current)setBusy(false)}
  }
  const origins=new Map<string,Omit<FolderOrigin,'live'>>()
  if(report&&check&&report.id===check.id){
    for(const batch of report.folders){
      for(const row of check.scans.get(batch.id)??[]){
        if(row.proof&&row.inHistory)origins.set(row.id,{batch,proof:row.proof})
      }
    }
  }
  const summary=report?<div className="rounded-xl bg-muted/60 p-2 text-xs">
    <div className="flex flex-wrap items-center gap-2 tabular-nums">
      <b>{t('同一计划 · {b} 批 · 已入队 {n} 份',{b:report.batches,n:report.all})}</b>
      <span>{t('已出图 {d} · 记录落盘 {s} · 可从历史交付 {n}',{d:report.done,s:report.saved,n:report.photos.length})}</span>
      {!!report.folders.length&&<>
        <b>{report.checked===undefined?t('未核对磁盘'):t('文件核验通过 {n}',{n:report.checked})}</b>
        {window.batchOutput?.catalog&&<Button size="xs" variant="outline" onClick={()=>void verify()} disabled={busy}>
          {busy?t('核对中…'):t('核对本机目录')}</Button>}
      </>}
      {!!report.archived&&<b>{t('已移出队列 {n} 份，未合并',{n:report.archived})}</b>}
    </div>
    {!!report.issues.length&&<details className="mt-1">
      <summary className="cursor-pointer">{t('查看差额与异常 ({n})',{n:report.issues.length})}</summary>
      <p className="py-1 text-muted-foreground">{t('仅核对现有记录。目录原图请回各批选片；不会自动补拍。')}</p>
      <div className="flex max-h-24 flex-wrap gap-1 overflow-auto">
        {report.issues.map(({name,issue,target})=>locate&&target?
          <button type="button" className="rounded bg-background p-1 text-left underline underline-offset-2" key={name}
            aria-label={t('转到原批次：{name} · {issue}',{name,issue:t(issue)})}
            onClick={()=>setMoved(!locate(target.batch,target.item))}>{name} · {t(issue)} ↗</button>:
          <span className="rounded bg-background p-1" key={name}>{name} · {t(issue)}</span>)}
        {moved&&<span role="alert">{t('原批次已变化，请重新打开。')}</span>}
      </div>
    </details>}
  </div>:<p role="alert" className="text-sm text-destructive">{t('回执缺失、重复或不匹配，无法安全合并。请回原批次查看。')}</p>
  return <PhotoSurvey items={report?.photos??[]} seriesHeader={summary} origins={origins} close={close}/>
}
