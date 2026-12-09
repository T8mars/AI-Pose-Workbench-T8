import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { ScanLineIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { t } from '@/i18n'
import { canvasPng, editableRasterHref, rasterCanvas, rasterPixels } from '@/lib/localInpaintBrowser'
import { pointToSource, strokeMask, type InpaintStroke } from '@/lib/localInpaintRaster'
import { INPAINT_TEMPLATES_ENABLED } from '@/lib/localInpaintTemplates'
import { createBackgroundEdgeReview, type BackgroundEdgePreview } from '@/lib/reviewedBackgroundEdge'
import { isRunningHubProvider } from '@/lib/runningHubEndpoints'
import type { GenerationHistoryItem } from '@/types/gallery'

function edgeBranch(item: GenerationHistoryItem) {
  if (!INPAINT_TEMPLATES_ENABLED || item.importedWork || !isRunningHubProvider(item.provider) || !editableRasterHref(item.imageUrl)) return
  const recipe=item.snapshot?.recipe
  const branch=recipe?.editBranch
  if (branch?.target!=='mask' || branch.template!=='background' || branch.cloudProvider!==item.provider ||
      typeof branch.maskPng!=='string' || !branch.maskPng.startsWith('data:image/png;base64,') || !branch.parentId ||
      !Array.isArray(recipe?.extraImages) || !recipe.extraImages.some(ref=>ref && ref.id===branch.referenceId && editableRasterHref(ref.url))) return
  return branch
}

type Branch=NonNullable<ReturnType<typeof edgeBranch>>
type Mark='approval'|'guard'
type FileRole='candidate'|Mark
type Masks=Record<Mark,ReturnType<typeof rasterCanvas>>
const PNG_HEADER=[137,80,78,71,13,10,26,10] as const

async function readReviewPng(file:File, width:number, height:number) {
  const invalid=()=>new Error(t('请选择可读取的 PNG 文件（最大 20 MiB）。'))
  if (file.size<33 || file.size>20*1024*1024) throw invalid()
  const bytes=new Uint8Array(await file.slice(0,24).arrayBuffer())
  if (!PNG_HEADER.every((byte,i)=>bytes[i]===byte) || bytes[12]!==73 || bytes[13]!==72 || bytes[14]!==68 || bytes[15]!==82) throw invalid()
  const head=new DataView(bytes.buffer)
  const geometryError=()=>new Error(t('PNG 尺寸必须与原成片相同；没有缩放或应用。'))
  if (head.getUint32(16)!==width || head.getUint32(20)!==height) throw geometryError()
  const bmp=await createImageBitmap(file)
  try {
    if (bmp.width!==width || bmp.height!==height) throw geometryError()
    const {ctx}=rasterCanvas(width,height)
    ctx.drawImage(bmp,0,0)
    return ctx.getImageData(0,0,width,height)
  } finally { bmp.close() }
}

function makeStencil(image:ImageData) {
  const byte=image.data
  for(let i=0;i<byte.length;i+=4) {
    if (byte[i+3]!==255 || (byte[i]!==0 && byte[i]!==255) || byte[i]!==byte[i+1] || byte[i]!==byte[i+2])
      throw new Error(t('标记 PNG 必须为不透明黑白图：白色是标记，黑色是未标记。'))
    byte[i+3]=byte[i]; byte[i]=byte[i+1]=byte[i+2]=255
  }
  return image
}

function alphaPlane({canvas,ctx}:Masks[Mark]) {
  const frame=ctx.getImageData(0,0,canvas.width,canvas.height).data
  const alpha=new Uint8Array(canvas.width*canvas.height)
  for(let i=0;i<alpha.length;i++) alpha[i]=frame[i*4+3]
  return alpha
}

function tintGuard(buffer:Masks['guard']) {
  const {ctx,canvas}=buffer
  ctx.save()
  ctx.globalCompositeOperation='source-in';ctx.fillStyle='#00c5bd'
  ctx.fillRect(0,0,canvas.width,canvas.height);ctx.restore()
}

export function ReviewedBackgroundEdgeButton({item,compact=false}:{item:GenerationHistoryItem;compact?:boolean}) {
  const branch=edgeBranch(item)
  const [open,setOpen]=useState(false)
  if (!branch) return null
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild><Button type="button" size={compact?'icon-sm':'sm'} variant="outline"
      aria-label={t('审阅换背景边缘')} title={t('审阅换背景边缘')}><ScanLineIcon />{!compact&&t('审阅换背景边缘')}</Button></DialogTrigger>
    {open&&<BackgroundEdgeEditor key={item.id} item={item} branch={branch} close={()=>setOpen(false)} />}
  </Dialog>
}

function BackgroundEdgeEditor({item,branch,close}:{item:GenerationHistoryItem;branch:Branch;close:()=>void}) {
  const {width,height}=branch
  const session=useRef(createBackgroundEdgeReview({requireEvidence:true}))
  const version=useRef(0)
  const visible=useRef<HTMLCanvasElement|null>(null)
  const overlay=useRef<HTMLCanvasElement|null>(null)
  const masks=useRef<Masks | null>(null)
  const active=useRef<{id:number;mode:Mark;stroke:InpaintStroke}|undefined>(undefined)
  const [source,setSource]=useState<{base:Uint8ClampedArray;matte:Uint8Array; url:string;maskUrl:string}>()
  const [candidate,setCandidate]=useState<Uint8ClampedArray>()
  const [mode,setMode]=useState<Mark>('approval')
  const [radius,setRadius]=useState(8)
  const [marks,setMarks]=useState<Record<Mark,boolean>>({approval:false,guard:false})
  const [aligned,setAligned]=useState(false)
  const [protectedRead,setProtectedRead]=useState(false)
  const [preview,setPreview]=useState<BackgroundEdgePreview>()
  const [showSource,setShowSource]=useState(false)
  const [comparedOriginal,setComparedOriginal]=useState(false)
  const [drawing,setDrawing]=useState(false)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const ready=source?.url===item.imageUrl&&source?.maskUrl===branch.maskPng
  const reviewEnabled=ready&&!!candidate&&marks.approval&&marks.guard&&aligned&&protectedRead&&!drawing&&!busy

  useEffect(()=>{
    let live=true
    setSource(undefined);setCandidate(undefined);setPreview(undefined);setError('');setBusy(false);setDrawing(false)
    setAligned(false);setProtectedRead(false);setMarks({approval:false,guard:false});setShowSource(false);setComparedOriginal(false)
    void Promise.all([rasterPixels(item.imageUrl),rasterPixels(branch.maskPng)]).then(([base,selection])=>{
      if (!live) return
      if (base.geometry.width!==width || base.geometry.height!==height ||
          selection.geometry.width!==width || selection.geometry.height!==height) {
        setError(t('PNG 尺寸必须与原成片相同；没有缩放或应用。'));return
      }
      const rgba=selection.ctx.getImageData(0,0,width,height).data
      const matte=new Uint8Array(width*height)
      let valid=true
      for(let i=0;i<matte.length;i++){
        const k=i*4
        if (rgba[k]!==rgba[k+1]||rgba[k]!==rgba[k+2]||rgba[k+3]!==255) {valid=false;break}
        matte[i]=rgba[k]
      }
      if (!valid || !matte.some(n=>n>0) || !matte.some(n=>n===0)) {
        setError(t('此条成片没有有效的原始换背景蒙版。'));return
      }
      masks.current={approval:rasterCanvas(width,height),guard:rasterCanvas(width,height)}
      setSource({base:base.ctx.getImageData(0,0,width,height).data,matte,url:item.imageUrl,maskUrl:branch.maskPng})
    }).catch(()=>{if(live)setError(t('此条成片没有有效的原始换背景蒙版。'))})
    const review=session.current
    return ()=>{live=false;version.current++;review.discard();masks.current=null;active.current=undefined}
  },[item.imageUrl,branch.maskPng,width,height])

  useEffect(()=>{
    const ctx=visible.current?.getContext('2d')
    if (!ctx || !source) return
    const image=ctx.createImageData(width,height)
    image.data.set(preview&&!showSource?preview.pixels:source.base)
    ctx.putImageData(image,0,0)
  },[source,preview,showSource,width,height])

  function invalidate() {
    session.current.discard();setPreview(undefined);setShowSource(false);setComparedOriginal(false)
  }
  function showMarks() {
    const ctx=overlay.current?.getContext('2d'),saved=masks.current
    if (!ctx||!saved) return
    ctx.clearRect(0,0,width,height)
    ctx.save()
    ctx.drawImage(saved.approval.canvas,0,0)
    ctx.globalCompositeOperation='source-in';ctx.fillStyle='#ff4266';ctx.fillRect(0,0,width,height)
    ctx.restore()
    ctx.drawImage(saved.guard.canvas,0,0)
    if(active.current) strokeMask(ctx,active.current.stroke)
  }
  function clearMarks() {
    const saved=masks.current
    if(!saved) return
    for (const plane of Object.values(saved)) plane.ctx.clearRect(0,0,width,height)
    invalidate();setMarks({approval:false,guard:false});setProtectedRead(false);setError('');showMarks()
  }
  async function pick(which:FileRole,file:File|undefined) {
    if(!source || !masks.current || !file || busy || drawing) return
    const ticket=++version.current
    invalidate();setError('');setBusy(true)
    if (which==='candidate') {setCandidate(undefined);setAligned(false)}
    else {
      masks.current[which].ctx.clearRect(0,0,width,height)
      setMarks(state=>({...state,[which]:false}))
      if(which==='guard')setProtectedRead(false)
      showMarks()
    }
    try {
      const frame=await readReviewPng(file,width,height)
      if (version.current!==ticket || !masks.current) return
      if(which==='candidate')setCandidate(frame.data)
      else {
        const stencil=makeStencil(frame)
        const layer=masks.current[which]
        layer.ctx.putImageData(stencil,0,0)
        if(which==='guard')tintGuard(layer)
        setMarks(state=>({...state,[which]:alphaPlane(layer).some(Boolean)}))
        showMarks()
      }
    } catch(e) {
      if(version.current===ticket)setError(e instanceof Error?e.message:t('请选择可读取的 PNG 文件（最大 20 MiB）。'))
    } finally {if(version.current===ticket)setBusy(false)}
  }
  function pointerStart(e:PointerEvent<HTMLCanvasElement>) {
    if (!source || busy || active.current || e.button!==0 || !masks.current) return
    invalidate();setError('');setDrawing(true)
    const point=pointToSource(e.clientX,e.clientY,e.currentTarget.getBoundingClientRect(),width,height)
    active.current={id:e.pointerId,mode,stroke:{points:[point],radius,erase:false}}
    e.currentTarget.setPointerCapture(e.pointerId)
    showMarks()
  }
  function pointerMove(e:PointerEvent<HTMLCanvasElement>) {
    const a=active.current
    if(!a||a.id!==e.pointerId||a.stroke.points.length>=600) return
    a.stroke.points.push(pointToSource(e.clientX,e.clientY,e.currentTarget.getBoundingClientRect(),width,height))
    showMarks()
  }
  function pointerEnd(e:PointerEvent<HTMLCanvasElement>,cancel=false) {
    const a=active.current
    if(!a||a.id!==e.pointerId) return
    active.current=undefined
    if(e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
    const layer=masks.current?.[a.mode]
    if(layer&&!cancel){
      strokeMask(layer.ctx,a.stroke)
      if(a.mode==='guard'){tintGuard(layer);setProtectedRead(false)}
      setMarks(m=>({...m,[a.mode]:true}))
    }
    setDrawing(false);showMarks()
  }
  function makePreview() {
    const saved=masks.current
    if (!reviewEnabled || !source || !candidate || !saved) return
    invalidate();setError('')
    try {
      const next=session.current.preview({width,height,base:source.base,candidate,originalMask:source.matte,
        approval:alphaPlane(saved.approval),guard:alphaPlane(saved.guard)})
      setPreview(next)
    } catch {
      setError(t('标记过大或无效，请缩小修边范围后再预览。'))
    }
  }
  function keepOriginal() {
    session.current.discard();close()
  }
  async function exportCopy() {
    if(!preview?.changedPixels || !reviewEnabled || showSource || !comparedOriginal || !session.current.hasPendingPreview())return
    const ticket=++version.current
    setBusy(true);setError('')
    try {
      const pixels=session.current.resolve(preview.id,'adopt')
      const {canvas,ctx}=rasterCanvas(width,height), frame=ctx.createImageData(width,height)
      frame.data.set(pixels);ctx.putImageData(frame,0,0)
      const png=await canvasPng(canvas)
      if (version.current!==ticket) return
      const link=document.createElement('a')
      link.href=png;link.download='background-edge-review.png';link.click()
      close()
    } catch {
      if(version.current===ticket){invalidate();setError(t('无法导出修边副本，请重新预览。'))}
    } finally {if(version.current===ticket)setBusy(false)}
  }
  const fields:readonly [FileRole,string][]=[
    ['candidate','本地修边参考 PNG'],['approval','导入修边标记 PNG'],['guard','导入保护标记 PNG'],
  ]
  const evidenceText=preview?.evidence?.status==='different-reference'?t('参考图在标记外也有明显差异，已保留原图。')
    : preview?.evidence?.status==='insufficient'?t('可复核的修边证据不足，已保留原图。')
    : preview?.evidence?.status==='no-change'?t('标记内没有可用改动，已保留原图。'):undefined

  return <DialogContent className="max-h-[94dvh] max-w-5xl overflow-auto sm:max-w-5xl">
    <DialogHeader><DialogTitle>{t('审阅换背景边缘')}</DialogTitle>
      <DialogDescription>{t('参考图和标记只在当前窗口使用；不会上传或覆盖历史。')}</DialogDescription></DialogHeader>
    {ready&&<div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_18rem]">
      <div className="space-y-2">
        <div className="relative overflow-hidden rounded-md bg-muted">
          <canvas ref={visible} width={width} height={height} aria-label={t('修边对比画布')} className="block h-auto w-full" />
          <canvas ref={overlay} width={width} height={height} aria-label={t('修边标记画布')}
            className={'absolute inset-0 size-full touch-none opacity-60 '+(preview?'hidden':'cursor-crosshair')}
            onPointerDown={pointerStart} onPointerMove={pointerMove} onPointerUp={pointerEnd}
            onPointerCancel={event=>pointerEnd(event,true)} onLostPointerCapture={event=>pointerEnd(event,true)} />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" type="button" variant="outline" disabled={!preview?.changedPixels||busy} aria-pressed={!!preview?.changedPixels&&showSource} onClick={()=>{setShowSource(true);setComparedOriginal(true)}}>{t('查看原图')}</Button>
          <Button size="sm" type="button" variant="outline" disabled={!preview?.changedPixels||busy} aria-pressed={!!preview?.changedPixels&&!showSource} onClick={()=>setShowSource(false)}>{t('查看修边')}</Button>
          {preview&&<Button size="sm" type="button" variant="outline" disabled={busy} onClick={invalidate}>{t('返回修改标记')}</Button>}
        </div>
        {preview&&<p className="text-sm" role="status">{evidenceText??[t('待审阅：{n} 个像素',{n:preview.changedPixels}),t('忽略 {n} 个超出边界或不安全像素',{n:preview.excluded.hardGuard+preview.excluded.awayFromBoundary+preview.excluded.uncertainAlpha})].join(' · ')}</p>}
        {!!preview?.changedPixels&&!comparedOriginal&&<p className="text-xs text-muted-foreground">{t('先查看原图并切回修边预览，再导出副本。')}</p>}
      </div>
      <div className="space-y-3">
        <p className="text-sm text-muted-foreground">{t('从原换背景蒙版边缘向两侧最多修 8 像素。旧保护笔不会从历史反推，请重新标记要保留的细节。')}</p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" type="button" variant="outline" aria-pressed={mode==='approval'} disabled={busy||drawing||!!preview} onClick={()=>setMode('approval')}>{t('标记修边')}</Button>
          <Button size="sm" type="button" variant="outline" aria-pressed={mode==='guard'} disabled={busy||drawing||!!preview} onClick={()=>setMode('guard')}>{t('标记保护')}</Button>
          <Button size="sm" type="button" variant="ghost" disabled={busy||drawing||!(marks.approval||marks.guard)} onClick={clearMarks}>{t('清除修边标记')}</Button>
        </div>
        <label className="block text-sm">{t('笔刷半径（原图像素）')} · {radius}
          <Input type="range" min="2" max="32" value={radius} disabled={busy||drawing||!!preview} onChange={e=>setRadius(Number(e.target.value))} />
        </label>
        <p className="text-xs text-muted-foreground">{t('红色是候选修边，青色是强保护；两者重叠时以保护为准。')}</p>
        {fields.map(([type,label])=>{
          const loaded=type==='candidate'?!!candidate:marks[type]
          return <label key={type} className="relative flex flex-wrap items-center gap-2 text-sm">
            <span className="w-full">{t(label)}</span>
            <Input type="file" accept=".png,image/png" aria-label={t(label)} disabled={busy||drawing}
              className="peer sr-only" onChange={e=>{ const input=e.currentTarget;void pick(type,input.files?.[0]);input.value='' }} />
            <span className="inline-flex cursor-pointer rounded-md border px-2 py-1 text-xs peer-focus-visible:ring-2 peer-disabled:cursor-not-allowed peer-disabled:opacity-50">
              {t(loaded?'重新读取 PNG':'选择 PNG')}
            </span>
            {loaded&&<span className="text-xs text-muted-foreground">{t('已载入')}</span>}
          </label>
        })}
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={aligned} disabled={busy||!candidate}
          onChange={e=>{invalidate();setAligned(e.target.checked)}}/>{t('我确认参考图与成片属于同一画布，未裁剪、未缩放。')}</label>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={protectedRead} disabled={busy||!marks.guard}
          onChange={e=>{invalidate();setProtectedRead(e.target.checked)}}/>{t('我已重新标记并核对该保留的脸部、发丝和细节。')}</label>
        <Button type="button" size="sm" variant="outline" disabled={!reviewEnabled||!!preview} onClick={makePreview}>{t('预览修边')}</Button>
      </div>
    </div>}
    {busy&&<p className="text-sm text-muted-foreground" role="status">{t('正在本地处理 PNG…')}</p>}
    {error&&<p className="text-sm text-destructive" role="alert">{error}</p>}
    <div className="flex flex-wrap justify-end gap-2">
      <Button type="button" variant="outline" onClick={keepOriginal} disabled={busy}>{t('保持原样')}</Button>
      <Button type="button" onClick={()=>void exportCopy()} disabled={!reviewEnabled||!preview?.changedPixels||showSource||!comparedOriginal}>{t('导出修边副本')}</Button>
    </div>
  </DialogContent>
}
