import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { BrushIcon, EraserIcon, Undo2Icon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { t } from '@/i18n'
import { toast } from '@/lib/notifications'
import { contactMaskMatchesParent, type ContactMaskHandoff } from '@/lib/contactMaskHandoff'
import { encodeInpaintMask, rasterCanvas, rasterPixels } from '@/lib/localInpaintBrowser'
import { pointToSource, strokeMask, type InpaintPoint, type InpaintStroke } from '@/lib/localInpaintRaster'
import { connectedInpaintColor, INPAINT_TEMPLATES_ENABLED, INPAINT_TEMPLATE_PROMPT_LIMIT, inpaintCoverage, inpaintRegionContains, templateMatte, type InpaintTemplate } from '@/lib/localInpaintTemplates'
import { proposeRetouchEdge, RETOUCH_EDGE_LIMIT, RETOUCH_EDGE_PICKS, RETOUCH_EDGE_TILE_RADIUS, retouchPatchHas, type RetouchEdgePatch } from '@/lib/localInpaintEdge'
import { isRunningHubProvider, RUNNINGHUB_APPS, type RunningHubProvider } from '@/lib/runningHubEndpoints'
import { useStudio } from '@/store/studioStore'
import { ReviewedBackgroundEdgeButton } from './ReviewedBackgroundEdgeButton'
import { MaskedContactReviewButton } from './MaskedContactReviewButton'
import type { GenerationHistoryItem, SurveyStamp } from '@/types/gallery'

import { surveyFocus, surveyMatte } from '@/lib/surveyRetouch'
import type { Rect } from '@/lib/photoSurvey'

type SurveyTarget = { stamp?: SurveyStamp; box: Rect; issues: string; onSaved: () => void }
type Scope = 'free' | InpaintTemplate
type MaskLayer = { kind:'brush'; stroke:InpaintStroke; guard?:boolean } | { kind:'polygon'; points:InpaintPoint[]; erase:boolean } |
  {kind:'color';bits:Uint8Array;initial:boolean} | {kind:'edge';patch:RetouchEdgePatch;erase:boolean}
function paintLayer(ctx:CanvasRenderingContext2D,layer:MaskLayer) {
  if (layer.kind==='brush') { strokeMask(ctx,layer.stroke); return }
  if (layer.kind==='edge') {
    const {left,top,width,height,bits}=layer.patch
    const image=ctx.getImageData(left,top,width,height)
    for(let i=0;i<width*height;i++)if(retouchPatchHas(bits,i)){
      image.data[i*4]=image.data[i*4+1]=image.data[i*4+2]=255
      image.data[i*4+3]=layer.erase?0:255
    }
    ctx.putImageData(image,left,top)
    return
  }
  if (layer.kind==='color') {
    const {width,height}=ctx.canvas
    if(layer.initial){ctx.fillStyle='#fff';ctx.fillRect(0,0,width,height)}
    const image=ctx.getImageData(0,0,width,height)
    for(let i=0;i<width*height;i++)if(inpaintRegionContains(layer.bits,i))image.data[i*4+3]=0
    ctx.putImageData(image,0,0)
    return
  }
  const [p,...points]=layer.points
  if (!p || points.length<2) return
  ctx.save()
  ctx.globalCompositeOperation=layer.erase?'destination-out':'source-over'
  ctx.fillStyle='#fff'
  ctx.beginPath()
  ctx.moveTo(p.x,p.y)
  for (const x of points) ctx.lineTo(x.x,x.y)
  ctx.closePath()
  ctx.fill('evenodd')
  ctx.restore()
}

export function LocalInpaintButton({ item, compact = false, survey }: { item: GenerationHistoryItem; compact?: boolean; survey?: SurveyTarget }) {
  const [open, setOpen] = useState(false)
  const [handoff,setHandoff]=useState<ContactMaskHandoff>()
  const name = survey ? t('按框局部修图') : t('局部修图')
  function changeOpen(next:boolean){setOpen(next);if(!next)setHandoff(undefined)}
  return <><Dialog open={open} onOpenChange={changeOpen}>
    <DialogTrigger asChild><Button type="button" size={compact ? 'icon-sm' : 'sm'} variant="outline"
      aria-label={name} title={name}><BrushIcon />{!compact && name}</Button></DialogTrigger>
    {open && survey && <BrushInpaintEditor item={item} survey={survey} close={()=>changeOpen(false)} />}
    {open && !survey && <LocalInpaintEditor key={handoff?handoff.binding.itemId+":prepared":item.id} item={item} handoff={handoff} close={() => changeOpen(false)} />}
  </Dialog>
    {!survey && <><ReviewedBackgroundEdgeButton item={item} compact={compact} />
    <MaskedContactReviewButton item={item} compact={compact} continueEdit={value=>{setHandoff(value);setOpen(true)}} /></>}
  </>
}

function LocalInpaintEditor({item,close,handoff}:{item:GenerationHistoryItem;close:()=>void;handoff?:ContactMaskHandoff}){
  return handoff?<PreparedMaskEditor handoff={handoff} close={close} />:<BrushInpaintEditor item={item} close={close} />
}

function PreparedMaskEditor({handoff,close}:{handoff:ContactMaskHandoff;close:()=>void}){
  const {history,apiConfig,startMaskedEditBranch}=useStudio()
  const navigate=useNavigate()
  const [consent,setConsent]=useState(false)
  const [pending,setPending]=useState(false)
  const [error,setError]=useState('')
  const {binding,matte}=handoff
  const {before,width,height,provider,parentId}=binding
  const original=history.find(x=>x.id===parentId)
  const bound=contactMaskMatchesParent(binding,original)
  const configured=!!apiConfig.providers[provider].apiKey.trim()
  // The dialog portal attaches after the editor mounts; paint on attachment, not its mount effect.
  const paintPreview=useCallback((node:HTMLCanvasElement|null)=>{
    const ctx=node?.getContext('2d',{willReadFrequently:true})
    if(!ctx)return
    const pixels=ctx.createImageData(width,height)
    for(let i=0;i<matte.length;i++){
      const n=4*i
      pixels.data[n]=pixels.data[n+1]=pixels.data[n+2]=matte[i]
      pixels.data[n+3]=255
    }
    ctx.putImageData(pixels,0,0)
  },[matte,width,height])
  async function save(){
    if(!bound||!consent||!configured||pending)return
    setPending(true);setError('')
    try {
      const maskPng=await encodeInpaintMask(matte,width,height)
      await startMaskedEditBranch(parentId,{maskPng,width,height,cloudProvider:provider},undefined,undefined,binding)
      toast.success(t('已保存蒙版草稿，未提交生成。'))
      close()
      void navigate({to:'/studio'})
    }catch(e){setError(e instanceof Error?e.message:t('无法继续：原图或蒙版校验未通过。'))}
    finally{setPending(false)}
  }
  return <DialogContent className="max-h-[94dvh] max-w-4xl overflow-auto sm:max-w-4xl"
    onEscapeKeyDown={e=>{if(pending)e.preventDefault()}} onPointerDownOutside={e=>{if(pending)e.preventDefault()}}>
    <DialogHeader><DialogTitle>{t('局部修图')} · {t('原样使用修订蒙版')}</DialogTitle>
      <DialogDescription>{t('核对原始成片与原尺寸蒙版。不会再次羽化，不改变锁定像素，保存只生成本地草稿。')}</DialogDescription>
    </DialogHeader>
    {bound?<div className="grid min-w-0 gap-3 sm:grid-cols-2">
      <figure><img className="mx-auto max-h-[50vh] w-auto max-w-full rounded" src={before} alt={t('待编辑成片')} />
        <figcaption className="text-xs">{t('待编辑成片')} · {width} × {height}</figcaption></figure>
      <figure><canvas ref={paintPreview} className="mx-auto max-h-[50vh] w-auto max-w-full rounded" width={width} height={height} aria-label={t('原尺寸蒙版预览')} />
        <figcaption className="text-xs">{t('原尺寸蒙版预览')} · {width} × {height}</figcaption></figure>
    </div>:<p role="alert" className="text-sm text-destructive">{t('无法继续：原图或蒙版校验未通过。')}</p>}
    <p className="text-sm">{t('RunningHub 地区')}：{t(RUNNINGHUB_APPS[provider].name)}</p>
    {!configured&&<p className="text-xs text-destructive">{t('请先配置所选 RunningHub 地区的 API Key。')}</p>}
    <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={consent} disabled={!bound||!configured||pending}
      onChange={e=>setConsent(e.target.checked)} />{t('我确认生成时将原图和蒙版发往所选 RunningHub AI 应用。保存草稿不会上传。')}</label>
    {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
    <div className="flex justify-end gap-2">
      <Button type="button" variant="outline" disabled={pending} onClick={close}>{t('取消')}</Button>
      <Button type="button" disabled={!bound||!configured||!consent||pending} onClick={()=>void save()}>{t('保存蒙版草稿')}</Button>
    </div>
  </DialogContent>
}

function BrushInpaintEditor({ item, close, survey }: { item: GenerationHistoryItem; close: () => void; survey?: SurveyTarget }) {
  const [focused, setFocused] = useState(!!survey)
  const focus = survey && focused ? surveyFocus(survey.box) : undefined
  const { apiConfig, startMaskedEditBranch } = useStudio()
  const navigate = useNavigate()
  const overlay = useRef<HTMLCanvasElement | null>(null)
  const raw = useRef<ReturnType<typeof rasterCanvas> | null>(null)
  // A protect stroke is a lock, not merely an earlier paint operation.
  const guards = useRef<ReturnType<typeof rasterCanvas> | null>(null)
  const source = useRef<CanvasRenderingContext2D | null>(null)
  const layers = useRef<MaskLayer[]>([])
  const polygon = useRef<InpaintPoint[]>([])
  const active = useRef<{ id: number; stroke: InpaintStroke; guard?:boolean } | undefined>(undefined)
  const edge=useRef<RetouchEdgePatch|undefined>(undefined)
  const [dims, setDims] = useState<{ width: number; height: number }>()
  const [erase, setErase] = useState(false)
  const [radius, setRadius] = useState(18)
  const [feather, setFeather] = useState(6)
  const [count, setCount] = useState(0)
  const [outlineCount,setOutlineCount]=useState(0)
  const [tool,setTool]=useState<'brush'|'polygon'|'color'|'edge'|'guard'>('brush')
  const [edgeCount,setEdgeCount]=useState(0)
  const [edgeLimit,setEdgeLimit]=useState(4)
  const [tolerance,setTolerance]=useState(32)
  const [scope,setScope]=useState<Scope>('free')
  const [draftScope,setDraftScope]=useState<Scope>()
  const [description,setDescription]=useState('')
  const [targetColor,setTargetColor]=useState('#5e3986')
  const [colorGuide,setColorGuide]=useState(false)
  const [preview, setPreview] = useState(false)
  const [coverage,setCoverage]=useState<{editable:number;protected:number;strong:number}>()
  const [provider, setProvider] = useState<RunningHubProvider | ''>(() => isRunningHubProvider(apiConfig.activeProvider) ? apiConfig.activeProvider : '')
  const [acceptCloud, setAcceptCloud] = useState(false)
  const [guide, setGuide] = useState<File>()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [closing, setClosing] = useState(false)
  const cloudReady = provider !== '' && !!apiConfig.providers[provider].apiKey.trim() && acceptCloud
  const template=scope==='free'?undefined:scope

  useEffect(() => {
    let present = true
    void rasterPixels(item.imageUrl).then(({ ctx,geometry: { width, height } }) => {
      if (!present) return
      source.current=ctx
      raw.current = rasterCanvas(width,height)
      setDims({ width, height })
    }, () => { if (present) setError(t('无法打开成片，局部修图支持 64 至 4096 像素边长、最多 800 万像素的本地图像。')) })
    return () => { present = false }
  }, [item.imageUrl])

  function matte() {
    const buffer = raw.current
    if (!buffer) throw new Error(t('没有可用的局部修图蒙版。'))
    const { width, height } = buffer.canvas
    const rgba = buffer.ctx.getImageData(0,0,width,height).data
    const data = new Uint8Array(width*height)
    for (let i=0;i<data.length;i++) data[i] = rgba[i*4+3]
    const guardRgba = (survey || template) && guards.current?.ctx.getImageData(0,0,width,height).data
    const guardAlpha = guardRgba ? new Uint8Array(data.length) : undefined
    if (guardRgba && guardAlpha) {
      for (let i=0;i<guardAlpha.length;i++) guardAlpha[i]=guardRgba[i*4+3]
    }
    if (survey) return surveyMatte(data,width,height,feather,survey.box,guardAlpha)
    return templateMatte(data,width,height,feather,template,guardAlpha)
  }

  function show(useFeather = false, reviewed?: Uint8Array) {
    const ctx = overlay.current?.getContext('2d')
    const buffer = raw.current
    if (!ctx || !buffer) return
    const { width,height } = buffer.canvas
    ctx.clearRect(0,0,width,height)
    if (useFeather) {
      const coverage = reviewed ?? matte()
      const colors = ctx.createImageData(width,height)
      for (let i=0;i<coverage.length;i++) {
        colors.data[i*4] = 255
        colors.data[i*4+1] = 38
        colors.data[i*4+2] = 80
        colors.data[i*4+3] = coverage[i]
      }
      ctx.putImageData(colors,0,0)
    } else {
      ctx.save()
      if (survey) {
        const {x,y,width:w,height:h}=survey.box
        ctx.beginPath()
        ctx.rect(x*width,y*height,w*width,h*height)
        ctx.clip()
      }
      ctx.drawImage(buffer.canvas,0,0)
      ctx.globalCompositeOperation = 'source-in'
      ctx.fillStyle = scope==='background'?'#00c5bd':'#ff2650'
      ctx.fillRect(0,0,width,height)
      ctx.globalCompositeOperation = 'source-over'
      if (guards.current) ctx.drawImage(guards.current.canvas,0,0)
      ctx.restore()
      const [first,...rest]=polygon.current
      if (first) {
        const line=Math.max(2,width/480)
        ctx.save()
        ctx.strokeStyle='#fff'
        ctx.fillStyle='#fff'
        ctx.lineWidth=line
        ctx.setLineDash([line*3,line*2])
        ctx.beginPath()
        ctx.moveTo(first.x,first.y)
        for (const point of rest) ctx.lineTo(point.x,point.y)
        ctx.stroke()
        for(const point of [first,...rest]){ctx.beginPath();ctx.arc(point.x,point.y,line*1.6,0,Math.PI*2);ctx.fill()}
        ctx.restore()
      }
    }
    if(edge.current){
      const {width,height,left,top,bits}=edge.current
      const visual=ctx.getImageData(left,top,width,height)
      for(let i=0;i<width*height;i++)if(retouchPatchHas(bits,i)){
        visual.data[i*4]=255;visual.data[i*4+1]=188;visual.data[i*4+2]=30;visual.data[i*4+3]=255
      }
      ctx.putImageData(visual,left,top)
    }
  }

  function clearEdge(){edge.current=undefined;setEdgeCount(0)}
  function replay() {
    if (!raw.current) return
    clearEdge()
    const {width,height}=raw.current.canvas
    raw.current.ctx.clearRect(0,0,width,height)
    let protection: typeof guards.current = null
    for (const layer of layers.current) {
      paintLayer(raw.current.ctx,layer)
      if (layer.kind==='brush' && layer.guard) {
        if (!protection) {
          protection=guards.current ?? rasterCanvas(width,height)
          protection.ctx.clearRect(0,0,width,height)
        }
        strokeMask(protection.ctx,{...layer.stroke,erase:false})
      }
    }
    if (protection) {
      const ctx=protection.ctx
      ctx.save()
      ctx.globalCompositeOperation='source-in'
      ctx.fillStyle='#00c5bd'
      ctx.fillRect(0,0,width,height)
      ctx.restore()
    }
    guards.current=protection
    setCount(layers.current.length)
    setPreview(false);setCoverage(undefined);show()
  }
  function clearOutline() {
    polygon.current=[];setOutlineCount(0)
  }
  function changeScope(next:Scope,confirmed=false) {
    if (next===scope || pending || active.current) return
    if (!confirmed && (layers.current.length||polygon.current.length)) { setDraftScope(next); return }
    setScope(next)
    setDraftScope(undefined);setDescription('');setError('');setColorGuide(false)
    layers.current=[];clearOutline();replay()
    setTool(next==='free'?'brush':'polygon');setErase(false)
  }
  function reviewMask() {
    if(edge.current)return
    if (preview) {setPreview(false);setCoverage(undefined);show();return}
    try {
      const reviewed=matte()
      const counts=inpaintCoverage(reviewed)
      if (!counts.editable) throw new Error(t('请先用画笔涂出需要调整的区域。'))
      if (template && !counts.protected) throw new Error(t('模板必须同时包含修改区与保护区。'))
      setError('');setCoverage(counts);setPreview(true);show(true,reviewed)
    } catch (failure) {setError(failure instanceof Error?failure.message:t('没有可用的局部修图蒙版。'))}
  }

  function previewEdge(point:InpaintPoint){
    const buffer=raw.current
    if(!buffer||!source.current||!template||!layers.current.length)return
    const {width:fullWidth,height:fullHeight}=buffer.canvas
    const px=Math.floor(point.x),py=Math.floor(point.y),pad=RETOUCH_EDGE_TILE_RADIUS
    const left=Math.max(0,px-pad),top=Math.max(0,py-pad)
    const width=Math.min(fullWidth,px+pad+1)-left,height=Math.min(fullHeight,py+pad+1)-top
    if(layers.current.filter(l=>l.kind==='edge').length>=RETOUCH_EDGE_PICKS){
      setError(t('最多确认 12 次颜色跟边；可撤销后再调整。'));return
    }
    const image=source.current.getImageData(left,top,width,height)
    const opts=(ctx:CanvasRenderingContext2D)=>{
      const rgba=ctx.getImageData(left,top,width,height).data
      return Uint8Array.from({length:width*height},(_,i)=>Number(template==='background'?rgba[i*4+3]<128:rgba[i*4+3]>=128))
    }
    const editable=opts(buffer.ctx)
    let core=editable
    if(layers.current.some(layer=>layer.kind==='edge')){
      const base=rasterCanvas(fullWidth,fullHeight)
      for(const layer of layers.current)if(layer.kind!=='edge')paintLayer(base.ctx,layer)
      core=opts(base.ctx)
      base.canvas.width=base.canvas.height=0
    }
    // Intentional garment erasures and protection strokes are barriers. The
    // protected canvas is a local tile, not a persistent copy of the image.
    const barrier=rasterCanvas(width,height)
    barrier.ctx.translate(-left,-top)
    for(const layer of layers.current){
      if(layer.kind==='brush'&&(layer.guard||template==='garment'&&layer.stroke.erase))strokeMask(barrier.ctx,{...layer.stroke,erase:false})
      if(layer.kind==='polygon'&&template==='garment'&&layer.erase)paintLayer(barrier.ctx,{...layer,erase:false})
    }
    const extra=barrier.ctx.getImageData(0,0,width,height).data
    const guard=Uint8Array.from({length:width*height},(_,i)=>Number(extra[i*4+3]>0))
    const result=proposeRetouchEdge({rgba:image.data,core,editable,guard,width,height,seedX:px-left,seedY:py-top,limit:edgeLimit})
    clearEdge()
    setPreview(false);setCoverage(undefined)
    if(!result.count){setError(t('这里没有可跟边的相近颜色。请点选紧贴选区的漏色。'));show();return}
    setError('')
    edge.current={...result,left,top,width,height}
    setEdgeCount(result.count);show()
  }
  function acceptEdge(){
    if(!edge.current||!template)return
    layers.current.push({kind:'edge',patch:edge.current,erase:template==='background'});replay()
  }

  function begin(e: PointerEvent<HTMLCanvasElement>) {
    if (!dims || !raw.current || pending || draftScope || active.current || e.button !== 0 || layers.current.length >= 120) return
    const bounds=e.currentTarget.getBoundingClientRect()
    const point=pointToSource(e.clientX,e.clientY,bounds,dims.width,dims.height)
    if(tool==='edge'){previewEdge(point);return}
    if(edge.current)return
    if (tool==='color'&&scope==='background'&&source.current) {
      if(layers.current.filter(layer=>layer.kind==='color').length>=12){
        setError(t('最多可取 12 个背景色区域；可撤销或用多边形微调。'));return
      }
      const image=source.current.getImageData(0,0,dims.width,dims.height)
      const region=connectedInpaintColor(image.data,dims.width,dims.height,Math.floor(point.x),Math.floor(point.y),tolerance)
      if(region.count===dims.width*dims.height){setError(t('当前容差选中了整张图，请调低后再试。'));return}
      setError('')
      layers.current.push({kind:'color',bits:region.bits,initial:layers.current.length===0});replay()
      return
    }
    if (tool==='polygon') {
      if (polygon.current.length>=256) return
      const x=(e.clientX-bounds.left)*dims.width/bounds.width,y=(e.clientY-bounds.top)*dims.height/bounds.height
      polygon.current.push({x:x<2?0:x>dims.width-2?dims.width:point.x,y:y<2?0:y>dims.height-2?dims.height:point.y})
      setOutlineCount(polygon.current.length)
      setPreview(false);setCoverage(undefined);show()
      return
    }
    active.current={ id:e.pointerId, guard:tool==='guard', stroke:{points:[point], radius, erase:tool==='guard'?!!survey||template==='garment':erase} }
    e.currentTarget.setPointerCapture(e.pointerId)
    strokeMask(raw.current.ctx,active.current.stroke)
    setPreview(false);setCoverage(undefined)
    show()
  }
  function move(e: PointerEvent<HTMLCanvasElement>) {
    const operation=active.current
    if (!operation || operation.id!==e.pointerId || !dims || !raw.current) return
    if (operation.stroke.points.length >= 2400) return
    const point=pointToSource(e.clientX,e.clientY,e.currentTarget.getBoundingClientRect(),dims.width,dims.height)
    const from=operation.stroke.points[operation.stroke.points.length-1]
    if (Math.hypot(from.x-point.x,from.y-point.y)<0.45) return
    operation.stroke.points.push(point)
    strokeMask(raw.current.ctx,{ ...operation.stroke, points:[from,point] })
    show()
  }
  function end(e: PointerEvent<HTMLCanvasElement>, cancel = false) {
    if (!active.current || active.current.id!==e.pointerId) return
    if (!cancel) layers.current.push({kind:'brush',stroke:active.current.stroke,guard:active.current.guard})
    active.current=undefined
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
    replay()
  }
  async function save() {
    if (!dims || !provider || !cloudReady || pending || active.current || draftScope || polygon.current.length || edge.current
      || survey && (!preview || !coverage?.editable)
      || template && (!preview || !coverage?.editable || !coverage.protected || !description.trim())) return
    setError('')
    setPending(true)
    try {
      const finalMask=matte()
      if (template && !finalMask.some(value=>value===0)) throw new Error(t('模板必须同时包含修改区与保护区。'))
      const png=await encodeInpaintMask(finalMask,dims.width,dims.height)
      await startMaskedEditBranch(item.id,{ ...(survey?.stamp?{surveyStamp:survey.stamp}:{}),maskPng:png,width:dims.width,height:dims.height,cloudProvider:provider,
        ...(template?{template,...(colorGuide?{targetColor}:{})}:{}) },template?description.trim():undefined,guide,survey?{surveyItem:item}:undefined)
      setClosing(true)
      toast.success(t('已保存蒙版草稿，未提交生成。'))
      close()
      survey?.onSaved()
      void navigate({ to:'/studio' })
    } catch (failure) { setError(failure instanceof Error ? failure.message : t('无法创建编辑分支。')) }
    finally { setPending(false) }
  }

  return <DialogContent className="max-h-[94dvh] max-w-5xl overflow-auto sm:max-w-5xl" onEscapeKeyDown={event => { if (pending) event.preventDefault() }} onPointerDownOutside={event => { if (pending) event.preventDefault() }}>
    <DialogHeader><DialogTitle>{t('局部修图')}</DialogTitle><DialogDescription>{t('涂红需要改动的区域。其余区域从原图保留，不会被生成结果覆盖。')}</DialogDescription></DialogHeader>
    {survey && <div className="flex flex-wrap items-center gap-2 rounded border p-2 text-sm">
      <span className="flex-1">{survey.issues && <strong>{survey.issues} · </strong>}{t('框内默认不涂色。涂红修改区，用保护笔锁住要保留的细节。羽化后框外与锁区不变。')}</span>
      <Button size="sm" variant="outline" aria-pressed={focused} onClick={()=>setFocused(!focused)}>{focused?t('查看整张'):t('定位问题框')}</Button>
    </div>}
    {!survey && INPAINT_TEMPLATES_ENABLED && <div role="group" aria-label={t('局部修图模板')} className="flex flex-wrap gap-2">
      {(['free','background','garment'] as const).map(value=><Button key={value} type="button" size="sm" variant={scope===value?'default':'outline'} aria-pressed={scope===value} disabled={pending}
        onClick={()=>changeScope(value)}>{t(value==='background'?'只换背景':value==='garment'?'只改服装':'自由蒙版')}</Button>)}
    </div>}
    {draftScope && <div role="alert" className="flex flex-wrap items-center gap-2 rounded border px-2 py-1 text-sm">
      <span>{t('更换模板将清空当前选区，避免把已保护区域误当作修改区。')}</span>
      <Button type="button" size="sm" variant="outline" onClick={()=>setDraftScope(undefined)}>{t('保留当前选区')}</Button>
      <Button type="button" size="sm" onClick={()=>changeScope(draftScope,true)}>{t('清空并切换')}</Button>
    </div>}
    <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_16rem]">
      <div className="flex min-w-0 flex-col items-center gap-2 rounded-lg bg-muted p-2">
        {dims && <div className="relative overflow-hidden" style={{ aspectRatio: dims.width / dims.height, width: 'min(100%, ' + (49*dims.width/dims.height) + 'vh)' }}>
          <div className="relative size-full" style={focus ? {
            transform:'scale('+focus.scale+') translate('+(50-focus.x*100)+'%, '+(50-focus.y*100)+'%)'
          } : undefined}>
          <img src={item.imageUrl} draggable={false} alt={t('待编辑成片')} className="pointer-events-none block size-full" />
          <canvas ref={overlay} width={dims.width} height={dims.height} aria-label={t('局部修图蒙版画布')}
            className="absolute inset-0 size-full cursor-crosshair touch-none opacity-55"
            onPointerDown={begin} onPointerMove={move} onPointerUp={end} onPointerCancel={event => end(event,true)}
            onLostPointerCapture={event => end(event,true)} />
          {survey && <div className="pointer-events-none absolute border border-dashed border-white outline outline-1 outline-black/70"
            style={{ left:survey.box.x*100+'%',top:survey.box.y*100+'%',width:survey.box.width*100+'%',height:survey.box.height*100+'%' }} />}
          </div>
        </div>}
        {dims && <p className="text-xs text-muted-foreground">{dims.width} × {dims.height}</p>}
        {template && <p className="text-xs text-muted-foreground">{t(scope==='background'?'用青色圈出要保留的人、头发和前景；轮廓以外才是新背景。':'只标要修改的布料；把皮肤、头发、背景和不改的饰品留在红区之外。')}</p>}
        {preview && coverage && template && <p role="status" className="text-xs">{t('红色为实际修改区。完全保护：{n}%',{n:(100*coverage.protected/(coverage.protected+coverage.editable)).toFixed(1)})}</p>}
      </div>
      <div className="space-y-3">
        {template && <label className="block text-sm">{t(scope==='background'?'目标背景':'目标服装颜色或材质')}
          <textarea className="mt-1 min-h-16 w-full rounded border bg-background p-2" maxLength={INPAINT_TEMPLATE_PROMPT_LIMIT} value={description} disabled={pending}
            placeholder={t(scope==='background'?'例如：阴天的玻璃温室，柔和自然光':'例如：深海蓝哑光棉布，保留原有缝线')}
            onChange={e=>setDescription(e.target.value)} />
        </label>}
        {template&&<div className="space-y-1">
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={colorGuide} disabled={pending} onChange={e=>setColorGuide(e.target.checked)}/>
            {t(scope==='background'?'指定单色背景基色':'锁定服装目标色')}
          </label>
          {colorGuide&&<label className="flex items-center gap-2 text-sm">{t('目标色')}
            <Input aria-label={t('目标色')} type="color" className="h-8 w-14 p-0.5" value={targetColor} disabled={pending} onChange={e=>setTargetColor(e.target.value)}/>
            <code>{targetColor}</code>
          </label>}
          {scope==='background'&&<p className="text-xs text-muted-foreground">{t('生成时原图和蒙版发往所选 RunningHub；选区之外在本机保留原像素。')}</p>}
          {scope==='background'&&colorGuide&&<p className="text-xs text-muted-foreground">{t('单色模式只保留整体光照渐变，不保留生成的物件。')}</p>}
          {scope==='garment'&&<p className="text-xs text-muted-foreground">{t('可在指令中要求保留剪裁、缝线和阴影；只回贴所画选区。')}</p>}
        </div>}
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" variant={tool==='brush'&&!erase?'default':'outline'} aria-pressed={tool==='brush'&&!erase} disabled={pending||!!outlineCount} onClick={() => {setTool('brush');setErase(false)}}><BrushIcon />{t('画笔')}</Button>
          <Button type="button" size="sm" variant={tool==='brush'&&erase?'default':'outline'} aria-pressed={tool==='brush'&&erase} disabled={pending||!!outlineCount} onClick={() => {setTool('brush');setErase(true)}}><EraserIcon />{t('橡皮')}</Button>
          <Button type="button" size="sm" variant={tool==='polygon'&&!erase?'default':'outline'} aria-pressed={tool==='polygon'&&!erase} disabled={pending||!!outlineCount}
            onClick={()=>{setTool('polygon');setErase(false)}}>{t('多边形选区')}</Button>
          <Button type="button" size="sm" variant={tool==='polygon'&&erase?'default':'outline'} aria-pressed={tool==='polygon'&&erase} disabled={pending||!!outlineCount||!count}
            onClick={()=>{setTool('polygon');setErase(true)}}>{t('减去多边形')}</Button>
          {scope==='background'&&<Button type="button" size="sm" variant={tool==='color'?'default':'outline'} aria-pressed={tool==='color'} disabled={pending||!!outlineCount}
            onClick={()=>setTool('color')}>{t('点取背景色')}</Button>}
          {template&&<>
            <Button type="button" size="sm" variant={tool==='edge'?'default':'outline'} aria-pressed={tool==='edge'} disabled={pending||!!outlineCount||!count}
              onClick={()=>setTool('edge')}>{t('旧色跟边')}</Button>
          </>}
          {(template || survey)&&<>
            <Button type="button" size="sm" variant={tool==='guard'?'default':'outline'} aria-pressed={tool==='guard'} disabled={pending||!!outlineCount||!!edgeCount}
              onClick={()=>setTool('guard')}>{t('保护笔')}</Button>
          </>}
          <Button type="button" size="sm" variant="ghost" disabled={!(count||outlineCount) || pending} onClick={() => { if (polygon.current.length){polygon.current.pop();setOutlineCount(polygon.current.length)}else layers.current.pop(); replay() }}><Undo2Icon />{t('撤销一笔')}</Button>
          <Button type="button" size="sm" variant="ghost" disabled={!(count||outlineCount) || pending} onClick={() => { clearOutline(); layers.current=[]; replay() }}>{t('清空蒙版')}</Button>
        </div>
        {tool==='polygon' && <div className="flex flex-wrap items-center gap-1">
          <small className="basis-full text-muted-foreground">{t('依次点击轮廓点，至少 3 点后闭合；也可改用画笔和橡皮微调。')}</small>
          <Button type="button" size="sm" variant="outline" disabled={outlineCount<3||pending||!!draftScope}
            onClick={()=>{layers.current.push({kind:'polygon',points:polygon.current,erase});clearOutline();replay()}}>{t('闭合轮廓')}</Button>
          {outlineCount>0 && <Button type="button" size="sm" variant="ghost" onClick={()=>{clearOutline();replay()}}>{t('取消轮廓')}</Button>}
        </div>}
        {tool==='color'&&<div className="space-y-1">
          <small className="text-muted-foreground">{t('点击纯色背景，只选相连的相近色；发丝间隔开的背景可再点取。')}</small>
          <label className="block text-sm">{t('背景颜色容差')} · {tolerance}<Input aria-label={t('背景颜色容差')} type="range" min="4" max="96" step="1" value={tolerance} onChange={e=>setTolerance(Number(e.target.value))}/></label>
        </div>}
        {tool==='guard'&&<small className="block text-muted-foreground">{t('保护笔锁定青色区域。画笔、橡皮、选区和跟边不能覆盖锁定；撤销该笔或清空即可解除。')}</small>}
        {tool==='edge'&&<div className="space-y-1">
          <small className="block text-muted-foreground">{t('在现有轮廓旁点击漏掉的旧色，只匹配相连的相近颜色。用保护笔先保住皮肤和饰品。')}</small>
          <label className="block text-sm">{t('跟边上限（原图像素）')} · {edgeLimit}<Input type="range" min="1" max={RETOUCH_EDGE_LIMIT} step="1"
            aria-label={t('跟边上限（原图像素）')} value={edgeLimit} disabled={pending||!!edgeCount} onChange={e=>setEdgeLimit(Number(e.target.value))}/></label>
        </div>}
        {edgeCount>0&&<div className="space-y-1 rounded border p-2" role="status">
          <p className="text-xs">{t('黄色是建议新增的 {n} 个像素，尚未加入蒙版。',{n:edgeCount})}</p>
          <div className="flex flex-wrap gap-1">
            <Button type="button" size="sm" onClick={acceptEdge}>{t('采用跟边')}</Button>
            <Button type="button" size="sm" variant="outline" onClick={()=>{clearEdge();show()}}>{t('取消跟边')}</Button>
          </div>
        </div>}
        <label className="block text-sm">{t('笔刷半径（原图像素）')} · {radius}<Input aria-label={t('笔刷半径（原图像素）')} type="range" min="2" max="180" step="1" value={radius} onChange={event => setRadius(Number(event.target.value))} /></label>
        <label className="block text-sm">{t('羽化范围（原图像素）')} · {feather}<Input aria-label={t('羽化范围（原图像素）')} type="range" min="0" max="64" step="1" value={feather} onChange={event => { setFeather(Number(event.target.value)); setPreview(false);setCoverage(undefined);show() }} /></label>
        <Button type="button" variant="outline" size="sm" disabled={!count || !!outlineCount || pending || !!draftScope || !!edgeCount} aria-pressed={preview}
          onClick={reviewMask}>{t('预览羽化选区')}</Button>
        {template && <p className="text-xs text-muted-foreground">{t('羽化只向修改区过渡，不会改到保护区。请先预览红色范围，再保存草稿。')}</p>}
        <label className="block text-sm">{t('RunningHub 地区')}
          <select aria-label={t('RunningHub 地区')} className="min-h-10 w-full rounded border bg-background px-2" value={provider} disabled={pending}
            onChange={event => { const value = event.target.value; setProvider(isRunningHubProvider(value) ? value : ''); setAcceptCloud(false) }}>
            <option value="">{t('请选择地区')}</option>
            {Object.entries(RUNNINGHUB_APPS).map(([id, app]) => <option key={id} value={id}>{t(app.name)}</option>)}
          </select>
        </label>
        {provider && !apiConfig.providers[provider].apiKey.trim() && <p className="text-xs text-destructive">{t('请先配置所选 RunningHub 地区的 API Key。')}</p>}
        <label className="block text-sm">{t('可选引导图')}
          <Input aria-label={t('可选引导图')} type="file" accept="image/png,image/jpeg,image/webp" disabled={pending}
            onChange={event => { setGuide(event.target.files?.[0]); setAcceptCloud(false); setError('') }} />
        </label>
        {guide && <p className="text-xs text-muted-foreground">{t('引导图只用于蒙版内的形状与位置。文件仅在当前页面暂存，不写入草稿或历史。')}</p>}
        <label className="flex items-start gap-2 text-sm"><input className="mt-1" type="checkbox" checked={acceptCloud} disabled={!provider || pending}
          onChange={event => setAcceptCloud(event.target.checked)} />{t(guide?'我确认生成时将原图、蒙版及引导图发往所选 RunningHub AI 应用。保存草稿不会上传。':'我确认生成时将原图和蒙版发往所选 RunningHub AI 应用。保存草稿不会上传。')}</label>
      </div>
    </div>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <div className="flex justify-end gap-2">
      <Button type="button" variant="outline" disabled={pending || closing} onClick={close}>{t('取消')}</Button>
      <Button type="button" disabled={!count || !!outlineCount || !cloudReady || pending || closing || !!draftScope || !!edgeCount || Boolean(survey && (!preview || !coverage?.editable)) || Boolean(template && (!preview || !description.trim()))} onClick={() => void save()}>{t('保存蒙版草稿')}</Button>
    </div>
  </DialogContent>
}
