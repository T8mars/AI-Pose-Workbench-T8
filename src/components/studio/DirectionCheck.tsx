import { t } from '@/i18n'
import { Button } from '@/components/ui/button'
import type { Decision, DirectionReview } from '@/lib/directionWarnings'

const labels={manual:'保留手写',settings:'按参数',ignore:'忽略'}
const axes={framing:'景别',angle:'机位',color:'发色',length:'发长'}

export function DirectionCheck({review,change}:{review:DirectionReview;change:(decision?:Decision)=>void}){
  const {stamp,conflicts,decision}=review
  const canResolve=conflicts.some(c=>c.parameter)
  if(decision)return <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
    <span role="status">{t('本轮冲突处理：{choice}',{choice:t(labels[decision])})}</span>
    <Button variant="outline" size="sm" onClick={()=>change()}>{t('撤销处理')}</Button>
  </div>
  return <div className="mt-2 space-y-1.5 rounded-lg border bg-muted/40 p-2 text-xs">
    {conflicts.map(c=><div key={c.axis} className="max-h-24 overflow-auto break-words">
      <b>{t(axes[c.axis])}</b> · {c.excerpts.map(part=>part.replace(/^([^「]+)「/,(_,source)=>t(source)+'「')).join(' / ')}
      {c.parameter&&<span className="font-medium"> ↔ {t('参数「{label}」',{label:t(c.parameter)})}</span>}
    </div>)}
    <p className="text-muted-foreground">{t(canResolve?'仅改本轮。保留手写会停用冲突参数，按参数会略去对应引号内的整段文字。忽略不改词。':'手写内容互相矛盾，请修改原文，或忽略提醒。')}</p>
    <div className="flex flex-wrap gap-1">
      {(['manual','settings','ignore'] as const).map(choice=>(canResolve||choice==='ignore')&&
        <Button key={choice} variant="outline" className="h-7 px-1.5 text-xs" size="sm" onClick={()=>change({choice,stamp})}>{t(labels[choice])}</Button>)}
    </div>
  </div>
}
