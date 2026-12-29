import { t } from '@/i18n'
import { newSubmissionLimit, PHOTO_BATCH_LIMIT } from '@/lib/seedanceBatch'

/** Local to this confirmation. Never restore a grant from storage. */
export function SerialPermit({value, set, total, disabled=false, compact=false}: {
  value:string; set:(v:string)=>void; total:number; disabled?:boolean; compact?:boolean
}) {
  const limit=newSubmissionLimit(value)
  return <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
    <label className="flex items-center gap-1">{t('本次最多新发')}
      <input type="text" inputMode="numeric" className="h-8 w-16 rounded border bg-background px-2"
        placeholder={t('全部')} value={value} maxLength={4} aria-label={t('本次最多新发')}
        aria-invalid={limit===null} disabled={disabled} onChange={e=>set(e.currentTarget.value)} />
    </label>
    {limit===null ? <span role="alert" className="text-destructive">{t('请输入 1–{max} 的整数，或留空。',{max:PHOTO_BATCH_LIMIT})}</span> :
      !compact && <span className="text-muted-foreground">{t('本次 {n} 项，另外 {rest} 项待确认。查询不占名额，不代表费用上限。',{
        n:Math.min(total,limit??total),rest:Math.max(0,total-(limit??total)),
      })}</span>}
  </div>
}
