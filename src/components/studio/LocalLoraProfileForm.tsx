import { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { t } from '@/i18n'
import { DEFAULT_LOCAL_LORA_STRENGTH, deriveLocalLora, localLoraCandidates } from '@/lib/comfyLocalLora'
import { makeWorkflowProfile, profileLocalBase, type WorkflowProfile } from '@/lib/comfyWorkflowProfiles'
import { readLocalLoraNames } from '@/services/aiGenerator'
import type { ApiConfig } from '@/types/gallery'

export function LocalLoraProfileForm({ config, onSave, onClose }: { config: ApiConfig; onSave:(row:WorkflowProfile)=>Promise<void>; onClose:()=>void }) {
  const [choices,setChoices]=useState<string[]>([])
  const [model,setModel]=useState('')
  const [target,setTarget]=useState('')
  const [check,setCheck]=useState(false)
  const [strength,setStrength]=useState(DEFAULT_LOCAL_LORA_STRENGTH)
  const [name,setName]=useState('')
  const [pending,setPending]=useState(false)
  const [error,setError]=useState('')
  const id=useId()
  const candidates=localLoraCandidates(config.comfyuiParams)
  const selected=candidates.find(item=>item.id===target) ?? (candidates.length===1 ? candidates[0] : undefined)
  const local=profileLocalBase(config,window.location.origin)
  async function read() {
    if (!local || !selected || pending) return
    setPending(true);setError('');setChoices([]);setModel('');setCheck(false)
    try {
      const loaded=await readLocalLoraNames(config)
      setChoices(loaded)
      if (!loaded.length) setError(t('本机未报告可选 LoRA；不会自动下载模型。'))
    } catch(failure) { setError(failure instanceof Error ? t(failure.message) : t('无法读取本机 LoRA 列表，请检查 ComfyUI 的节点。')) }
    finally { setPending(false) }
  }
  async function save() {
    if (!local || !selected || !model || !check || !name.trim() || pending) return
    setPending(true);setError('')
    try {
      const derived=await deriveLocalLora(config.comfyuiParams,{...selected,name:model,strength,installed:choices})
      const row=await makeWorkflowProfile(derived.params,{ id:crypto.randomUUID(),name,source:'local-derived',at:Date.now(),localOnly:true,
        origin:t('由当前 API 工作流派生。原文件 SHA-256：{hash}。', {hash:derived.parentSha256}) })
      await onSave(row)
    } catch(failure) { setError(failure instanceof Error ? t(failure.message) : t('无法读取本地工作流配置。')) }
    finally { setPending(false) }
  }
  return <section className="space-y-2 rounded-lg border bg-muted/25 p-3 text-sm" aria-label={t('本机 18+ LoRA 配置')}>
    <p>{t('本机 18+ LoRA 配置只建立派生工作流，不下载模型，也不提交生成。')}</p>
    <p className="text-xs text-muted-foreground">{t('这不是第三方作者原配方。0.8 只是输入起点，不代表推荐强度或实机效果。')}</p>
    {!candidates.length && <p role="status">{t('需要兼容的 Qwen Image 2.1 图生图 API 工作流，不能用基础文生图替代。')}</p>}
    {!local && <p role="status">{t('此配置只允许明确端口的本机 ComfyUI。')}</p>}
    {candidates.length>1 && <label className="block">{t('目标采样器')}
      <select value={target} className="ml-2 rounded border bg-background px-2" onChange={event=>{setTarget(event.target.value);setCheck(false)}}>
        <option value="">{t('请选择')}</option>
        {candidates.map(item=><option value={item.id} key={item.id}>#{item.id} · {item.model}</option>)}
      </select>
    </label>}
    {selected && <p className="break-all text-xs">{t('底模：{name}',{name:selected.model})} · {selected.existingAdapterId ?
      t('替换此采样器路径上的 LoRA 节点 {id}',{id:selected.existingAdapterId}) : t('只在选定采样器的模型路径加入一个 LoRA')}</p>}
    <Button type="button" variant="outline" disabled={!local || !selected || pending} onClick={()=>void read()}>{t('读取已安装的 LoRA')}</Button>
    <label className="block" htmlFor={id}>{t('从本机清单选择 LoRA')}</label>
    <select id={id} value={model} className="min-h-10 w-full rounded border bg-background px-2" disabled={!choices.length || pending}
      onChange={event=>{setModel(event.target.value);setCheck(false)}}>
      <option value="">{t('请选择')}</option>
      {choices.map(item=><option key={item}>{item}</option>)}
    </select>
    <div className="grid items-end gap-2 sm:grid-cols-2">
      <label className="block">{t('LoRA 模型强度')}<Input type="number" value={strength} min="0.01" max="2" step="0.01" onChange={event=>setStrength(Number(event.target.value))} /></label>
      <label className="block">{t('本机 LoRA 配置名称')}<Input value={name} maxLength={52} onChange={event=>setName(event.target.value)} /></label>
    </div>
    <label className="flex items-start gap-2"><input type="checkbox" checked={check} disabled={!model || pending} onChange={event=>setCheck(event.target.checked)} />
      {t('我确认这个 LoRA 与上面显示的底模兼容。')}</label>
    {error && <p role="alert" className="break-all text-destructive">{error}</p>}
    <div className="flex gap-2"><Button type="button" variant="outline" disabled={pending} onClick={onClose}>{t('取消')}</Button>
      <Button type="button" disabled={!local||!selected||!name.trim()||!model||!check||pending} onClick={()=>void save()}>{t('保存本机 LoRA 配置')}</Button></div>
  </section>
}
