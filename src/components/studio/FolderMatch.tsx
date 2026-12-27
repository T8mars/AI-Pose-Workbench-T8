import { useEffect, useRef, useState } from 'react'
import { t } from '@/i18n'
import { Button } from '@/components/ui/button'
import { Dialog,DialogContent,DialogDescription,DialogHeader,DialogTitle } from '@/components/ui/dialog'
import { adoptChoice, inspectChoice, type Comparison, type FolderOrigin } from '@/lib/folderBridge'
import { exposureName } from '@/lib/passedPhotos'
import type { FolderDecision } from '@/lib/folderSurvey'
import type { Reviews } from '@/lib/photoSurvey'
import type { GenerationHistoryItem } from '@/types/gallery'

export function FolderMatch({source,item,finish,close}:{
  source:FolderOrigin; item:GenerationHistoryItem; finish:(marks:FolderDecision,reviews:Reviews)=>void; close:()=>void
}) {
  const [view,setView]=useState<Comparison>()
  const [failure,setFailure]=useState(false)
  const [busy,setBusy]=useState(false)
  const applying=useRef(false)
  const {proof}=source
  const [origin]=useState(source)
  useEffect(()=>{
    let live=true
    void inspectChoice(origin,item).then(result=>{if(live)setView(result)}).catch(()=>{if(live)setFailure(true)})
    return ()=>{live=false}
  },[origin,item])
  async function apply(from:'history'|'directory'){
    if(!view||failure||applying.current)return
    applying.current=true
    setBusy(true)
    try{
      const next=await adoptChoice(origin,item,view,from)
      finish(next.directory,next.reviews)
    }catch{setFailure(true)}
    finally{setBusy(false);applying.current=false}
  }
  return <Dialog open onOpenChange={open=>{if(!busy&&!open)close()}}>
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{t('比较标记')} · {exposureName(proof.round,proof.copy)}</DialogTitle>
        <DialogDescription>{t('只核对此份的任务、轮次、份次和原图摘要。采用一侧只改变另一侧的通过状态。')}</DialogDescription>
      </DialogHeader>
      {failure?<p role="alert">{t('原图不一致、不可用或记录已变。未同步标记。')}</p>:!view?<p>{t('核对中…')}</p>:<>
        <p className="text-sm">{t('同一原图')} · {t('目录')}：{view.directory?t('已通过'):t('未通过')} · {t('历史记录')}：{view.history?t('已通过'):t('未通过')}</p>
        {view.directory===view.history?<p>{t('标记相同，无需更改。')}</p>:<>
          <p className="text-xs text-muted-foreground">{t('只改这一张，不会取消同轮其他份。将历史改为通过时，会收起返修框。')}</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={busy} onClick={()=>void apply('directory')}>{t('采用目录选择')}</Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={()=>void apply('history')}>{t('采用历史选择')}</Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={close}>{t('取消')}</Button>
          </div>
        </>}
      </>}
    </DialogContent>
  </Dialog>
}

// A verified disk row may belong to one of several batches. Re-verify the
// single file and its current history counterpart before showing either mark.
export function CompareFolderMark({source,item,busy,update}:{
  source:Omit<FolderOrigin,'live'>;item:GenerationHistoryItem;busy:boolean;update:(next:Reviews)=>void
}){
  const [active,setActive]=useState<FolderOrigin>()
  const mounted=useRef(false)
  useEffect(()=>{
    mounted.current=true
    return ()=>{mounted.current=false}
  },[])
  const {proof}=source
  return <>
    <Button variant="ghost" size="xs" disabled={busy} className="max-w-full self-start text-muted-foreground"
      aria-label={t('比较标记')+' · '+exposureName(proof.round,proof.copy)}
      onClick={()=>setActive({...source,live:()=>mounted.current})}>{t('历史与目录 · 比较标记')}</Button>
    {active&&<FolderMatch source={active} item={item}
      close={()=>setActive(undefined)} finish={(_,next)=>{setActive(undefined);update(next)}}/>}
  </>
}
