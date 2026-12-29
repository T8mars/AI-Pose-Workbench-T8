import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { t } from '@/i18n'
import { focusReferenceSlot } from '@/lib/focusReferenceSlot'
import { sameReference, type RequestReference } from '@/lib/requestReferences'
import type { RunningHubProvider } from '@/lib/runningHubEndpoints'
import { checkReferenceSlots, type ReferenceCheck } from '@/services/runningHub'

type Row = { number?: number; refs: RequestReference[] }
type Plan = { provider: RunningHubProvider; apiKey: string; model: string; rows: Row[]; angleSlots?: readonly [string, string, string, string, string]; inputs?: unknown[] }
type Result = { plan: Plan; check?: ReferenceCheck }

function unchanged(a: Plan, b: Plan) {
  return a.provider === b.provider && a.model === b.model && a.apiKey === b.apiKey && a.angleSlots?.join('|') === b.angleSlots?.join('|') &&
    a.inputs?.length === b.inputs?.length && !a.inputs?.some((v,i) => v !== b.inputs?.[i]) &&
    a.rows.length === b.rows.length && a.rows.every((r,i) => r.number === b.rows[i].number &&
      r.refs.length === b.rows[i].refs.length && r.refs.every((v,j) => sameReference(v,b.rows[i].refs[j])))
}

function summary(check: ReferenceCheck) {
  switch (check.kind) {
    case 'ready': return t('槽位匹配 · 应用最多接收 {n} 张', {n:check.max})
    case 'denied': return t('未确认，请检查该地区的密钥和应用权限。')
    case 'missing-key': return t('请先配置该地区的 API Key。')
    case 'unavailable': return t('未确认：暂时读不到应用输入。')
    case 'missing': return t('缺少必填的第 {n} 张参考图。', {n:check.slot})
    case 'excess': return t('从第 {n} 张起超出应用容量，请减少参考图。', {n:check.slot})
    case 'layout': return check.slot ? t('应用第 {n} 个图片槽位异常。', {n:check.slot}) : t('应用槽位重复、缺失或冲突。')
  }
}

export function RunningHubPlanCheck({locate, ...plan}: Plan & {locate?: (round: number, slot: number) => void}) {
  const localList = useRef<HTMLDivElement>(null)
  const [result,setResult] = useState<Result>()
  const request = useRef<AbortController | null>(null)
  const stale = !!result && !unchanged(result.plan,plan)
  // Invalidate in the same render as the region/model/asset change. No stale success flash.
  if (stale) setResult(undefined)
  useEffect(() => {
    const active = request.current
    return () => active?.abort()
  },[result?.plan])
  const current = stale ? undefined : result
  const check = current?.check
  const bad = check && 'row' in check ? plan.rows[check.row] : undefined
  const slot = check && 'slot' in check ? check.slot : 0
  const label = slot > 0 && bad ? (plan.angleSlots?.[slot-1] ?? bad.refs[slot-1]?.label) : undefined
  async function run() {
    request.current?.abort()
    const ctrl = request.current = new AbortController()
    setResult({plan})
    try {
      const next = await checkReferenceSlots(plan.provider,plan.apiKey,plan.rows.map(row=>plan.angleSlots?.length ?? row.refs.length),!!plan.angleSlots,ctrl.signal)
      if (!ctrl.signal.aborted) setResult({plan,check:next})
    } catch {
      if (!ctrl.signal.aborted) setResult({plan,check:{kind:'unavailable'}})
    }
  }
  if (!plan.rows.length || (!plan.angleSlots && !plan.rows.some(r=>r.refs.length))) return null
  return <div ref={localList} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
    <Button type="button" variant="link" size="sm" className="h-7 px-0 text-xs" disabled={!!current && !check}
      title={t('仅读取应用槽位，不上传图片、不生成，不检查额度或排队。')} onClick={()=>void run()}>
      {t(current && !check ? '检查中…' : '检查这套参考')}
    </Button>
    {check && <span role="status" className={check.kind==='ready'?'text-teal-700 dark:text-teal-300':'text-destructive'}>
      {bad && (locate || plan.angleSlots) && <button type="button" className="mr-1 underline" onClick={()=>{
        if (locate) locate(bad.number ?? 1, slot)
        else focusReferenceSlot(localList.current, slot)
      }}>{bad.number ? t('定位第 {n} 轮',{n:bad.number}) : t('查看槽位')}</button>}
      {label && t(label)+' · '}{summary(check)}
    </span>}
    <span className="text-muted-foreground">{t(check?'仅核对槽位，不检查额度或排队。':'不上传图片，不生成')}</span>
    {plan.angleSlots && <details data-sent-references="" className="basis-full">
      <summary className="cursor-pointer font-medium">{t('参考图发送清单')}</summary>
      <ol className="my-2 space-y-1">
        {plan.angleSlots.map((name,i)=><li key={i} tabIndex={-1} data-sent-slot={i+1} className="rounded focus:ring-2 focus:ring-teal-600">
          {t('槽位 {n}', {n:i+1})} · {t(name)}
        </li>)}
      </ol>
    </details>}
  </div>
}
