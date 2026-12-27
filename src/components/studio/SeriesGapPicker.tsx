import { useEffect, useState } from 'react'
import { poseImagePath, referenceImageUrl, validDepthPath } from '@/lib/recipeImages'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog,DialogTitle,DialogContent,DialogDescription } from '@/components/ui/dialog'
import { galleryMatcher } from '@/lib/gallerySearch'
import { actionKey,itemKey,photoTitle,type PhotoItem,type PhotoSlot } from '@/lib/photoPlan'
import { slotNames } from '@/lib/photoPools'
import { t,useLang } from '@/i18n'
import { Mini } from './PhotoRange'
import type { PoseItem } from '@/types/gallery'

export function SeriesGapPicker({slot,round,items,current,views=[],onLocate,onSelect,onClose}:{
  slot:PhotoSlot;round:number;items:(PhotoItem|null)[];current?:PhotoItem|null;views?:PoseItem[]
  onLocate:(round:number)=>void
  onSelect:(item:PhotoItem)=>{message:string;round?:number}|undefined;onClose:()=>void
}){
  const [text,setText]=useState('')
  const [limit,setLimit]=useState(30)
  const [error,setError]=useState<{message:string;round?:number}>()
  const [selected,pick]=useState<PhotoItem>()
  const depth=selected&&'体系' in selected&&selected.useDepth&&selected.source!=='upload'?selected:undefined
  const [checked,setChecked]=useState<{pose:PoseItem;ok:boolean}>()
  useEffect(()=>{
    if(!depth||!validDepthPath(depth))return
    let live=true
    const img=new Image()
    img.src=referenceImageUrl(poseImagePath(depth))
    void img.decode().then(()=>{if(live)setChecked({pose:depth,ok:true})},
      ()=>{if(live)setChecked({pose:depth,ok:false})})
    return ()=>{live=false}
  },[depth])
  const missing=depth&&(!validDepthPath(depth)||checked?.pose===depth&&!checked.ok)
  const pending=depth&&!missing&&checked?.pose!==depth
  const matches=galleryMatcher(text,useLang())
  const list=items.filter((x):x is PhotoItem=>!!x&&matches(x))
  const pose=current&&'体系' in current?current:null
  const same=pose?Array.from(new Map([...items,...views].flatMap(x=>
    x&&'体系' in x&&actionKey(x)===actionKey(pose)&&x.pose3dOutput===pose.pose3dOutput?[[itemKey(x),x] as const]:[])).values()):[]
  function apply(item:PhotoItem){
    const problem=onSelect(item)
    if(problem)setError(problem)
    else onClose()
  }
  function choose(item:PhotoItem){
    setError(undefined)
    if(current||'体系' in item&&item.useDepth)pick(item)
    else apply(item)
  }
  const fresh=selected&&(items.includes(selected)||same.some(entry=>entry===selected))
  return <Dialog open onOpenChange={v=>{if(!v)onClose()}}>
    <DialogContent className="flex max-h-[92dvh] min-w-0 flex-col gap-3 sm:max-w-3xl">
      <DialogTitle>{t(current?'指定第 {n} 轮 · {slot}':'补齐第 {n} 轮 · {slot}',{n:round,slot:t(slotNames[slot])})}</DialogTitle>
      <DialogDescription>{t(current?'只改这一格，确认后本轮取消勾选。其余轮次不动，可撤销。':'只替换这一处，不重排、不提交。补齐后请重新勾选本轮。')}</DialogDescription>
      <Input aria-label={t('搜索替换素材')} value={text} onChange={e=>{setText(e.target.value);setLimit(30);setError(undefined);pick(undefined)}} placeholder={t('搜索名称、编号或关键词')}/>
      <div className="min-h-16 overflow-y-auto">
        {same.length>0&&!text.trim()&&<section className="mb-3 rounded-xl bg-teal-700/5 p-2">
          <h4 className="mb-2 text-xs font-semibold">{t('同动作换机位')} · {pose?.姿势编号}</h4>
          <div className="grid grid-cols-5 gap-1.5">{same.map(item=>
            <button type="button" key={itemKey(item)} disabled={itemKey(item)===itemKey(current??null)}
              className="rounded-md border p-1 text-xs hover:bg-muted aria-pressed:border-teal-600 disabled:opacity-55"
              aria-label={t('本轮换为{view}',{view:t(item.角度)})} aria-pressed={selected===item} onClick={()=>choose(item)}>
              <Mini item={item} className="h-16 w-full"/>{t(item.角度)}
            </button>)}</div>
          {same.length===1&&<p className="mt-1 text-xs text-muted-foreground">{t('当前范围下无其他可用机位。')}</p>}
        </section>}
        {current&&<p className="mb-2 text-xs text-muted-foreground">{t('当前候选范围')} · {list.length}</p>}
        {list.length===0&&<p className="text-sm text-muted-foreground">{t('当前范围无可用替代，也可以跳过这一轮，继续其他轮次。')}</p>}
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">{list.slice(0,limit).map(item=>
          <button key={itemKey(item)} type="button" className="min-w-0 rounded-lg border p-1.5 text-left hover:bg-muted aria-pressed:border-teal-700 aria-pressed:bg-teal-700/10 disabled:opacity-50"
            disabled={!!current&&itemKey(current)===itemKey(item)} aria-pressed={current?selected===item:undefined}
            title={photoTitle(item)} onClick={()=>choose(item)}>
            <Mini item={item} className="aspect-[4/5] w-full rounded"/>
            <span className="block truncate text-xs">{photoTitle(item)}</span>
          </button>)}</div>
        {list.length>limit&&<Button size="sm" variant="ghost" onClick={()=>setLimit(n=>n+60)}>{t('加载更多')}</Button>}
      </div>
      {missing&&<p role="alert" className="text-xs text-destructive">{t('深度图不可用，请换一个机位或素材。')}</p>}
      {pending&&<p role="status" className="text-xs">{t('核对中…')}</p>}
      {error&&<div role="alert" className="flex flex-wrap items-center gap-2 text-xs text-destructive">
        {error.round?t('与第 {n} 轮重复，请换一张。不会自动交换。',{n:error.round}):t(error.message)}
        {error.round&&<Button variant="outline" size="xs" onClick={()=>onLocate(error.round!)}>{t('查看第 {n} 轮',{n:error.round})}</Button>}
      </div>}
      {current&&<div className="break-words text-xs" aria-live="polite">
        {photoTitle(current)} → {fresh?photoTitle(selected):t('请选择替换素材')}
        {fresh&&!items.includes(selected)&&<p className="mt-1 text-amber-700 dark:text-amber-400">{t('仅本轮采用此机位，不更改全局角度筛选。')}</p>}
      </div>}
      <div className="flex justify-end gap-2"><Button size="sm" variant="outline" onClick={onClose}>{t('取消')}</Button>
        {(current||depth)&&<Button size="sm" disabled={!fresh||missing||pending} onClick={()=>{if(selected&&fresh&&!missing&&!pending)apply(selected)}}>{t('确认替换')}</Button>}</div>
    </DialogContent>
  </Dialog>
}
