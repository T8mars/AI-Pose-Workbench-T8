import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ReferenceComparisonDialog } from '@/components/common/ReferenceComparisonDialog'
import { toast } from '@/lib/notifications'
import { confirmedTrialDiff, graphFixedSeeds, trialControls, trialEnvironmentIssue, type TrialChoice } from '@/lib/comfyTrial'
import { profileLocalBase } from '@/lib/comfyWorkflowProfiles'
import { applyWorkflowOverrides, parseParameterWorkflow, validControlValue, workflowIdentity, type WorkflowControl } from '@/lib/comfyWorkflowParameters'
import { historyMediaStatus } from '@/lib/generationPrivacy'
import { fetchComfyObjectInfo } from '@/services/aiGenerator'
import { useStudio } from '@/store/studioStore'
import { t } from '@/i18n'
import type { WorkflowScalar } from '@/types/gallery'

export function TrialResultReview({ trialId, offerCompare=true }: { trialId:string; offerCompare?:boolean }) {
  const {history,safeMode,privacyReady,adoptComfyTrial,isGenerating}=useStudio()
  const [compare,setCompare]=useState(false)
  if (!privacyReady) return null
  const visible=history.filter(row=>row.snapshot?.comfyTrial?.id===trialId && (!safeMode || historyMediaStatus(row)!=='restricted'))
  const a=visible.find(row=>row.snapshot?.comfyTrial?.side==='A')
  const b=visible.find(row=>row.snapshot?.comfyTrial?.side==='B')
  const one=a || b
  if (!one) return null
  const verified=confirmedTrialDiff(a,b)
  const trace=one.snapshot!.comfyTrial!
  const apply=(id:string)=>void adoptComfyTrial(id).catch(error=>toast.error(error instanceof Error?error.message:t('无法采用试验配置。')))
  return <div className="min-w-0 space-y-2 rounded-lg border p-2 text-xs" aria-label={t('单变量试验结果')}>
    <p className="font-medium">{t(verified?'实际提交已核对：只改了 1 个参数。':'两组结果尚未同时可见，未确认完整对照。')}</p>
    <p className="break-words"><code>{trace.choice.nodeId}.{trace.choice.input}</code>{' · A: '+String(trace.choice.a)+' → B: '+String(trace.choice.b)}</p>
    <p className="break-words text-muted-foreground">{t('固定 Seed：{values}',{values:trace.seeds.map(seed=>seed.nodeId+'.'+seed.input+'='+seed.value).join('、')})}</p>
    {verified && a && b && <div className="flex flex-wrap gap-2">
      {offerCompare && <Button type="button" size="sm" variant="outline" onClick={()=>setCompare(true)}>{t('对比 A / B 成片')}</Button>}
      <Button type="button" size="sm" variant="outline" disabled={isGenerating} onClick={()=>apply(a.id)}>{t('采用 A 参数')}</Button>
      <Button type="button" size="sm" variant="outline" disabled={isGenerating} onClick={()=>apply(b.id)}>{t('采用 B 参数')}</Button>
      {compare && <ReferenceComparisonDialog result={a} comparisonTarget={b} open={compare} onOpenChange={setCompare} />}
    </div>}
  </div>
}

function VariantEditor({ control,saved,seeds,disabled,onRun }: {
  control:WorkflowControl; saved:WorkflowScalar; seeds:string; disabled:boolean; onRun:(choice:TrialChoice)=>void
}) {
  const option = (value: WorkflowScalar)=>control.type==='enum'?JSON.stringify(value):String(value)
  const [a,setA]=useState(option(saved))
  const [b,setB]=useState(control.options?.find(value=>value!==saved)===undefined?'':option(control.options.find(value=>value!==saved)!))
  const explicit = (raw:string) => {
    if (!raw.trim()) return undefined
    if (control.type==='number') return Number(raw)
    try { return JSON.parse(raw) as WorkflowScalar } catch { return undefined }
  }
  const A=explicit(a), B=explicit(b)
  const valid=validControlValue(control,A) && validControlValue(control,B) && A!==B
  return <div className="space-y-2">
    <div className="grid grid-cols-2 gap-2">
      {([['A',a,setA],['B',b,setB]] as const).map(([label,value,change])=><label key={label} className="space-y-1">
        <span className="font-medium">{t('方案 {side} 参数',{side:label})}</span>
        {control.type==='enum' ? <select aria-label={t('方案 {side} 参数',{side:label})} value={value} disabled={disabled}
          className="min-h-9 w-full rounded border bg-background px-2" onChange={event=>change(event.target.value)}>
          <option value="">{t('请选择')}</option>
          {control.options?.map(choice=><option key={option(choice)} value={option(choice)}>{control.optionLabels?.[option(choice)] || String(choice)}</option>)}
        </select> : <Input aria-label={t('方案 {side} 参数',{side:label})} type="number" min={control.min} max={control.max}
          step={control.integer?1:'any'} placeholder="—" value={value} disabled={disabled} onChange={event=>change(event.target.value)} />}
      </label>)}
    </div>
    <p className="break-words">{t('固定 Seed：{values}',{values:seeds})}</p>
    <Button type="button" size="sm" disabled={disabled || !valid} onClick={()=>{if (valid) onRun({nodeId:control.nodeId,input:control.input,a:A,b:B})}}>
      {t('确认按 A → B 运行两次')}
    </Button>
  </div>
}

