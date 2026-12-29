import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { ClipboardCheckIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { t } from '@/i18n'
import { rasterPixels } from '@/lib/localInpaintBrowser'
import { auditMaskedContact, contactCoverageAt, contactPointEligible, mayExportContact, type ContactPoint, type MarkedContactPoint, type MaskedContactAudit } from '@/lib/maskedContactReview'
import { contactMaskSource, type ContactMaskHandoff, type ContactMaskSource as Evidence } from '@/lib/contactMaskHandoff'
import type { GenerationHistoryItem } from '@/types/gallery'
import { ContactMaskDraft } from './ContactMaskDraft'

type Ready={audit:MaskedContactAudit;before:HTMLCanvasElement;result:HTMLCanvasElement;source:Evidence}

export function MaskedContactReviewButton({item,compact=false,continueEdit}:{item:GenerationHistoryItem;compact?:boolean;
    continueEdit:(handoff:ContactMaskHandoff)=>void}) {
  const evidence=contactMaskSource(item),[open,setOpen]=useState(false)
  if(!evidence)return null
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild><Button type="button" size={compact?'icon-sm':'sm'} variant="outline"
      aria-label={t('复核手部修图')} title={t('复核手部修图')}><ClipboardCheckIcon />{!compact&&t('复核手部修图')}</Button></DialogTrigger>
    {open&&<ContactEditor evidence={evidence} close={()=>setOpen(false)} continueEdit={handoff=>{continueEdit(handoff);setOpen(false)}} />}
  </Dialog>
}

function ContactEditor({evidence,close,continueEdit}:{evidence:Evidence;close:()=>void;continueEdit:(handoff:ContactMaskHandoff)=>void}) {
  const ticket=useRef(0),canvas=useRef<HTMLCanvasElement>(null)
  const [raster,setRaster]=useState<Ready>()
  const [broken,setBroken]=useState(false)
  const [showBefore,setShowBefore]=useState(false)
  const [sawBefore,setSawBefore]=useState(false)
  const [mask,setMask]=useState(false)
  const [visible,setVisible]=useState(-1)
  const [scope,setScope]=useState<'selected'|'retained'>('selected')
  const [marks,setMarks]=useState<MarkedContactPoint[]>([])
  const [occluded,setOccluded]=useState(false)
  const [full,setFull]=useState(false)
  const [draft,setDraft]=useState(false)
  const [cursor,setCursor]=useState<ContactPoint>()
  const [connected,setConnected]=useState(false)
  const [contact,setContact]=useState(false)
  const [message,setMessage]=useState('')
  const {before,result,width,height}=evidence,maskUrl=evidence.mask
  const ready=raster?.source.before===before&&raster.source.result===result&&raster.source.mask===maskUrl&&
      raster.source.width===width&&raster.source.height===height&&raster.source.itemId===evidence.itemId&&
      raster.source.parentId===evidence.parentId&&raster.source.referenceId===evidence.referenceId&&
      raster.source.provider===evidence.provider?raster:undefined
  const audit=ready?.audit
  const display=useMemo(()=>audit&&(full?{left:0,top:0,width:audit.width,height:audit.height}:audit.crop),[audit,full])

  useEffect(()=>{
    const id=++ticket.current
    setRaster(undefined);setBroken(false);setShowBefore(false);setSawBefore(false);setMask(false)
    setVisible(-1);setMarks([]);setCursor(undefined);setConnected(false);setContact(false);setMessage('')
    setScope('selected');setOccluded(false);setFull(false);setDraft(false)
    void Promise.all([rasterPixels(before),rasterPixels(result),rasterPixels(maskUrl)]).then(([old,img,stencil])=>{
      if(id!==ticket.current)return
      if([old,img,stencil].some(f=>f.geometry.width!==width||f.geometry.height!==height))throw new Error('native-size-mismatch')
      const read=(c:CanvasRenderingContext2D)=>c.getImageData(0,0,width,height).data
      const audit=auditMaskedContact(width,height,read(old.ctx),read(img.ctx),read(stencil.ctx))
      setRaster({audit,before:old.canvas,result:img.canvas,source:evidence})
    }).catch(()=>{if(id===ticket.current)setBroken(true)})
    return ()=>{ticket.current++}
  },[before,result,maskUrl,width,height,evidence.itemId,evidence.parentId,evidence.referenceId,evidence.provider])

  useEffect(()=>{
    if(!ready||!display||draft)return
    const g=canvas.current?.getContext('2d',{willReadFrequently:true})
    if(!g)return
    const {matte,width}=ready.audit,crop=display
    g.clearRect(0,0,crop.width,crop.height)
    g.drawImage(showBefore?ready.before:ready.result,crop.left,crop.top,crop.width,crop.height,0,0,crop.width,crop.height)
    if(mask){
      const f=g.getImageData(0,0,crop.width,crop.height)
      for(let y=0;y<crop.height;y++)for(let x=0;x<crop.width;x++){
        const i=(y*crop.width+x)*4,weight=matte[(y+crop.top)*width+x+crop.left]/255*.3
        f.data[i]=Math.round(f.data[i]*(1-weight)+255*weight)
        f.data[i+1]=Math.round(f.data[i+1]*(1-weight)+64*weight)
        f.data[i+2]=Math.round(f.data[i+2]*(1-weight)+110*weight)
      }
      g.putImageData(f,0,0)
    }
    if(!showBefore){
      const radius=Math.max(5,Math.min(24,Math.round(crop.width/45)))
      for(const [i,m] of marks.entries()){
        const x=m.x-crop.left,y=m.y-crop.top
        g.beginPath();g.arc(x,y,radius,0,Math.PI*2);g.fillStyle=m.scope==='retained'?'#146c9c':'#0c5b52';g.fill();g.strokeStyle='#fff';g.lineWidth=1.5;g.stroke()
        g.font='bold '+Math.round(radius*1.7)+'px sans-serif';g.fillStyle='#fff';g.textAlign='center';g.textBaseline='middle';g.fillText(String(i+1),x,y)
      }
      if(cursor){
        g.strokeStyle='#111';g.lineWidth=2
        const x=cursor.x-crop.left,y=cursor.y-crop.top
        g.strokeRect(x-4,y-4,8,8)
      }
    }
  },[ready,showBefore,mask,marks,cursor,display,draft])

  const checkable=!!audit&&audit.outsideChanged===0&&audit.insideChanged>0
  const canMark=checkable&&!showBefore&&!draft&&visible>0
  const mayExport=!draft&&mayExportContact(audit,visible,marks,sawBefore&&!showBefore,connected,contact,occluded)
  function mark(at:ContactPoint){
    if(!audit||!canMark||marks.length>=visible)return
    const cover=contactCoverageAt(audit,at)
    if(!contactPointEligible(audit,marks,{...at,scope})){
      setMessage(t(cover==='retained'&&scope==='selected'
        ?'此指尖在原蒙版外。若它本来就正确，请标为保留。'
        :scope==='retained'?'请选择原蒙版外确实保留的指尖，位置不要重复。':'请在蒙版内标记可见指尖，位置不要重复。'))
      return
    }
    setMarks([...marks,{...at,scope}]);setMessage(cover==='feather'?t('这个指尖位于羽化边，请放大确认细节。'):'')
  }
  function click(e:PointerEvent<HTMLCanvasElement>){
    if(!display||!canMark||e.button!==0)return
    const r=e.currentTarget.getBoundingClientRect(), c=display
    mark({x:c.left+Math.floor((e.clientX-r.left)/r.width*c.width),y:c.top+Math.floor((e.clientY-r.top)/r.height*c.height)})
  }
  function key(e:KeyboardEvent<HTMLCanvasElement>){
    if(!display||!canMark)return
    const c=display
    const at=cursor??{x:c.left+Math.floor(c.width/2),y:c.top+Math.floor(c.height/2)}
    if(e.key==='Enter'){e.preventDefault();mark(at);return}
    if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key))return
    e.preventDefault()
    const n=e.shiftKey?10:1
    setCursor({x:Math.max(c.left,Math.min(c.left+c.width-1,at.x+n*(Number(e.key==='ArrowRight')-Number(e.key==='ArrowLeft')))),
      y:Math.max(c.top,Math.min(c.top+c.height-1,at.y+n*(Number(e.key==='ArrowDown')-Number(e.key==='ArrowUp'))))})
  }
  function exportCopy(){
    if(!mayExport||!ready)return
    // The saved edit is an immutable local PNG. Re-encoding the display canvas
    // would round partially transparent RGB channels; download those exact bytes.
    const link=document.createElement('a')
    link.href=ready.source.result
    link.download='masked-contact-reviewed.png'
    link.click();close()
  }

  return <DialogContent className="max-h-[94dvh] max-w-5xl overflow-auto sm:max-w-5xl">
    <DialogHeader><DialogTitle>{t('复核手部修图')}</DialogTitle>
      <DialogDescription>{t('修图完成不等于手部结构正确。这里仅做人工复核，不上传、不重跑、不覆盖原图。')}</DialogDescription></DialogHeader>
    {broken&&<p role="alert" className="text-sm text-destructive">{t('无法核对原图、修图与原蒙版。请保留原图。')}</p>}
    {!broken&&!ready&&<p role="status" className="text-sm">{t('正在读取本地图片…')}</p>}
    {draft&&ready&&<ContactMaskDraft audit={ready.audit} source={ready.before} binding={ready.source} close={()=>setDraft(false)} continueEdit={continueEdit} />}
    {audit&&display&&!draft&&<div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_16rem]">
      <div className="space-y-2">
        <canvas ref={canvas} width={display.width} height={display.height} tabIndex={0}
          className={'block h-auto w-full rounded-md bg-muted '+(canMark?'cursor-crosshair':'')}
          aria-label={t('手部修图局部画布')} onPointerUp={click} onKeyDown={key} />
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" aria-pressed={showBefore}
            onClick={()=>{setShowBefore(true);setSawBefore(true)}}>{t('查看原图')}</Button>
          <Button type="button" variant="outline" size="sm" aria-pressed={!showBefore}
            onClick={()=>setShowBefore(false)}>{t('查看修图')}</Button>
          <Button type="button" variant="outline" size="sm" aria-pressed={mask}
            onClick={()=>setMask(x=>!x)}>{t('显示原蒙版')}</Button>
          <Button type="button" variant="outline" size="sm" aria-pressed={full}
            onClick={()=>{setFull(!full);setCursor(undefined)}}>{t(full?'查看局部':'查看全图')}</Button>
          <Button type="button" variant="outline" size="sm" disabled={!checkable}
            onClick={()=>{setDraft(true);setMessage('')}}>{t('修订子蒙版')}</Button>
        </div>
        <p className="text-xs text-muted-foreground">{audit.outsideChanged?t('蒙版外发生改动：{n} 个像素',{n:audit.outsideChanged}):t('蒙版外预览像素一致：{n} 个像素',{n:audit.outside})}</p>
        {!checkable&&<p role="alert" className="text-sm text-destructive">{audit.outsideChanged
          ?t('修图改动了蒙版外，不能作为已复核副本导出。'):t('选区内没有改动，请保留原图。')}</p>}
      </div>
      <div className="space-y-2">
        <label className="block text-sm">{t('预计可见指尖数')}
          <select className="mt-1 w-full rounded border bg-background p-1" value={visible} aria-label={t('预计可见指尖数')}
            disabled={!checkable} onChange={e=>{setVisible(Number(e.target.value));setMarks([]);setConnected(false);setContact(false);setOccluded(false);setMessage('')}}>
            <option value={-1}>{t('请选择')}</option><option value={0}>{t('没有可单独辨认的指尖（遮挡或卷曲）')}</option>
            {[1,2,3,4,5].map(n=><option value={n} key={n}>{n}</option>)}
          </select></label>
        <p className="text-xs text-muted-foreground">{t('只标记应当看得见的指尖。被遮住的不计数；不要把残影当指尖。')}</p>
        {visible>0&&<div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" disabled={!canMark} aria-pressed={scope==='selected'}
            onClick={()=>{setScope('selected');setMessage('')}}>{t('标记选区内指尖')}</Button>
          <Button type="button" size="sm" variant="outline" disabled={!canMark} aria-pressed={scope==='retained'}
            onClick={()=>{setScope('retained');setMessage('')}}>{t('标记保留指尖')}</Button>
        </div>}
        {visible===0&&<label className="flex gap-2 text-sm"><input type="checkbox" checked={occluded}
          onChange={e=>setOccluded(e.target.checked)} />{t('已对照原图，确实没有可单独辨认的指尖。')}</label>}
        <p role="status" className="text-sm">{t('人工标记：{n}/{total}',{n:marks.length,total:Math.max(0,visible)})}
          {' · '}{t('选区内 {n}，原样保留 {m}',{n:marks.filter(x=>x.scope!=='retained').length,m:marks.filter(x=>x.scope==='retained').length})}</p>
        <Button type="button" size="sm" variant="outline" disabled={!marks.length} onClick={()=>{setMarks(x=>x.slice(0,-1));setMessage('')}}>{t('撤销指尖标记')}</Button>
        <label className="flex gap-2 text-sm"><input type="checkbox" checked={connected} disabled={!checkable}
          onChange={e=>setConnected(e.target.checked)}/>{t('手腕、手掌和已标记指尖连接正确。')}</label>
        <label className="flex gap-2 text-sm"><input type="checkbox" checked={contact} disabled={!checkable}
          onChange={e=>setContact(e.target.checked)}/>{t('物体接触边缘和遮挡关系正常。')}</label>
      </div>
    </div>}
    {!draft&&message&&<p role="alert" className="text-sm text-destructive">{message}</p>}
    {!draft&&<div className="flex justify-end gap-2">
      <Button type="button" variant="outline" onClick={close}>{t('保留原图')}</Button>
      <Button type="button" disabled={!mayExport} onClick={exportCopy}>{t('下载人工复核副本')}</Button>
    </div>}
  </DialogContent>
}

