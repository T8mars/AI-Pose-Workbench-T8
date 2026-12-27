import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog,DialogTitle,DialogContent,DialogDescription } from '@/components/ui/dialog'
import { galleryMatcher } from '@/lib/gallerySearch'
import { itemKey,photoTitle,type PhotoItem,type PhotoSlot } from '@/lib/photoPlan'
import { slotNames } from '@/lib/photoPools'
import { t,useLang } from '@/i18n'
import { Mini } from './PhotoRange'

export function SeriesGapPicker({slot,round,items,onSelect,onClose}:{
  slot:PhotoSlot;round:number;items:(PhotoItem|null)[];onSelect:(item:PhotoItem)=>string|undefined;onClose:()=>void
}){
  const [text,setText]=useState('')
  const [limit,setLimit]=useState(30)
  const [error,setError]=useState('')
  const matches=galleryMatcher(text,useLang())
  const list=items.filter((x):x is PhotoItem=>!!x&&matches(x))
  return <Dialog open onOpenChange={v=>{if(!v)onClose()}}>
    <DialogContent className="flex max-h-[85dvh] flex-col gap-3 sm:max-w-3xl">
      <DialogTitle>{t('补齐第 {n} 轮 · {slot}',{n:round,slot:t(slotNames[slot])})}</DialogTitle>
      <DialogDescription>{t('只替换这一处，不重排、不提交。补齐后请重新勾选本轮。')}</DialogDescription>
      <Input aria-label={t('搜索替换素材')} value={text} onChange={e=>{setText(e.target.value);setLimit(30);setError('')}} placeholder={t('搜索名称、编号或关键词')}/>
      {error&&<p role="alert" className="text-xs text-destructive">{t(error)}</p>}
      <div className="min-h-24 overflow-y-auto">
        {list.length===0&&<p className="text-sm text-muted-foreground">{t('当前范围无可用替代，也可以跳过这一轮，继续其他轮次。')}</p>}
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">{list.slice(0,limit).map(item=>
          <button key={itemKey(item)} type="button" className="min-w-0 rounded-lg border p-1.5 text-left hover:bg-muted"
            title={photoTitle(item)} onClick={()=>{const problem=onSelect(item);if(problem)setError(problem);else onClose()}}>
            <Mini item={item} className="aspect-[4/5] w-full rounded"/>
            <span className="block truncate text-xs">{photoTitle(item)}</span>
          </button>)}</div>
        {list.length>limit&&<Button size="sm" variant="ghost" onClick={()=>setLimit(n=>n+60)}>{t('加载更多')}</Button>}
      </div>
      <Button size="sm" variant="outline" onClick={onClose}>{t('取消')}</Button>
    </DialogContent>
  </Dialog>
}
