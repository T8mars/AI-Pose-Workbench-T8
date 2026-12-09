import { useEffect, useId, useState } from 'react'
import { LocalLoraProfileForm } from '@/components/studio/LocalLoraProfileForm'
import { WorkflowIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { t } from '@/i18n'
import { toast } from '@/lib/notifications'
import { idbRead, idbUpdate } from '@/lib/idbStorage'
import { getWorkflowImages, parseParameterWorkflow } from '@/lib/comfyWorkflowParameters'
import { COMFY_PROFILES_KEY, COMFY_PROFILE_LIMIT, graphContainsCredentials, makeWorkflowProfile, profileParamsKey, saveWorkflowProfile, workflowDependencies,
  type ComfyProfileAudit, type WorkflowProfile } from '@/lib/comfyWorkflowProfiles'
import { auditComfyWorkflowProfile } from '@/services/aiGenerator'
import { useStudio } from '@/store/studioStore'

function sourceLabel(source: WorkflowProfile['source']) {
  return source === 'bundled' ? t('随包预设') : source === 'local-import' ? t('本机导入 · 作者未核验') : t('本地派生 · 非作者原配方')
}

export function ComfyProfileShelf() {
  const { apiConfig, safeMode, requestUnlockNsfw, hydrated, activateWorkflowProfile, rememberComfyProfileAudit, comfyProfileCanSubmit, updateComfyUiParams } = useStudio()
  const params = apiConfig.comfyuiParams
  const [open, setOpen] = useState(false)
  const [rows, setRows] = useState<WorkflowProfile[]>([])
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [name,setName] = useState('')
  const [error,setError] = useState('')
  const [finding,setFinding] = useState<{ ok:boolean; errors:string[]; fixes:string[]; warnings:string[] }>()
  const [picked,setPicked] = useState<string>()
  const [remove,setRemove] = useState<string>()
  const [lora,setLora] = useState(false)
  const visible = rows.filter(row=>!safeMode || !row.localOnly)
  const formId = useId()
  const active = visible.find(row => row.id === params.profileId)
  const selected = visible.find(row => row.id === picked)
  const view = selected?.params ?? params
  const models = workflowDependencies(view)
  const loaders = getWorkflowImages(view.workflowJson,[])
  const graph = parseParameterWorkflow(view.workflowJson)
  const imageCount = Object.values(graph || {}).filter(node => typeof node.inputs.image === 'string').length
  const positions = [
    [t('提示词'),view.promptNodeId], [t('人像'),view.portraitNodeId], [t('服装'),view.costumeNodeId],
    [t('姿势'),view.poseNodeId], [t('合成拼图'),view.stitchedNodeId],
  ].filter(([,id])=>id && id!=='none')
  const dirty=active && profileParamsKey(active.params)!==profileParamsKey(params)

  useEffect(() => {
    if (!open && !params.profileId) return
    let current=true
    if (open) setLoading(true)
    void idbRead<WorkflowProfile[]>(COMFY_PROFILES_KEY).then(data => {
      if (current) setRows(Array.isArray(data) ? data : [])
    }).catch(() => { if (current) setError(t('无法读取本地工作流配置。')) }).finally(() => { if (current) setLoading(false) })
    return () => { current=false }
  }, [open,params.profileId])

  const failureText = (failure:unknown) => failure instanceof Error ? t(failure.message) : t('无法读取本地工作流配置。')

  async function save() {
    if (busy || loading) return
    setBusy(true)
    setError('')
    try {
      const source=params.profileLocalOnly ? 'local-derived' : params.workflowPreset!=='custom' ? 'bundled' : 'local-import'
      const row=await makeWorkflowProfile(params,{ id:crypto.randomUUID(),name,at:Date.now(),source,localOnly:params.profileLocalOnly,
        origin:active?.origin })
      setRows(await idbUpdate<WorkflowProfile[]>(COMFY_PROFILES_KEY,saved=>saveWorkflowProfile(saved || [],row)))
      setName('')
      setPicked(row.id)
      toast.success(t('配置已保存。点击启用后才会切换工作流。'))
    } catch(failure) { setError(failureText(failure)) }
    finally { setBusy(false) }
  }

  async function apply(row:WorkflowProfile) {
    if (busy) return
    setBusy(true)
    setError('')
    setFinding(undefined)
    try {
      const latest=(await idbRead<WorkflowProfile[]>(COMFY_PROFILES_KEY))?.find(item=>item.id===row.id)
      if (!latest || latest.rawSha256!==row.rawSha256) throw new Error(t('此配置已在别处更改，请重新打开配置列表。'))
      await activateWorkflowProfile(latest)
      setPicked(undefined)
      toast.success(t('配置已启用；不同工作流的专用参考图已分别保留，未提交生成。'))
    } catch(failure) { setError(failureText(failure)) }
    finally { setBusy(false) }
  }

  async function audit() {
    if (busy || !params.profileId || safeMode && params.profileLocalOnly) return
    setBusy(true)
    setError('')
    setFinding(undefined)
    const key = profileParamsKey(params)
    const checked = apiConfig
    rememberComfyProfileAudit(checked,false)
    try {
      const result=await auditComfyWorkflowProfile(checked)
      setFinding(result)
      rememberComfyProfileAudit(checked,result.ok)
      const entry:ComfyProfileAudit={ at:Date.now(),status:result.ok?'passed':'blocked',paramsKey:key,faults:result.errors.length,warnings:result.warnings.length }
      setRows(await idbUpdate<WorkflowProfile[]>(COMFY_PROFILES_KEY,existing=>(existing || []).map(row=>
        (row.id===params.profileId && profileParamsKey(row.params)===key) ? {...row,audit:entry} : row)))
    } catch(failure) { setError(failureText(failure)) }
    finally { setBusy(false) }
  }

  async function discard() {
    const id = remove
    if (!id || id===params.profileId || busy) return
    setBusy(true); setError('')
    try {
      setRows(await idbUpdate<WorkflowProfile[]>(COMFY_PROFILES_KEY, rows=>(rows || []).filter(row=>row.id!==id)))
      if (picked===id) setPicked(undefined)
      setRemove(undefined)
    } catch(failure) { setError(failureText(failure)) }
    finally { setBusy(false) }
  }

  function exportRaw(row:WorkflowProfile) {
    if (row.localOnly) return
    const value=parseParameterWorkflow(row.params.workflowJson)
    if (!value || graphContainsCredentials(value)) { setError(t('工作流含疑似密钥或带签名的链接；请移除后再保存为配置。')); return }
    const url=URL.createObjectURL(new Blob([row.params.workflowJson],{type:'application/json'}))
    const link=document.createElement('a')
    link.download='t8-api-'+row.rawSha256.slice(0,12)+'.json';link.href=url;link.click()
    setTimeout(()=>URL.revokeObjectURL(url),3000)
  }

  return <div className="space-y-2 rounded-xl border p-2">
    <div className="flex flex-wrap items-center gap-2">
      <Dialog open={open} onOpenChange={value=>{ if (!busy) { setOpen(value);if(value) { setFinding(undefined);setError('');setPicked(undefined);setRemove(undefined);setLora(false) } } }}>
        <DialogTrigger asChild><Button type="button" size="sm" variant="outline" disabled={!hydrated}><WorkflowIcon />{t('本地工作流配置')}</Button></DialogTrigger>
        <DialogContent className="max-h-[88dvh] overflow-auto sm:max-w-3xl">
          <DialogHeader><DialogTitle>{t('本地工作流配置')}</DialogTitle>
            <DialogDescription>{t('最多保存 {n} 份。配置只保存 API JSON、节点与参数，不保存连接地址、密钥或参考图。', {n:COMFY_PROFILE_LIMIT})}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
            <div className="space-y-3">
              <label htmlFor={formId} className="block text-sm">{t('工作流配置名称')}</label>
              <div className="flex gap-2"><Input id={formId} value={name} maxLength={52} onChange={event=>setName(event.target.value)} />
                <Button type="button" disabled={!name.trim() || busy || loading} onClick={()=>void save()}>{t('保存当前配置')}</Button></div>
              {visible.length>0 && <ul className="space-y-1">{visible.map(row=><li key={row.id}>
                <Button type="button" size="sm" variant={row.id===picked?'secondary':'ghost'} className="w-full justify-start truncate"
                  disabled={busy} onClick={()=>{setPicked(row.id);setRemove(undefined);setError('')}}>{row.name}{row.id===params.profileId && ' · '+t('当前配置')}</Button>
              </li>)}</ul>}
              {selected && <div className="flex flex-wrap gap-2">
                <Button type="button" size="sm" disabled={busy || selected.id===params.profileId} onClick={()=>void apply(selected)}>{t('启用此配置')}</Button>
                <Button type="button" size="sm" variant="outline" disabled={busy || selected.localOnly} onClick={()=>exportRaw(selected)}>{t('导出原始 API')}</Button>
                <Button type="button" size="sm" variant="ghost" disabled={busy || selected.id===params.profileId} onClick={()=>setRemove(selected.id)}>{t('删除配置')}</Button>
                {remove===selected.id && <Button type="button" size="sm" variant="destructive" disabled={busy} onClick={()=>void discard()}>{t('确认删除配置')}</Button>}
              </div>}
            </div>
            <div className="min-w-0 space-y-2 rounded-lg border p-3 text-sm">
              <h3 className="font-medium">{selected?.name || active?.name || t('当前工作流')}</h3>
              {(selected || active) && <p>{sourceLabel((selected || active)!.source)}{(selected || active)?.localOnly && ' · '+t('仅本机 ComfyUI')}</p>}
              {(selected ?? active)?.origin && <p className="break-all text-xs">{(selected ?? active)!.origin}</p>}
              {(selected || active) && <p className="break-all text-xs">{t('API JSON SHA-256')} · {(selected || active)!.rawSha256}</p>}
              <p>{view.inputMode==='t2i'?t('纯文生图（不发送参考图）'):t('图生图（需要参考图）')} · {t('图像输入节点 {n}',{n:imageCount})}</p>
              <ul className="max-h-36 space-y-1 overflow-auto text-xs">
                {positions.map(([label,id])=><li key={label}>{label} → #{id}</li>)}
                {loaders.filter(input=>!positions.some(([,id])=>id===input.nodeId)).map(input=><li key={input.nodeId}>{input.label} → #{input.nodeId}</li>)}
              </ul>
              <p className="font-medium">{t('配置中的模型与 LoRA')}</p>
              <ul className="max-h-36 break-all overflow-auto text-xs">{models.map(dep=><li key={dep.nodeId+'-'+dep.field}>#{dep.nodeId} · {dep.value}
                {dep.modelStrength!==undefined && ' · MODEL '+dep.modelStrength}{dep.clipStrength!==undefined && ' · CLIP '+dep.clipStrength}</li>)}</ul>
              {(selected || active)?.audit && <p className="text-xs text-muted-foreground">
                {(selected || active)!.audit!.status==='passed' ? t('上次节点与模型检查通过（不是成片验证）') : t('上次节点与模型检查失败')}
                {' · '}{new Date((selected || active)!.audit!.at).toLocaleString()}
              </p>}
            </div>
          </div>
          {safeMode ? <Button type="button" size="sm" variant="outline" onClick={()=>requestUnlockNsfw()}>{t('解锁后创建本机 18+ LoRA 配置')}</Button> : lora
            ? <LocalLoraProfileForm config={apiConfig} onClose={()=>setLora(false)} onSave={async row=>{
              setRows(await idbUpdate<WorkflowProfile[]>(COMFY_PROFILES_KEY,saved=>saveWorkflowProfile(saved || [],row)))
              setPicked(row.id);setLora(false)
              toast.success(t('配置已保存。点击启用后才会切换工作流。'))
            }} /> : <Button type="button" size="sm" variant="outline" onClick={()=>setLora(true)}>{t('创建本机 18+ LoRA 配置')}</Button>}
          {params.profileId && !(safeMode && params.profileLocalOnly) && <div className="space-y-2">
            <Button type="button" size="sm" disabled={busy} onClick={()=>void audit()}>{t('检查当前配置')}</Button>
            {finding && <div role="status" className="space-y-1 text-sm">
              <p>{finding.ok?t('节点与模型检查通过；没有提交任务。'):t('检测未通过')}</p>
              {[...finding.errors,...finding.warnings,...finding.fixes].map((line,index)=><p key={index} className="break-all text-xs">{line}</p>)}
            </div>}
          </div>}
          {error && <p role="alert" className="break-all text-sm text-destructive">{error}</p>}
        </DialogContent>
      </Dialog>
      {params.profileId && <>
        <span className="text-xs">{active?.name || t('当前配置')}{dirty && ' · '+t('参数已变更，配置未覆盖')}</span>
        <Button type="button" size="sm" variant="ghost" onClick={()=>{
          if (params.profileLocalOnly) {
            toast.error(t('仅本机配置不能解除保护后继续运行。请换用其他工作流。'));return
          }
          updateComfyUiParams({profileId:undefined,profileLocalOnly:undefined})
          rememberComfyProfileAudit(apiConfig,false)
        }}>{t('退出配置')}</Button>
      </>}
    </div>
    {params.profileId && !comfyProfileCanSubmit && <p className="text-xs text-muted-foreground">{t('当前工作流配置尚未通过本次检查；未提交。')}</p>}
  </div>
}
