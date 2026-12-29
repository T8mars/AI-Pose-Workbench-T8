import { LocalBlobImage } from './LocalBlobImage'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Input } from '@/components/ui/input'
import { t } from '@/i18n'
import { rasterImageMime } from '@/lib/imageFiles'
import { rasterCanvas } from '@/lib/localInpaintBrowser'
import { INPAINT_MAX_PIXELS, INPAINT_MAX_SIDE } from '@/lib/localInpaintRaster'
import { buildAngleProtectedPreview, matchesAngleProtection, readAngleMaskMatte, type AngleProtectionScope, type AngleProtectedPreview } from '@/lib/runningHubAngleProtection'
import { RunningHubPlanCheck } from './RunningHubPlanCheck'
import { RH_UPLOAD_BYTES, isRunningHubTaskId, RUNNINGHUB_APPS, RUNNINGHUB_ANGLE_MODEL_NAME, type RunningHubProvider } from '@/lib/runningHubEndpoints'
import { angleTaskHandle, readAngleReceipt, RH_ANGLE_LOCK, RH_ANGLE_RECEIPT, writeAngleReceipt, type AngleReceipt } from '@/lib/runningHubAngleReceipt'
import { prepareRunningHubAngleEdit, resumeRunningHubTask, RunningHubReceiptConflict, RunningHubRejectedError, RunningHubTerminalError, submitRunningHubGeneration, type RunningHubAngleEditImages } from '@/services/runningHub'

const roles = {base:'编辑底图', front:'正面参考', left:'左侧参考', right:'右侧参考', mask:'PNG 遮罩', single:'单张参考图'} as const
type Role = keyof typeof roles
type Phase = 'preparing'|'submitting'|'querying'|'protecting'
type ReferenceMode = 'multiple' | 'single'
type ProtectedDisplay = AngleProtectedPreview & {
  view: 'raw'|'protected'|'compare'
  review: 'not-compared'|'viewed-raw'|'compared'|'confirmed'
}
const roleOrder: Record<ReferenceMode, readonly Role[]> = {
  multiple: ['base','front','left','right','mask'],
  single: ['base','single','mask'],
}