export function ComfyTrialPanel({ prompt, disabled }: {prompt:string; disabled?:boolean}) {
  const {apiConfig,recipe,safeMode,comfyProfileCanSubmit,trialStatus,startComfyTrial,stopTracking,isGenerating}=useStudio()
  const [opened,setOpened]=useState(false)
  const [parameter,setParameter]=useState('')
  const config=apiConfig
  const cp=config.comfyuiParams
  const id=workflowIdentity(cp.workflowJson)
  const origin=window.location.origin
  const base=profileLocalBase(config,origin)
  const issue=trialEnvironmentIssue(config,recipe,origin) || (safeMode && cp.profileLocalOnly ? t('请在确认成年并解锁后使用本机 18+ 配置。'):undefined)
  const schema=useQuery({
    queryKey:['comfy-trial-parameters',base,id],
    queryFn:()=>fetchComfyObjectInfo(base!,config.providers.comfyui.apiKey,cp.workflowJson,true),
    enabled:opened && !issue && Boolean(base),staleTime:30000,retry:false,
  })
  const picks=schema.data?trialControls(cp,schema.data):[]
  const chosen=picks.find(control=>control.key===parameter) || picks[0]
  const graph=parseParameterWorkflow(applyWorkflowOverrides(cp.workflowJson,cp.parameterOverrides,schema.data))
  const seeds=graph && graphFixedSeeds(graph)
  const running=trialStatus && !['complete','interrupted'].includes(trialStatus.phase) && isGenerating
  return <details className="space-y-2 rounded-lg border px-3 py-2 text-xs" onToggle={event=>setOpened(event.currentTarget.open)}>
    <summary className="cursor-pointer font-medium">{t('ComfyUI 单变量 A/B')}</summary>
    <p className="text-muted-foreground">{t('锁定当前参考、提示词、其它参数和 Seed。两组共用同一批已上传图片，A 保存后才提交 B。不会改动当前配方。')}</p>
    {issue ? <p>{issue}</p> : schema.isError ? <p role="alert">{t('无法读取本机参数列表，请检查 ComfyUI 连接。')}</p>
      : schema.isPending ? <p role="status">{t('正在读取本机参数…')}</p>
      : !chosen || !seeds ? <p>{t('未找到可核实的固定 Seed，或没有连到输出的可比较参数。')}</p>
      : <>
        <label className="block space-y-1">
          <span className="font-medium">{t('只改这一个参数')}</span>
          <select aria-label={t('只改这一个参数')} value={chosen.key} disabled={Boolean(disabled || isGenerating)}
            className="min-h-9 w-full rounded-md border bg-background px-2" onChange={event=>setParameter(event.target.value)}>
            {picks.map(control=><option key={control.key} value={control.key}>{control.label} [{control.key}]</option>)}
          </select>
        </label>
        {!comfyProfileCanSubmit && <p>{t('当前工作流配置尚未通过本次检查；未提交。')}</p>}
        <VariantEditor key={id+':'+chosen.key+':'+chosen.value} control={chosen} saved={chosen.value}
          seeds={seeds.map(seed=>seed.nodeId+'.'+seed.input+'='+seed.value).join('、')}
          disabled={Boolean(disabled || isGenerating || !comfyProfileCanSubmit || !prompt.trim())}
          onRun={choice=>void startComfyTrial(choice,prompt)} />
      </>}
    {trialStatus && <p role="status">{t(trialStatus.phase==='preparing'?'正在冻结输入并检查两个请求…':trialStatus.phase==='A'?'正在运行方案 A…':
      trialStatus.phase==='B'?'方案 A 已保存，正在运行方案 B…':trialStatus.phase==='complete'?'两个方案均已保存。':'试验未走完，不会自动补发。')}</p>}
    {running && <Button type="button" variant="ghost" size="sm" onClick={()=>void stopTracking()}>{t('停止跟踪（不取消本机任务）')}</Button>}
    {trialStatus && <TrialResultReview trialId={trialStatus.id} />}
  </details>
}
