import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { prepareContactMaskHandoff, type ContactMaskHandoff, type ContactMaskSource } from '@/lib/contactMaskHandoff'
import { Button } from '@/components/ui/button'
import { t } from '@/i18n'
import { encodeInpaintMask, rasterCanvas } from '@/lib/localInpaintBrowser'
import { assertContactSubmask, restoreContactSubmask, type MaskedContactAudit } from '@/lib/maskedContactReview'

async function readNativeStencil(file:File,width:number,height:number) {
  if(file.size<33||file.size>20*1024*1024)throw new Error('invalid-stencil')
  const head=new Uint8Array(await file.slice(0,24).arrayBuffer())
  const hdr=[137,80,78,71,13,10,26,10]
  if(hdr.some((v,i)=>head[i]!==v)||head[12]!==73||head[13]!==72||head[14]!==68||head[15]!==82)throw new Error('invalid-stencil')
  const size=new DataView(head.buffer)
  if(size.getUint32(16)!==width||size.getUint32(20)!==height)throw new Error('invalid-stencil-size')
  const bmp=await createImageBitmap(file)
  try{
    if(bmp.width!==width||bmp.height!==height)throw new Error('invalid-stencil-size')
    const {ctx}=rasterCanvas(width,height)
    ctx.drawImage(bmp,0,0)
    const a=ctx.getImageData(0,0,width,height).data,matte=new Uint8Array(width*height)
    for(let i=0;i<matte.length;i++){
      const n=i*4
      if(a[n]!==a[n+1]||a[n]!==a[n+2]||a[n+3]!==255)throw new Error('invalid-stencil')
      matte[i]=a[n]
    }
    return matte
  }finally{bmp.close()}
}