function AngleWipe({raw,preview,onInspected}: {raw:string;preview:AngleProtectedPreview;onInspected:()=>void}){
  const [cut,setCut]=useState(50)
  const [rawReady,setRawReady]=useState(false)
  const [protectedReady,setProtectedReady]=useState(false)
  const [outline,setOutline]=useState(false)
  const sliderId=useId()
  const checker={backgroundImage:'repeating-conic-gradient(#cbd5e1 0% 25%, #f1f5f9 0% 50%)',backgroundSize:'16px 16px'}
  function change(value:number){
    const next=Math.max(0,Math.min(100,Math.round(value)))
    setCut(next)
    if(next>0&&next<100&&rawReady&&protectedReady)onInspected()
  }
  return <div className="space-y-2" aria-label={t('同步对比')}>
    <div className="flex justify-between gap-4 text-xs text-muted-foreground">
      <span>{t('应用原图（左）')}</span><span>{t('蒙版保护版（右）')}</span>
    </div>
    <div data-angle-wipe-frame className="relative mx-auto w-fit max-w-full cursor-ew-resize overflow-hidden rounded"
      style={{...checker,touchAction:'pan-y'}}
      onPointerDown={e=>{
        if(e.button!==0||!e.isPrimary)return
        const bounds=e.currentTarget.getBoundingClientRect()
        e.currentTarget.setPointerCapture(e.pointerId)
        change((e.clientX-bounds.left)/bounds.width*100)
      }}
      onPointerMove={e=>{
        if(!e.currentTarget.hasPointerCapture(e.pointerId))return
        const bounds=e.currentTarget.getBoundingClientRect()
        change((e.clientX-bounds.left)/bounds.width*100)
      }}>
      <img src={preview.png} alt={t('蒙版保护版')} draggable={false} onLoad={()=>setProtectedReady(true)}
        className="block max-h-[360px] max-w-full select-none object-contain" />
      <div data-angle-wipe-raw className="pointer-events-none absolute inset-0"
        style={{...checker,clipPath:'inset(0 '+(100-cut)+'% 0 0)'}}>
        <img src={raw} alt={t('RunningHub 应用原图')} draggable={false} onLoad={()=>setRawReady(true)}
          className="size-full object-fill" />
      </div>
      {outline&&preview.outline&&<img aria-hidden alt="" src={preview.outline} className="pointer-events-none absolute inset-0 size-full object-fill" />}
      <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 w-0.5 bg-white shadow-[0_0_3px_#000]"
        style={{left:cut+'%'}} />
    </div>
    <label className="block text-xs text-muted-foreground" htmlFor={sliderId}>{t('拖动分割线查看同一位置，也可用方向键调整。')}</label>
    <input id={sliderId} type="range" min={0} max={100} value={cut} onChange={e=>change(Number(e.target.value))}
      className="w-full accent-primary" />
    {preview.outline&&<div className="space-y-1">
      <Button type="button" size="sm" variant="outline" aria-pressed={outline} onClick={()=>setOutline(v=>!v)}>{t('查看轮廓线')}</Button>
      {outline&&<p className="text-xs text-muted-foreground">{t('青线是底图外轮廓，橙线是应用回图的透明边缘。轮廓线不能判断五官是否改对。')}</p>}
    </div>}
  </div>
}

async function checkedFiles(files: Partial<Record<Role,File>>, mode:ReferenceMode, signal:AbortSignal):Promise<RunningHubAngleEditImages> {
  const {base,mask,single}=files
  const {front,left,right}=mode==='single'?{front:single,left:single,right:single}:files
  const missing=()=>new Error(t(mode==='single'?'请选择编辑底图、单张参考图和 PNG 遮罩。':'请为五个图片槽位分别选择图片。'))
  if (!base||!front||!left||!right||!mask) throw missing()
  let geometry = ''
  for (const role of roleOrder[mode]) {
    const file=files[role]
    if (!file) throw missing()
    signal.throwIfAborted()
    const mime=await rasterImageMime(file)
    if (!file.size || file.size > RH_UPLOAD_BYTES || !['image/png','image/jpeg','image/webp'].includes(mime??'') || (role==='mask' && mime!=='image/png')) {
      throw new Error(t('{role}格式无效或超过 10 MiB；未上传。',{role:t(roles[role])}))
    }
    const bitmap=await createImageBitmap(file).catch(()=>undefined)
    if (!bitmap) throw new Error(t('{role}无法解码；未上传。',{role:t(roles[role])}))
    try {
      const dims=bitmap.width+'×'+bitmap.height
      if (role==='base') geometry=dims
      if (role==='mask') {
        if(dims!==geometry)throw new Error(t('遮罩须与编辑底图的像素尺寸相同；未上传。'))
        const {width,height}=bitmap
        if(width>INPAINT_MAX_SIDE||height>INPAINT_MAX_SIDE||width*height>INPAINT_MAX_PIXELS)throw new Error(t('局部修图尺寸或参数无效。'))
        signal.throwIfAborted()
        const {ctx}=rasterCanvas(width,height)
        ctx.drawImage(bitmap,0,0)
        const {editable}=readAngleMaskMatte(ctx.getImageData(0,0,width,height))
        // White may intentionally request an all-image edit. Black cannot.
        if(!editable)throw new Error(t('遮罩没有可编辑区域；请先标出需要编辑的部分。'))
      }
    } finally {bitmap.close()}
  }
  signal.throwIfAborted()
  return {base,front,left,right,mask}
}

export function RunningHubAngleEdit({provider,keys,privateDraft,disabled}: {
  provider?:RunningHubProvider; keys:Record<RunningHubProvider,string>;privateDraft:boolean;disabled:boolean
}) {
  const [open,setOpen]=useState(false)
  const [receipt,setReceipt]=useState<AngleReceipt|null>(null)
  const [storageIssue,setStorageIssue]=useState('')
  const [files,setFiles]=useState<Partial<Record<Role,File>>>({})
  const [referenceMode,setReferenceMode]=useState<ReferenceMode>('multiple')
  const modeId=useId()
  const [prompt,setPrompt]=useState('')
  const [confirmed,setConfirmed]=useState(false)
  const [manual,setManual]=useState('')
  const [control,setControl]=useState<Phase>()
  const [notice,setNotice]=useState('')
  const [error,setError]=useState('')
  const [output,setOutput]=useState('')
  const [scope,setScope]=useState<AngleProtectionScope>()
  const [protectedOutput,setProtectedOutput]=useState<ProtectedDisplay>()
  const isPrivate=useRef(privateDraft)
  useLayoutEffect(()=>{isPrivate.current=privateDraft},[privateDraft])
  const job=useRef<AbortController|null>(null)
  const phase=useRef<Phase|undefined>(undefined)
  const setPhase=(value:Phase|undefined)=>{phase.current=value;setControl(value)}
  useEffect(()=>{
    const sync=()=>{try {setReceipt(readAngleReceipt());setStorageIssue('')} catch {setStorageIssue(t('多角编辑的本地任务记录无法读取；为防止重复扣费，未提交。'))}}
    sync()
    const listener=(event:StorageEvent)=>{
      if(event.key!==RH_ANGLE_RECEIPT && event.key!==null)return
      if(phase.current==='protecting')job.current?.abort()
      setScope(undefined);setProtectedOutput(undefined);setOutput('');sync()
    }
    window.addEventListener('storage',listener)
    return ()=>{window.removeEventListener('storage',listener);job.current?.abort()}
  },[])
  useEffect(()=>{
    if (privateDraft || !provider) {
      setFiles({});setPrompt('');setConfirmed(false);setReferenceMode('multiple')
      if(phase.current==='preparing') job.current?.abort()
    }
  },[privateDraft,provider])
  useEffect(()=>{
    if(!privateDraft)return
    if(phase.current==='protecting')job.current?.abort()
    setScope(undefined);setProtectedOutput(undefined)
  },[privateDraft])
  useEffect(()=>{
    setConfirmed(false)
    if (phase.current==='preparing') job.current?.abort()
  },[provider])

  function store(value:AngleReceipt|null) {
    writeAngleReceipt(value);setReceipt(value)
  }
  async function locked(next:Phase,fn:(signal:AbortSignal)=>Promise<void>) {
    if (job.current) return
    if (!navigator.locks?.request) {setError(t('当前浏览器无法保护任务记录，请在工作台客户端打开。'));return}
    const controller=new AbortController()
    job.current=controller;setPhase(next);setError('');setNotice('')
    try {
      await navigator.locks.request(RH_ANGLE_LOCK,{ifAvailable:true},async lock=>{
        if (!lock) throw new Error(t('另一个窗口正在处理多角编辑，请稍后查询原任务。'))
        controller.signal.throwIfAborted()
        await fn(controller.signal)
      })
    } catch (e) {
      if (controller.signal.aborted) setNotice(phase.current==='protecting'?t('已停止本地合成；原回执不受影响。'):
        phase.current==='preparing'?t('已取消准备，未提交任务。'):t('已停止本地查询；已有任务不会取消。'))
      else {setNotice('');setError(t(e instanceof Error? e.message:'多角编辑失败，请核对原任务。'))}
    } finally {if (job.current===controller) {job.current=null;setPhase(undefined)}}
  }
  async function query(row:AngleReceipt,signal:AbortSignal) {
    const task=angleTaskHandle(row)
    const key=keys[row.provider].trim()
    if (!key) throw new Error(t('请先配置原任务所属地区的 API Key。'))
    setPhase('querying');setNotice(t('按原任务编号查询，不会重新提交。'))
    try {
      const result=await resumeRunningHubTask({task,apiKey:key,signal,onProgress:p=>setNotice(t(p.message))})
      store({...row,state:'complete',taskId:task.taskId})
      setProtectedOutput(undefined)
      setOutput(result.imageUrl);setNotice(t('多角编辑完成'))
    } catch(e) {
      if(e instanceof RunningHubTerminalError) store({...row,state:'failed',taskId:task.taskId})
      throw e
    }
  }
  async function submit() {
    if (!provider || privateDraft || disabled || !ready || !confirmed || !prompt.trim() || !keys[provider].trim()) return
    await locked('preparing',async signal=>{
      if (readAngleReceipt()) {setReceipt(readAngleReceipt());throw new Error(t('已有任务记录，请先处理原任务。'))}
      const images=await checkedFiles(files,referenceMode,signal)
      const key=keys[provider].trim()
      const prepared=await prepareRunningHubAngleEdit({provider,apiKey:key,images,prompt,signal,onProgress:p=>setNotice(t(p.message))})
      signal.throwIfAborted()
      const record:AngleReceipt={provider,state:'unknown',at:Date.now()}
      store(record)
      setPhase('submitting');setNotice(t('正在提交，等待应用返回任务编号…'))
      let receiptTask
      try {receiptTask=await submitRunningHubGeneration(prepared,key,signal)}
      catch(e) {
        if(e instanceof RunningHubReceiptConflict) {
          store({...record,state:'pending',taskId:e.task.taskId,needsReview:true})
          setConfirmed(false)
        } else if(e instanceof RunningHubRejectedError) store(null)
        throw e
      }
      const pending:AngleReceipt={...record,state:'pending',taskId:receiptTask.taskId}
      store(pending)
      setScope(isPrivate.current?undefined:{provider:pending.provider,timestamp:pending.at,taskId:pending.taskId,base:images.base,mask:images.mask})
      setFiles({});setPrompt('');setConfirmed(false);setReferenceMode('multiple')
      await query(pending,signal)
    })
  }
  function resume() {
    return locked('querying',async signal=>{
      const saved=readAngleReceipt()
      if(!saved) {setReceipt(null);throw new Error(t('未找到原任务。'))}
      let row=saved
      if(saved.state==='unknown') {
        const taskId=manual.trim()
        if(!isRunningHubTaskId(taskId)) throw new Error(t('请输入在对应地区核对到的原任务编号。'))
        row={...saved,state:'pending',taskId}
        store(row);setManual('')
      }
      await query(row,signal)
    })
  }
  function clear() {
    if (!receipt || control || !window.confirm(receipt.state==='unknown'
      ?t('请先到对应地区核对任务。清除记录不会取消服务端任务，确定清除？')
      :t('清除本地记录不会取消服务端任务，确定清除？'))) return
    void locked('querying',async()=>{
      const saved=readAngleReceipt()
      if (JSON.stringify(saved)!==JSON.stringify(receipt)) throw new Error(t('任务记录已更新，请重新打开面板。'))
      store(null);setManual('');setOutput('');setNotice('');setScope(undefined);setProtectedOutput(undefined)
    })
  }
  function makeProtected() {
    if (!scope || !output || privateDraft || !matchesAngleProtection(scope,receipt)) return
    void locked('protecting',async signal=>{
      if (isPrivate.current || !matchesAngleProtection(scope,readAngleReceipt())) throw new Error(t('任务记录已更新，请重新打开面板。'))
      setNotice(t('正在本地按原底图与蒙版合成，不会提交新任务。'))
      const preview=await buildAngleProtectedPreview(scope,output,signal)
      signal.throwIfAborted()
      if (isPrivate.current || !matchesAngleProtection(scope,readAngleReceipt())) throw new Error(t('任务记录已更新，请重新打开面板。'))
      setProtectedOutput({...preview,view:'protected',review:'not-compared'});setNotice(t('保护版已在本地生成。'))
    })
  }
  function showProviderResult() {
    setProtectedOutput(state=>state&&({...state,view:'raw',review:'viewed-raw'}))
  }
  function showProtectedResult() {
    setProtectedOutput(state=>state&&({...state,view:'protected',review:state.review==='viewed-raw'?'compared':state.review}))
  }
  function showComparison() {
    setProtectedOutput(state=>state&&({...state,view:'compare'}))
  }
  function noteComparisonInspection() {
    setProtectedOutput(state=>state?.view==='compare'&&state.review==='not-compared'
      ? {...state,review:'viewed-raw'} : state)
  }
  function confirmGeometryReview(checked:boolean) {
    setProtectedOutput(state=>state&&state.view==='protected'&&(state.review==='compared'||state.review==='confirmed')
      ? {...state,review:checked?'confirmed':'compared'} : state)
  }
  function chooseReferenceMode(mode:ReferenceMode) {
    if (mode===referenceMode||job.current||privateDraft) return
    setReferenceMode(mode);setConfirmed(false);setError('');setNotice('')
  }
  if (!provider && !receipt) return null
  const region=receipt?.provider??provider
  const app=region?RUNNINGHUB_APPS[region]:undefined
  const activeRoles=roleOrder[referenceMode]
  const missing = activeRoles.filter(role=>!files[role])
  const ready = missing.length===0
  const canProtect=!!output&&!privateDraft&&matchesAngleProtection(scope,receipt)
  const localOutput=canProtect?protectedOutput:undefined
  const showLocal=localOutput?.view==='protected'
  const showComparisonWipe=localOutput?.view==='compare'
  const requiresGeometryReview=!!localOutput&&localOutput.geometry.status!=='compatible'
  const mayConfirmGeometry=showLocal&&(localOutput.review==='compared'||localOutput.review==='confirmed')
  const severeFrameLoss=Boolean(localOutput?.geometry.severeFrameLoss)
  const canDownloadProtection=!!localOutput&&!severeFrameLoss&&(!requiresGeometryReview||(showLocal&&localOutput.review==='confirmed'))
  return <Dialog open={open} onOpenChange={value=>{if(!control){setOpen(value);setError('')}}}>
    <DialogTrigger asChild><Button type="button" size="sm" variant="outline">{t(RUNNINGHUB_ANGLE_MODEL_NAME)}{receipt && receipt.state!=='complete'?' · '+t('有任务记录'):''}</Button></DialogTrigger>
    <DialogContent showCloseButton={!control} className="max-h-[88vh] overflow-y-auto sm:max-w-2xl" onEscapeKeyDown={e=>{if(control)e.preventDefault()}} onPointerDownOutside={e=>{if(control)e.preventDefault()}}>
      <DialogHeader>
        <DialogTitle>{t(RUNNINGHUB_ANGLE_MODEL_NAME)}</DialogTitle>
        <DialogDescription>{app?t(app.name):''} · {t('直接调用 AI 应用，不读取或上传工作流。')}</DialogDescription>
      </DialogHeader>
      {app && <section aria-label={t('AI 应用来源')} className="space-y-1 rounded-lg border bg-muted/25 px-3 py-2 text-xs">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span>{t('AI 应用 ID')}：<code className="font-mono">{app.angleAppId}</code></span>
          <a href={new URL('/ai-detail/'+app.angleAppId,app.origin).href} target="_blank" rel="noopener noreferrer"
            referrerPolicy="no-referrer" className="underline underline-offset-2">{t('查看应用页面')}</a>
        </div>
        <p className="text-muted-foreground">{t('应用接收 5 个图片槽位和 1 条提示词；接口未公开底模、随机种子或 LoRA。')}</p>
      </section>}
      {storageIssue && <p role="alert" className="text-destructive">{storageIssue}</p>}
      {receipt ? <section className="space-y-3 rounded-lg border p-3 text-sm" aria-label={t('多角编辑任务记录')}>
        {receipt.state==='pending' && receipt.needsReview && <p role="alert">{t('需核对：平台同时返回了错误和任务编号。请只查询原任务，不要重复提交。')}</p>}
        {receipt.state==='unknown' ? <>
          <p>{t('提交结果未知。请在原地区核对任务，不要重复提交。')}</p>
          <Input value={manual} onChange={e=>setManual(e.target.value)} disabled={!!control} inputMode="numeric" aria-label={t('原任务编号')} placeholder={t('填入已核对的原任务编号')} />
        </> : <p>{t('原任务编号')}：<code>{receipt.taskId}</code></p>}
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" onClick={()=>void resume()} disabled={!!control || !keys[receipt.provider].trim() || (receipt.state==='unknown'&&!isRunningHubTaskId(manual.trim()))}>{t('仅查询原任务')}</Button>
          <Button type="button" size="sm" variant="outline" onClick={clear} disabled={!!control}>{t('清除本地记录')}</Button>
        </div>
        {!keys[receipt.provider].trim() && <p>{t('请先配置原任务所属地区的 API Key。')}</p>}
      </section> : <>
        {privateDraft && <p role="alert" className="text-destructive">{t('私密草稿不允许上传到云端。')}</p>}
        {provider && !keys[provider].trim() && <p>{t('请先配置所选地区的 API Key。')}</p>}
        <fieldset disabled={!!control||privateDraft} aria-describedby={modeId+'-help'} className="space-y-2 rounded-lg border p-3 text-sm">
          <legend className="px-1 font-medium">{t('参考图模式')}</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            <label className="flex cursor-pointer items-center gap-2">
              <input type="radio" name={modeId} value="multiple" checked={referenceMode==='multiple'} onChange={()=>chooseReferenceMode('multiple')} />
              {t('多参考（3 张）')}
            </label>
            <label className="flex cursor-pointer items-center gap-2">
              <input type="radio" name={modeId} value="single" checked={referenceMode==='single'} onChange={()=>chooseReferenceMode('single')} />
              {t('单参考（1 张）')}
            </label>
          </div>
          <p id={modeId+'-help'} className="text-xs text-muted-foreground">
            {t(referenceMode==='single'?'只上传一张参考图，并将它复用到三个参考槽；底图和遮罩仍需各选一张。':'分别选择正面、左侧和右侧参考图；不会用默认图或图库补齐。')}
          </p>
        </fieldset>
        <div className="grid gap-2 sm:grid-cols-2">
          {activeRoles.map(role=>{
            const file=files[role]
            return <div key={role} className="min-w-0 rounded border p-2 text-xs">
              <div className="flex min-h-8 items-center justify-between gap-2">
                <span>{t(roles[role])} · {t('必填')}</span>
                <label className={`relative shrink-0 rounded-md border px-2 py-1 focus-within:ring-2 ${control||privateDraft?'cursor-not-allowed opacity-60':'cursor-pointer hover:bg-muted'}`}>
                  {t(file?'更换图片':'选择图片')}
                  <input className="sr-only" type="file" aria-label={t(roles[role])} accept={role==='mask'?'image/png':'image/png,image/jpeg,image/webp'}
                    disabled={!!control||privateDraft} onChange={e=>{
                      const picked=e.target.files?.[0]
                      if(picked){setFiles(previous=>({...previous,[role]:picked}));setConfirmed(false);setError('');setNotice('')}
                      e.target.value=''
                    }}/>
                </label>
              </div>
              {file && <div className="mt-1 flex items-center gap-2">
                <LocalBlobImage file={file} alt={t(roles[role])} className="size-12 shrink-0 rounded border bg-muted object-contain" />
                <span className="min-w-0 flex-1 truncate" title={file.name}>{file.name}</span>
                <Button type="button" size="sm" variant="ghost" disabled={!!control} aria-label={t('移除 {role}',{role:t(roles[role])})}
                  onClick={()=>{setFiles(previous=>{const next={...previous};delete next[role];return next});setConfirmed(false)}}>{t('移除')}</Button>
              </div>}
            </div>
          })}
        </div>
        <label className="grid gap-1 text-sm">{t('多角编辑提示词')}<Textarea aria-label={t('多角编辑提示词')} value={prompt}
          disabled={!!control||privateDraft} onChange={e=>{setPrompt(e.target.value);setConfirmed(false)}} /></label>
        {provider && !privateDraft && ready && !control && <RunningHubPlanCheck
          provider={provider} apiKey={keys[provider]} model={RUNNINGHUB_ANGLE_MODEL_NAME}
          angleSlots={referenceMode==='single'?[roles.base,roles.single,roles.single,roles.single,roles.mask]:
            [roles.base,roles.front,roles.left,roles.right,roles.mask]}
          rows={[{refs:[]}]} inputs={[referenceMode,...activeRoles.map(role=>files[role])]} />}
        {!ready && <p className="text-xs text-muted-foreground">{t('还需选择：{roles}',{roles:missing.map(role=>t(roles[role])).join('、')})}</p>}
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={confirmed} disabled={!!control||!ready||privateDraft}
          onChange={e=>setConfirmed(e.target.checked)} />{t('我确认将所选图片和编辑提示词发送给该地区的 RunningHub。')}</label>
        {disabled && <p className="text-xs text-muted-foreground">{t('请先完成当前合成台任务。')}</p>}
        <Button type="button" onClick={()=>void submit()} disabled={!!control||!!storageIssue||!!receipt||!provider||!keys[provider].trim()||disabled||privateDraft||!ready||!prompt.trim()||!confirmed}>{t('提交多角编辑')}</Button>
      </>}
      {(control==='preparing'||control==='querying') && <Button type="button" size="sm" variant="outline" onClick={()=>job.current?.abort()}>{t(control==='preparing'?'取消准备':'停止本地查询')}</Button>}
      {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {output && <figure className="space-y-2 rounded-lg border p-3">
        <figcaption className="text-sm font-medium">{t(showComparisonWipe?'同步对比':showLocal?'蒙版保护版':'RunningHub 应用原图')}</figcaption>
        {showComparisonWipe
          ? <AngleWipe key={scope?.taskId} raw={output} preview={localOutput} onInspected={noteComparisonInspection} />
          : <img src={showLocal?localOutput.png:output} alt={t(showLocal?'蒙版保护版':'RunningHub 应用原图')} className="mx-auto max-h-[360px] rounded object-contain" />}
        <p className="text-xs text-muted-foreground">{t(showComparisonWipe
          ?'两版共用同一画框；棋盘格表示透明区域。'
          :showLocal?'按原蒙版在本地合成，保留底图蒙版外的像素及原透明度；没有重新生成。'
          :'应用原图可能改变蒙版之外的像素。')}</p>
        {!canProtect && <p className="text-xs text-muted-foreground">{t('本页没有与该回执绑定的底图和蒙版；这里只显示应用原图，不会重发任务。')}</p>}
        {localOutput&&<div className={requiresGeometryReview?'space-y-2 rounded border border-amber-500/60 bg-amber-50 p-2 text-xs text-amber-950 dark:bg-amber-950 dark:text-amber-100':'text-xs text-muted-foreground'}>
          <p role={requiresGeometryReview?'alert':undefined}>{t(severeFrameLoss
            ?'应用原图改变了大面积蒙版外区域并丢失底图轮廓，已禁止导出保护版。仍可查看和下载应用原图；如需重试，可手动切换单参考并确认提交。不会自动重试。'
            :localOutput.geometry.status==='risk'
            ?'检测到疑似轮廓错位。像素保护无法防止接缝或双轮廓，请先对比两版。'
            :localOutput.geometry.status==='unknown'
              ?(localOutput.geometry.opaqueContourLoss
                ?'应用原图把部分原本不透明的区域变成了透明，无法用这些轮廓判断是否对齐。请对比原图和保护版再决定是否下载。'
                :'轮廓证据不足，无法判断对齐。请先对比两版再决定是否下载。')
              :'已比较蒙版外的可用轮廓，未发现明显错位；仍请检查接缝。')}</p>
          {requiresGeometryReview&&!severeFrameLoss&&<>
            {!mayConfirmGeometry&&<p>{t(showComparisonWipe?'对比后切回保护版，再手动确认是否下载。':'先查看应用原图，再切回保护版。')}</p>}
            <label className="flex items-start gap-2"><input type="checkbox" disabled={!!control||!mayConfirmGeometry}
              checked={localOutput.review==='confirmed'} onChange={e=>confirmGeometryReview(e.target.checked)} />
              {t('我已对比应用原图与保护版，确认仍要下载。')}
            </label>
          </>}
        </div>}
        <div className="flex flex-wrap gap-2">
          {canProtect&&!localOutput&&<Button type="button" variant="outline" size="sm" disabled={!!control}
            onClick={makeProtected}>{t('生成保护版预览')}</Button>}
          {localOutput&&<>
            <Button type="button" variant="outline" size="sm" aria-pressed={localOutput.view==='raw'} disabled={!!control}
              onClick={showProviderResult}>{t('查看应用原图')}</Button>
            <Button type="button" variant="outline" size="sm" aria-pressed={showLocal} disabled={!!control}
              onClick={showProtectedResult}>{t('查看保护版')}</Button>
            <Button type="button" variant="outline" size="sm" aria-pressed={showComparisonWipe} disabled={!!control}
              onClick={showComparison}>{t('同步对比')}</Button>
          </>}
          <Button asChild variant="outline" size="sm"><a href={output} download="qwen21-angle-edit">{t('下载应用原图')}</a></Button>
          {localOutput&&(canDownloadProtection
            ? <Button asChild size="sm"><a href={localOutput.png} download="qwen21-angle-protected.png">{t('下载保护版 PNG')}</a></Button>
            : <Button type="button" size="sm" disabled>{t('下载保护版 PNG')}</Button>)}
        </div>
      </figure>}
    </DialogContent>
  </Dialog>
}
