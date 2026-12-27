import {useState} from 'react'
import {Dialog,DialogContent,DialogDescription,DialogTitle} from '@/components/ui/dialog'
import {Button} from '@/components/ui/button'
import {t} from '@/i18n'
import {ART_FIELDS, type PhotoArt} from '@/lib/photoArt'
import {shotFields, type Shot} from '@/lib/photoShots'
import {photoTitle,type PhotoRow} from '@/lib/photoPlan'
import {field} from './photoFields'
import {Mini} from './PhotoRange'

export function ShotEditor({row,round,art,close,save}:{row:PhotoRow;round:number;art:PhotoArt;close:()=>void;save:(s:Shot)=>void}){
  const [shot,set]=useState<Shot>(row.shot??{})
  return <Dialog open onOpenChange={v=>{if(!v)close()}}>
    <DialogContent className="max-h-[90dvh] min-w-0 overflow-y-auto">
      <DialogTitle>{t('第 {n} 轮分镜',{n:round})}</DialogTitle>
      <DialogDescription>{t('仅覆盖本镜的创意参数。修改后请检查提示词，并重新勾选本轮。')}</DialogDescription>
      <div className="flex items-center gap-3">
        {row.recipe.pose&&<Mini item={row.recipe.pose} className="h-24 w-20 shrink-0 rounded-md"/>}
        <div className="min-w-0 text-sm">
          <b className="break-words">{photoTitle(row.recipe.pose)}</b>
          <p className="mt-1 text-xs text-muted-foreground">{t('机位是文字要求。要换实际参考视图，请在姿势下点「指定」。')}</p>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3">
        {shotFields.map(k=>{
          const pick=art.choices[k]
          const label=ART_FIELDS[k].label
          return <label key={k} className="min-w-0 space-y-1 text-xs">{t(label)}
            <select aria-label={t('分镜{field}',{field:t(label)})} value={shot[k]??''} className={field}
              onChange={e=>{const next={...shot};if(e.target.value)next[k]=e.target.value;else delete next[k];set(next)}}>
              <option value="">{t('跟随整组')}{pick.mode==='fixed'?' · '+t(pick.values[0]):''}</option>
              {Object.keys(ART_FIELDS[k].options).map(v=><option key={v} value={v}>{t(v)}</option>)}
            </select>
          </label>
        })}
      </div>
      {art.series&&shot.light&&<p className="text-xs text-amber-700 dark:text-amber-400">{t('本镜将单独使用所选灯光，覆盖系列一致。')}</p>}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" className="mr-auto" variant="ghost" onClick={()=>set(shot.take===undefined?{}:{take:shot.take})}>{t('全部跟随整组')}</Button>
        <Button size="sm" variant="outline" onClick={close}>{t('取消')}</Button>
        <Button size="sm" onClick={()=>save(shot)}>{t('应用到本镜')}</Button>
      </div>
    </DialogContent>
  </Dialog>
}
