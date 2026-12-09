import { t } from '@/i18n'
import { Button } from '@/components/ui/button'
import { CHARACTER_ANGLE_LABELS, type characterAnglePlan } from '@/lib/characterAngles'

export function CharacterAnglePanel({plan,onRemove,disabled}:{plan:ReturnType<typeof characterAnglePlan>;onRemove:()=>void;disabled:boolean}) {
  if (!plan.views.length && !plan.contract.issue) return null
  return <section aria-label={t('多角角色参考')} className="space-y-2 rounded-lg border p-3 text-xs">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="font-medium">{t('多角角色参考')}</p>
      {!!plan.views.length && <Button type="button" variant="outline" size="sm" onClick={onRemove} disabled={disabled}>{t('仅用主参考')}</Button>}
    </div>
    {plan.contract.issue ? <p role="alert" className="text-destructive">{plan.contract.issue}</p> :
      <p className="text-muted-foreground">{plan.matched.length>0
        ? t('兼容本机流程在生成时发送已接线的辅助角，共 {n} 张。',{n:plan.matched.length})
        : t('当前流程不会发送辅助角；生成仍用主参考。')}</p>}
    <ul className="flex flex-wrap gap-3">
      {plan.views.map(view=>{
        const slot=plan.matched.find(item=>item.kind===view.kind)
        return <li className="space-y-1" key={view.kind}>
          <img src={view.png} className="h-14 w-14 rounded bg-muted object-contain" alt={t(CHARACTER_ANGLE_LABELS[view.kind])} />
          <p>{t(CHARACTER_ANGLE_LABELS[view.kind])}</p>
          <p className="text-muted-foreground">{slot?t('发送至节点 #{id}',{id:slot.id}):t('不会发送')}</p>
        </li>
      })}
    </ul>
  </section>
}
