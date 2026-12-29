import { t } from '@/i18n'
import { compactRounds } from '@/lib/shotBatch'
import type { directorReview } from '@/lib/directorReview'
import { Button } from '@/components/ui/button'

type Review = ReturnType<typeof directorReview>
export function ReferenceTally({review, jump}: { review: Review; jump: (n: number)=>void }) {
  return <div aria-label={t('已选镜头参考统计')} className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
    {review.refs.map(({slot, count, views, jump:round})=>{
      const label = slot==='portrait' ? t('人像 {n} 张',{n:count}) :
        slot==='costume' ? t('服装 {n} 套',{n:count}) : t('动作 {n} 个',{n:count})
      const text = views>count ? label+' · '+t('{n} 个视角',{n:views}) : label
      return round ? <button key={slot} type="button" className="min-h-6 font-medium text-teal-800 underline decoration-dotted underline-offset-4 dark:text-teal-300"
        aria-label={text+' · '+t('查看第 {n} 轮差异',{n:round})} onClick={()=>jump(round)}>{text}</button> :
        <span key={slot}>{text}</span>
    })}
  </div>
}

export function LightMismatch({review, select, disabled}: { review: Review; select: ()=>void; disabled?: boolean }) {
  if (!review.mismatch) return null
  return <div role="status" className="flex flex-wrap items-center gap-2 rounded-lg bg-amber-500/10 px-2 py-1 text-xs">
    <span className="mr-auto min-w-0 break-words">{[
      review.unselected.length ? t('改灯未选：{rounds}',{rounds:compactRounds(review.unselected)}) : '',
      review.other.length ? t('另选：{rounds}',{rounds:compactRounds(review.other)}) : '',
    ].filter(Boolean).join(' · ')}</span>
    <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={select}>
      {t('只选刚改的 {n} 镜',{n:review.light.length})}
    </Button>
  </div>
}

export function PermitSummary({review, copies, hold, invalid}: {
  review: Review; copies: number; hold: boolean; invalid: boolean
}) {
  const {total, sending, left, end} = review
  const cutoff = end && sending < total ? t('截止第 {round} 轮第 {copy} 份', end) : ''
  return <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs tabular-nums">
    <strong>{t('共 {n} 项',{n:total})}{' · '}{hold ? t('仅暂存，本次发 0 项') :
      invalid ? t('请先检查提交上限') : sending===0 ? t('请先检查所选镜头') :
        t('本次最多发 {n} 项',{n:sending})}{left>0 && (hold||!!sending) && ' · '+t('余 {n} 待确认',{n:left})}</strong>
    <span className="text-muted-foreground">{t('{n} 轮 × {copies} 份',{n:total/copies,copies})}{cutoff && ' · '+cutoff}</span>
  </div>
}
