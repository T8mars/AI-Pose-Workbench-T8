import { useEffect, useState } from 'react'
import { t } from '@/i18n'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { applyRelay,canRelay,inspectRelay } from '@/lib/repairRelay'
import { reviewKey } from '@/lib/photoSurvey'
import { repairName } from '@/lib/photoSurveyLabels'
import { useStudio } from '@/store/studioStore'
import type { GenerationHistoryItem as Photo } from '@/types/gallery'
import { PhotoSurvey } from './PhotoSurvey'

export function RepairRelay({item}:{item:Photo}){
  const {history,privacyReady,privacyMarks}=useStudio()
  const [mode,setMode]=useState<'compare'|'survey'>()
  const edit=item.snapshot?.recipe.editBranch
  if(!privacyReady||edit?.target!=='mask'||!edit.surveyStamp||!canRelay(item,privacyMarks))return null
  const current=history.find(h=>h.id===item.id&&h.createdAt===item.createdAt&&h.imageUrl===item.imageUrl)
  const parent=history.find(h=>h.id===edit.parentId)
  if(!current||!canRelay(current,privacyMarks))return null
  const possible=parent&&canRelay(parent,privacyMarks)
  return <>
    <Button size="sm" variant="outline" onClick={()=>setMode('compare')} disabled={!possible}
      title={!possible?t('原图已移除或受限，无法接力。'):undefined}>{t('返修接力')}</Button>
    {mode==='compare'&&possible&&<Compare key={reviewKey(current)} parent={parent} child={current}
      close={()=>setMode(undefined)} review={()=>setMode('survey')}/>}
    {mode==='survey'&&<PhotoSurvey items={[current]} initialId={current.id} close={()=>setMode(undefined)}/>}
  </>
}

function Compare({parent,child,close,review}:{parent:Photo;child:Photo;close:()=>void;review:()=>void}){
  const [seen,setSeen]=useState<{parent:Photo;child:Photo;view:Awaited<ReturnType<typeof inspectRelay>>}>()
  const view=seen?.parent===parent&&seen.child===child?seen.view:undefined
  const [agree,setAgree]=useState(false)
  const [error,setError]=useState(false)
  const [busy,setBusy]=useState(false)
  useEffect(()=>{
    let active=true
    void inspectRelay(parent,child).then(result=>{if(active){setAgree(false);setSeen({parent,child,view:result})}}).catch(()=>{if(active)setError(true)})
    return ()=>{active=false}
  },[parent,child])
  async function transfer(){
    if(!view||busy||!agree||error)return
    setBusy(true)
    try{await applyRelay(parent,child,view.stamp,agree);review()}
    catch{setError(true)}
    finally{setBusy(false)}
  }
  return <Dialog open onOpenChange={open=>{if(!open&&!busy)close()}}>
    <DialogContent className="max-h-[92dvh] grid-cols-1 overflow-y-auto sm:max-w-4xl">
      <DialogHeader>
        <DialogTitle>{t('返修接力')}</DialogTitle>
        <DialogDescription>{t('先核对上一处效果。只把剩余框作为提醒带到新版，不改原版，不生成蒙版或自动提交。')}</DialogDescription>
      </DialogHeader>
      {error?<p role="alert" className="text-sm">{t('原图或标记已变化，无法沿用。请在新版重新框选。')}</p>:!view?<p>{t('核对中…')}</p>:<>
        <div className="grid grid-cols-2 gap-3">
          {[parent,child].map((photo,i)=><figure key={photo.id} className="min-w-0">
            <figcaption className="mb-1 text-center text-xs">{i?t('返修新版'):t('原成片')}</figcaption>
            <div className="flex h-[42dvh] items-center justify-center rounded-xl bg-muted/60">
              <div className="relative w-fit">
                <img alt={i?t('返修新版'):t('原成片')} src={photo.imageUrl} className="block max-h-[42dvh] max-w-full"/>
                {view.aligned&&view.points.map(({box},n)=><span key={n} className="pointer-events-none absolute border-2 border-amber-400 bg-amber-300/10" style={{
                  left:100*box.x+'%',top:100*box.y+'%',width:100*box.width+'%',height:100*box.height+'%',
                }} />)}
              </div>
            </div>
          </figure>)}
        </div>
        {view.existing?<p>{t('新版已有标记，保留现有选择。')}</p>:!view.aligned?<p role="alert">{t('尺寸或方向变化，必须在新版重新框选。')}</p>:
          !view.points.length?<p>{t('没有剩余待修区域。')}</p>:<>
          <p className="text-sm">{t('剩余 {n} 处',{n:view.points.length})} · {view.points.map(p=>repairName(p.kind)).join(' · ')}</p>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={agree} onChange={e=>setAgree(e.target.checked)}/>
            {t('上一处已修好，我已确认方向和裁切一致，所有余框都对齐。')}
          </label>
        </>}
      </>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" disabled={busy} onClick={close}>{t('取消')}</Button>
        <Button variant="outline" disabled={busy} onClick={review}>{t('直接查看新版')}</Button>
        <Button disabled={!view?.aligned||view.existing||!view.points.length||!agree||busy||error} onClick={()=>void transfer()}>{t('以新版继续')}</Button>
      </div>
    </DialogContent>
  </Dialog>
}
