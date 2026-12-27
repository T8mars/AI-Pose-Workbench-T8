import { useMemo } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { t } from '@/i18n'
import { available,type Catalog } from '@/lib/photoPools'
import { itemKey,photoSlots,photoTitle } from '@/lib/photoPlan'
import { baseKey,type Series } from '@/lib/photoSeries'
import { matchesLink,type DraftOption } from '@/lib/seriesDrafts'
import { takenRounds } from '@/lib/shootProgress'
import { useStudio } from '@/store/studioStore'

export function SeriesInspector({card,catalog,drafts,close,restore,busy}:{
  card:Series;catalog:Catalog;drafts:DraftOption[];close:()=>void;restore:()=>void;busy:boolean
}){
  const {recipe,seedanceBatch}=useStudio()
  const taken=takenRounds(seedanceBatch.shoots?.[card.planId??card.id])
  const baseMatches=baseKey(recipe)===card.base
  const option=drafts.find(d=>matchesLink(d.link,card.draft))
  const menus=useMemo(()=>{
    const items=available(catalog,{...card.settings.lens,angle:'*'})
    return photoSlots.map(slot=>{
      const list=new Map(items[slot].map(x=>[itemKey(x),photoTitle(x)]))
      if(baseMatches)list.set(itemKey(recipe[slot]),photoTitle(recipe[slot]))
      return list
    })
  },[card,catalog,recipe,baseMatches])
  return <Dialog open onOpenChange={v=>{if(!v&&!busy)close()}}>
    <DialogContent className="max-h-[90dvh] grid-cols-1 overflow-y-auto sm:max-w-2xl">
      <DialogHeader>
        <DialogTitle className="break-words">{t('系列卡预览')} · {card.name}</DialogTitle>
        <DialogDescription>{t('只读查看排表；载入前仍会检查图库范围及权限。')}</DialogDescription>
      </DialogHeader>
      <div className="space-y-1 text-sm">
        <p>{baseMatches?t('当前参考与原计划匹配'):t('当前参考与原计划不同')}</p>
        {card.draft&&(option?<>
          <b className="block break-all">{t('关联草稿')} · {option.name} · v{option.link.revision} · {new Date(option.link.updatedAt).toLocaleString()}</b>
          <p>{t('主要差异')}：{option.changes.map(change=>t(change)).join(' · ')||t('未发现')}</p>
          <p className="text-muted-foreground">{t('恢复会替换合成台草稿并清空未保存的排表，可在合成台撤销草稿。之后请点「载入计划」，不会自动提交。')}</p>
        </>:<p role="status">{t('关联草稿已更改、移除或受限。原系列卡仍可查看。')}</p>)}
      </div>
      <ol className="max-h-[38dvh] divide-y overflow-y-auto rounded-lg border text-xs">
        {card.rows.map((row,index)=><li key={index} className="flex gap-2 p-2">
          <b className="shrink-0">{t('第 {n} 轮',{n:index+1})}</b>
          <span className="min-w-0 flex-1 break-all">{row.keys.map((key,i)=>key==='-'?t('未使用'):
            menus[i].get(key)??t('缺少或待恢复：{slot}',{slot:t(['人像','服装','姿势'][i])})).join(' / ')}</span>
          <span className="shrink-0">{row.queued||taken.has(index+1)?t('已入队'):row.selected?t('已勾选'):t('未勾选')}</span>
        </li>)}
      </ol>
      <div className="flex flex-wrap justify-end gap-2">
        <Button size="sm" variant="outline" onClick={close} disabled={busy}>{t('取消')}</Button>
        {option&&<Button size="sm" disabled={busy} onClick={restore}>{t('恢复关联草稿')}</Button>}
      </div>
    </DialogContent>
  </Dialog>
}