export function ContactMaskDraft({audit,source,binding,close,continueEdit}:{audit:MaskedContactAudit;source:HTMLCanvasElement;
  binding:ContactMaskSource;close:()=>void;continueEdit:(value:ContactMaskHandoff)=>void}){
  const live=useRef(0),canvas=useRef<HTMLCanvasElement>(null)
  const [input,setInput]=useState<Uint8Array>()
  const [working,setWorking]=useState<Uint8Array>()
  const [locked,setLocked]=useState<Uint8Array>()
  const [radius,setRadius]=useState(14)
  const [message,setMessage]=useState('')
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const [lockInvalid,setLockInvalid]=useState(false)
  const {crop,width,height}=audit
  useEffect(()=>()=>{live.current++},[])
  useEffect(()=>{
    const g=canvas.current?.getContext('2d',{willReadFrequently:true})
    if(!g)return
    g.clearRect(0,0,crop.width,crop.height)
    g.drawImage(source,crop.left,crop.top,crop.width,crop.height,0,0,crop.width,crop.height)
    const f=g.getImageData(0,0,crop.width,crop.height)
    for(let y=0;y<crop.height;y++)for(let x=0;x<crop.width;x++){
      const index=(y+crop.top)*width+x+crop.left,k=4*(y*crop.width+x)
      const a=working?.[index]??0
      const lock=locked?.[index]??0
      if(!a&&!lock&&!audit.matte[index])continue
      const color=lock?[30,195,228]:a>(input?.[index]??0)?[230,20,119]:a?[245,164,45]:[122,124,151]
      const weight=lock ? .55 : a ? .33+(a/255)*.13 : .14
      for(let c=0;c<3;c++)f.data[k+c]=Math.round(f.data[k+c]*(1-weight)+color[c]*weight)
    }
    g.putImageData(f,0,0)
  },[audit,crop,width,source,input,working,locked])
  async function load(kind:'working'|'lock',file:File|undefined){
    if(!file||busy)return
    const task=++live.current
    setBusy(true);setError('');setMessage('')
    if(kind==='working'){setWorking(undefined);setInput(undefined)}
    try{
      const f=await readNativeStencil(file,width,height)
      if(task!==live.current)return
      if(kind==='working'){
        assertContactSubmask(audit,f)
        if(!f.some(Boolean))throw new Error('empty-submask')
        setInput(f);setWorking(f)
      }else{
        setLocked(f);setWorking(input);setLockInvalid(false)
      }
    }catch(e){
      if(task===live.current&&kind==='lock')setLockInvalid(true)
      if(task===live.current)setError(e instanceof Error&&e.message==='contact-submask-exceeds-original'
        ?t('子蒙版超出原提交蒙版，未载入。'):t('请选择原尺寸的不透明灰度 PNG 蒙版。'))
    }finally{if(task===live.current)setBusy(false)}
  }
  function restore(e:PointerEvent<HTMLCanvasElement>){
    if(!working||busy||e.button!==0)return
    const b=e.currentTarget.getBoundingClientRect()
    const at={x:crop.left+Math.floor((e.clientX-b.left)*crop.width/b.width),y:crop.top+Math.floor((e.clientY-b.top)*crop.height/b.height)}
    setMessage('');setError('')
    const next=restoreContactSubmask(audit,working,locked,at,radius)
    if(next.blocked){setError(t('该点在原蒙版外或已锁定，未改动。'));return}
    setWorking(next.matte)
    setMessage(next.changed?t('本次补回 {n} 个蒙版像素',{n:next.changed}):t('此处没有可补回的范围。'))
  }
  function handoff(){
    if(!input||!working||busy||lockInvalid)return
    try{continueEdit(prepareContactMaskHandoff(binding,audit,input,working,locked))}
    catch{setError(t('无法继续：原图或蒙版校验未通过。'))}
  }
  async function exportDraft(){
    if(!working||working===input||busy)return
    const task=++live.current
    setBusy(true);setError('')
    try{
      const href=await encodeInpaintMask(working,width,height)
      if(task!==live.current)return
      const link=document.createElement('a')
      link.href=href;link.download='contact-submask.png';link.click()
    }catch{if(task===live.current)setError(t('无法导出蒙版草稿。'))}
    finally{if(task===live.current)setBusy(false)}
  }

  return <section className="grid gap-3 md:grid-cols-[minmax(0,1fr)_16rem]">
    <div className="space-y-2">
      <canvas className={'block h-auto w-full rounded-md '+(working?'cursor-crosshair':'')} width={crop.width} height={crop.height}
        ref={canvas} aria-label={t('子蒙版修订画布')} onPointerUp={restore} />
      <p className="text-xs text-muted-foreground">{t('灰紫：原可编辑范围；橙：已选；粉：本次补回；青：锁定。')}</p>
      {message&&<p role="status" className="text-sm">{message}</p>}
      {error&&<p role="alert" className="text-destructive text-sm">{error}</p>}
    </div>
    <div className="space-y-3">
      <p className="text-sm">{t('在子蒙版上点选漏掉的边缘。只在原提交蒙版内补回，不改变已锁定范围，也不会重新出图。')}</p>
      <label className="block text-sm">{t('导入更窄的子蒙版 PNG')}
        <input className="mt-1 block w-full text-xs" type="file" accept=".png,image/png" disabled={busy}
          onChange={e=>{const el=e.currentTarget;void load('working',el.files?.[0]);el.value=''}} />
      </label>
      <label className="block text-sm">{t('导入锁定区 PNG（可选）')}
        <input className="mt-1 block w-full text-xs" type="file" accept=".png,image/png" disabled={busy||!input}
          onChange={e=>{const el=e.currentTarget;void load('lock',el.files?.[0]);el.value=''}} />
      </label>
      <label className="block text-sm">{t('补选半径（原图像素）')} · {radius}
        <input className="block w-full" type="range" min={4} max={24} value={radius} disabled={busy||!working}
          onChange={e=>setRadius(Number(e.target.value))} />
      </label>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" disabled={busy||!working||working===input}
          onClick={()=>{setWorking(input);setMessage('');setError('')}}>{t('还原导入的子蒙版')}</Button>
        <Button type="button" size="sm" disabled={busy||!working||working===input} onClick={()=>void exportDraft()}>{t('下载蒙版草稿')}</Button>
      </div>
      <Button type="button" size="sm" disabled={busy||!working||lockInvalid} onClick={handoff}>{t('用此蒙版继续修原图')}</Button>
      <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={close}>{t('返回手部复核')}</Button>
    </div>
  </section>
}

