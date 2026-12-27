import { t } from '@/i18n'
import { ART_FIELDS, trialAxes, trialPair, type PhotoArt } from '@/lib/photoArt'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { field } from './photoFields'

export function TrialSetup({art,change,exit,locked}:{art:PhotoArt;locked:boolean;change:(art:PhotoArt)=>void;exit:()=>void}){
  return <section aria-label={t('四格试拍设置')} className="space-y-2 rounded-xl border border-teal-700/25 bg-teal-700/5 p-3 text-xs">
    <div className="flex items-center justify-between gap-2">
      <h3 className="font-semibold">{t('四格试拍 · 2 × 2')}</h3>
      <Button size="sm" variant="outline" onClick={exit}>{t('退出四格')}</Button>
    </div>
    <p className="leading-5 text-muted-foreground">{t('同一套参考，逐格比较景别和灯光。预览后可以只勾选想拍的格子。')}</p>
    {locked&&<p>{t('已有格子入队。退出后可开始新一组试拍。')}</p>}
    {trialAxes.map(axis=>{
      const values=art.choices[axis].values,label=ART_FIELDS[axis].label
      return <div key={axis} className="grid grid-cols-[auto_1fr_1fr] items-center gap-2">
        <span>{t(label)}</span>
        {[0,1].map(i=><select key={i} disabled={locked} aria-label={t('试拍{axis}{n}',{axis:t(label),n:i+1})} className={cn(field,'min-w-0')} value={values[i]}
          onChange={e=>{
            const pair=[...values]
            pair[i]=e.target.value
            change({...art,choices:{...art.choices,[axis]:{mode:'range',values:pair}}})
          }}>
          {Object.keys(ART_FIELDS[axis].options).map(v=><option key={v} value={v} disabled={values[1-i]===v}>{t(v)}</option>)}
        </select>)}
      </div>
    })}
  </section>
}

export function TrialGrid({art,rows,toggle,carry}:{art:PhotoArt;carry:(i:number)=>void;rows:{selected:boolean;queued:boolean}[];toggle:(index:number)=>void}){
  return <section className="mb-3 grid grid-cols-2 gap-2" aria-label={t('四格试拍选片')}>
    {rows.map((r,i)=><div key={i} className="flex min-w-0 flex-col items-stretch gap-1">
      <button type="button" disabled={r.queued} aria-pressed={r.selected} onClick={()=>toggle(i)}
      className={cn('flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2 text-left text-xs disabled:opacity-60',
        r.selected?'border-teal-700/60 bg-teal-700/10':'bg-background')}>
      <span className="grid size-6 shrink-0 place-items-center rounded-full bg-teal-800 text-white">{'ABCD'[i]}</span>
      <b>{trialPair(art,i).map(v=>t(v)).join(' · ')}</b>
      <span className="ml-auto text-muted-foreground">{r.queued?t('已入队'):r.selected?'✓ '+t('已选'):t('未选')}</span>
      </button>
      <button className="rounded-lg py-1 text-xs text-teal-800 hover:bg-muted dark:text-teal-300" type="button"
        aria-label={t('将 {id} 的景别和灯光带回原计划',{id:'ABCD'[i]})} onClick={()=>carry(i)}>{t('带回原计划')} ↗</button>
    </div>)}
  </section>
}
