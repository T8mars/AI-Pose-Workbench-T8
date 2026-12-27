import { useLayoutEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { t } from '@/i18n'
import { idbRead, idbUpdate } from '@/lib/idbStorage'
import { FIT, readReviews, reviewKey, SURVEY_KEY, type Reviews } from '@/lib/photoSurvey'
import { surveyText as tr } from '@/lib/photoSurveyLabels'
import { applyRoundChoice, roundIdentity, type Round } from '@/lib/surveyRounds'
import type { GenerationHistoryItem } from '@/types/gallery'
import { PhotoSurveyViewport } from './PhotoSurveyViewport'
import type { FolderOrigin } from '@/lib/folderBridge'
import { CompareFolderMark } from './FolderMatch'

export function HistoryRoundReview({groups,reviews,history,busy,setBusy,update,origins}:{
  origins?:Map<string,Omit<FolderOrigin,'live'>>
  groups:Round[];reviews:Reviews;history:readonly GenerationHistoryItem[]
  busy:boolean;setBusy:(b:boolean)=>void;update:(marks:Reviews)=>void
}){
  const [round,setRound]=useState(groups[0].round)
  const [undo,setUndo]=useState<{group:string;before:Reviews}>()
  const [error,setError]=useState(false)
  const [view,setView]=useState(FIT)
  const lock=useRef(false)
  const index=Math.max(0,groups.findIndex(group=>group.round===round))
  const active=groups[index]
  const previous=undo&&groups.find(group=>roundIdentity(group)===undo.group)
  const scroll=useRef<HTMLDivElement>(null)
  useLayoutEffect(()=>{scroll.current?.scrollTo({top:0})},[active.round])
  function next(){if(index+1<groups.length)setRound(groups[index+1].round)}
  async function commit(group:Round,change:{id:string}|{restore:Reviews}){
    if(busy||lock.current)return
    lock.current=true;setBusy(true);setError(false)
    try{
      const saved=await idbUpdate<Reviews>(SURVEY_KEY,raw=>applyRoundChoice(raw,reviews,group,change,history))
      update(saved)
      if('restore' in change){setUndo(undefined);setRound(group.round)}
      else{setUndo({group:roundIdentity(group),before:reviews});next()}
    }catch{
      setError(true);setUndo(undefined)
      update(await idbRead<Reviews>(SURVEY_KEY).then(readReviews).catch(()=>reviews))
    }finally{setBusy(false);lock.current=false}
  }
  return <>
    <div ref={scroll} className="min-h-0 min-w-0 overflow-auto">
      <div key={active.round} className={'grid min-h-full auto-rows-fr gap-2 '+(active.slots.length>2?'grid-cols-2 md:grid-cols-4':'grid-cols-2')}>
        {active.slots.map((item,i)=>{
          const name=t('第 {n} 轮',{n:active.round})+' · '+tr('第 ','Copy ','สำเนา ')+(i+1)+tr(' 份','','')
          const origin=item&&origins?.get(item.id)
          const pass=!!item&&reviews[reviewKey(item)]?.pass
          return <article key={i} aria-label={name} className="flex min-h-52 min-w-0 flex-col overflow-hidden rounded-xl border">
            {item?<PhotoSurveyViewport imageUrl={item.imageUrl} alt={name} drawing={false} view={view} onView={setView}
              onBox={()=>{}} activate={()=>{}}/>:<div className="grid flex-1 place-items-center bg-muted text-xs">
              {tr('本份不可用','Copy unavailable','สำเนาไม่พร้อม')}</div>}
            <div className="flex flex-wrap items-center justify-between gap-2 p-2 text-xs"><b>{name}</b>
              {origin&&<CompareFolderMark source={origin} item={item!} busy={busy}
                update={next=>{setUndo(undefined);update(next)}}/>}
              {item&&<Button variant={pass?'default':'outline'} size="sm" disabled={busy} aria-pressed={!!pass}
                onClick={()=>void commit(active,{id:item.id})}>{pass?tr('已选','Selected','เลือกแล้ว'):tr('选这张','Pick','เลือกรูปนี้')}</Button>}
            </div>
          </article>
        })}
      </div>
    </div>
    <div className="flex flex-wrap items-center justify-center gap-2 text-xs">
      <span className="mr-auto text-muted-foreground">{tr('仅在本组可用成片中替换本轮通过项，选后自动前进。','Replace passes for available copies in this round, then advance.','แทนที่รูปที่ผ่านในรอบนี้เฉพาะรูปที่ใช้ได้ แล้วไปรอบถัดไป')}</span>
      {error&&<span role="alert" className="text-destructive">{tr('标记有变动，未保存。','Review changed. Not saved.','เครื่องหมายเปลี่ยน ยังไม่ได้บันทึก')}</span>}
      <Button size="sm" variant="ghost" disabled={busy} onClick={()=>setView(FIT)}>{t('重置')}</Button>
      <Button size="sm" variant="outline" disabled={!previous||busy} onClick={()=>undo&&previous&&void commit(previous,{restore:undo.before})}>{tr('撤销选片','Undo pick','ยกเลิกการเลือก')}</Button>
      <Button size="sm" variant="outline" disabled={busy||!index} onClick={()=>setRound(groups[index-1].round)}>{tr('上一轮','Previous round','รอบก่อน')}</Button>
      <span>{index+1} / {groups.length}</span>
      <Button size="sm" variant="outline" disabled={busy||index+1>=groups.length} onClick={next}>{tr('跳过本轮','Skip round','ข้ามรอบนี้')}</Button>
    </div>
  </>
}
