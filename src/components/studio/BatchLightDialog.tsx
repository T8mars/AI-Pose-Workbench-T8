import { useState } from 'react'
import { Dialog,DialogContent,DialogTitle,DialogDescription } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { t } from '@/i18n'
import { ART_FIELDS } from '@/lib/photoArt'
import { batchLight,compactRounds,roundNumbers } from '@/lib/shotBatch'
import type { PhotoRow } from '@/lib/photoPlan'
import type { PhotoSettings } from '@/lib/photoSeries'
import { field } from './photoFields'

export function BatchLightDialog({rows,opts,close,apply}:{
  rows:PhotoRow[];opts:PhotoSettings;close:()=>void;apply:(next:PhotoRow[],changed:number[])=>void
}){
  const all=rows.length>1?'1-'+rows.length:'1'
  const [range,setRange]=useState(all)
  const [light,setLight]=useState('')
  const checked=compactRounds(rows.flatMap((r,i)=>r.selected&&!r.queued?[i+1]:[]))
  // Another window can queue a row while this preview is open.
  const occupied=rows.map(r=>r.queued?'1':'0').join('')
  const [reviewed,setReviewed]=useState(occupied)
  const changed=reviewed!==occupied
  const preview=batchLight(rows,opts,range,light)
  const count=preview?.changed.length??0
  return <Dialog open onOpenChange={v=>{if(!v)close()}}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto">
      <DialogTitle>{t('批量改灯')}</DialogTitle>
      <DialogDescription>{t('只改灯光，不提交。改过的镜头请重新勾选，可一次撤销。')}</DialogDescription>
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <label className="mr-auto" htmlFor="batch-rounds">{t('调整轮次')}</label>
          <Button size="sm" variant="outline" onClick={()=>setRange(all)}>{t('全部')}</Button>
          <Button size="sm" variant="outline" disabled={!checked} onClick={()=>setRange(checked)}>{t('填入已选')}</Button>
        </div>
        <Input id="batch-rounds" value={range} onFocus={e=>e.currentTarget.select()} onChange={e=>setRange(e.target.value)} maxLength={512} placeholder={t('例如 5-12 或 2、6、9')}/>
        {!roundNumbers(range,rows.length)&&<p role="alert" className="text-sm text-destructive">{t('请填 1 到 {n} 之间的轮次，如 1-3、5。',{n:rows.length})}</p>}
      </div>
      <label className="space-y-2 text-sm"><span>{t('改成')}</span>
        <select aria-label={t('批量灯光')} className={field} value={light} onChange={e=>setLight(e.target.value)}>
          <option value="">{t('选择灯光')}</option>
          {Object.keys(ART_FIELDS.light.options).map(v=><option key={v} value={v}>{t(v)}</option>)}
        </select>
      </label>
      <div role="status" className="rounded-lg bg-muted/50 p-3 text-sm break-words">
        {!preview?t('已入队、已钉选和缺图的镜头会自动跳过。'):<>
          {count>0&&<p className="font-medium">{t('改 {n} 镜，其他 {m} 镜不动。',{n:count,m:rows.length-count})}</p>}
          <p>{count?t('将修改第 {n} 轮',{n:compactRounds(preview.changed)}):t('没有需要修改的镜头')}</p>
          {count>0&&opts.art.series&&<p className="text-amber-700 dark:text-amber-400">{t('这些镜头单独用光，不再跟随系列灯光。')}</p>}
          {!!preview.protectedRows.length&&<p className="text-muted-foreground">{t('跳过已入队、钉选或缺图：{n}',{n:compactRounds(preview.protectedRows)})}</p>}
          {!!preview.same.length&&<p className="text-muted-foreground">{t('灯光相同：{n}',{n:compactRounds(preview.same)})}</p>}
        </>}
        {changed&&<p className="font-medium">{t('队列有变化，请重新核对要改的镜头。')}</p>}
      </div>
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={close}>{t('取消')}</Button>
        {changed?<Button onClick={()=>setReviewed(occupied)}>{t('重新核对镜头')}</Button>
          :<Button disabled={!count} onClick={()=>preview&&count&&apply(preview.rows,preview.changed)}>{t('应用到 {n} 镜',{n:count})}</Button>}
      </div>
    </DialogContent>
  </Dialog>
}
