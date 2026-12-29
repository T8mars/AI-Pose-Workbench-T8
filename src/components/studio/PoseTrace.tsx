import { useEffect,useImperativeHandle,useRef,useState,type Ref } from 'react'
import { createPortal } from 'react-dom'
import { workImageSize } from '@/lib/workPackRaster'
import { rasterImageMime } from '@/lib/imageFiles'
import { t } from '@/i18n'

export type TraceControls={hide:()=>void;clear:()=>void}
const initial={x:0,y:0,zoom:100}
const clamp=(v:number,max:number)=>Math.min(max,Math.max(-max,v))

/** A transient DOM layer, never a texture in the rig or an editor model field. */
export function PoseTrace({controls,mount,disabled,preview}:{
  controls:Ref<TraceControls>;mount:HTMLDivElement|null;disabled:boolean;preview:boolean
}){
  const file=useRef<HTMLInputElement>(null)
  const active=useRef({generation:0,url:''})
  const drag=useRef<{id:number;x:number;y:number;left:number;top:number}|null>(null)
  const [url,setUrl]=useState('')
  const [frame,move]=useState(initial)
  const [opacity,fade]=useState(42)
  const [adjust,place]=useState(false)
  const [visible,show]=useState(false)
  const [pressed,peek]=useState(false)
  const [error,warn]=useState('')
  function reset(){
    drag.current=null;move(initial);fade(42);place(false);peek(false)
  }
  function hide(){
    active.current.generation++
    drag.current=null;show(false);place(false);peek(false)
  }
  function clear(){
    active.current.generation++
    if(active.current.url)URL.revokeObjectURL(active.current.url)
    active.current.url='';setUrl('');reset();show(false);warn('')
  }
  useImperativeHandle(controls,()=>({hide,clear}),[])
  useEffect(()=>{
    const resource=active.current
    const blur=()=>{peek(false);drag.current=null}
    window.addEventListener('blur',blur)
    return ()=>{
      window.removeEventListener('blur',blur)
      resource.generation++
      if(resource.url)URL.revokeObjectURL(resource.url)
      resource.url=''
    }
  },[])
  async function load(blob:File){
    const id=++active.current.generation
    warn('')
    let pending=''
    try{
      if(!blob.size||blob.size>12*1024*1024)throw Error()
      await workImageSize(blob)
      const mime=await rasterImageMime(blob)
      if(!mime||!['image/png','image/webp','image/jpeg'].includes(mime))throw Error()
      if(id!==active.current.generation)return
      pending=URL.createObjectURL(blob.slice(0,blob.size,mime))
      const image=new Image()
      image.src=pending
      await image.decode()
      if(!image.naturalWidth||!image.naturalHeight||image.naturalWidth*image.naturalHeight>24_000_000)throw Error()
      if(id!==active.current.generation)return
      if(active.current.url)URL.revokeObjectURL(active.current.url)
      active.current.url=pending;pending=''
      setUrl(active.current.url);reset();show(true)
    }catch{
      if(id===active.current.generation)warn(t('请选择可读取的 PNG、JPG 或 WebP，不超过 12 MB 和 2400 万像素。'))
    }finally{if(pending)URL.revokeObjectURL(pending)}
  }
  const enabled=visible&&!preview&&!disabled
  return <div className="p3d-trace">
    {url&&mount&&visible&&!preview&&createPortal(
      <div aria-hidden="true" className={'trace-layer'+(adjust&&enabled?' adjusting':'')}
        onPointerDown={e=>{
          if(!adjust||!enabled||e.button!==0||drag.current)return
          e.currentTarget.setPointerCapture(e.pointerId)
          drag.current={id:e.pointerId,x:e.clientX,y:e.clientY,left:frame.x,top:frame.y}
        }}
        onPointerMove={e=>{
          const start=drag.current
          if(!start||!adjust||!enabled||start.id!==e.pointerId)return
          const {width,height}=e.currentTarget.getBoundingClientRect()
          if(width&&height)move({...frame,x:clamp(start.left+(e.clientX-start.x)*100/width,90),y:clamp(start.top+(e.clientY-start.y)*100/height,90)})
        }}
        onPointerUp={()=>{drag.current=null}} onPointerCancel={()=>{drag.current=null}} onLostPointerCapture={()=>{drag.current=null}}>
        <img alt="" draggable={false} src={url} style={{opacity:pressed?0:opacity/100,
          transform:'translate('+frame.x+'%,'+frame.y+'%) scale('+frame.zoom/100+')'}}/>
        {adjust&&enabled&&<span>{t('正在移动底图 · 锁定后可摆姿')}</span>}
      </div>,mount)}
    <input ref={file} type="file" hidden accept="image/png,image/jpeg,image/webp" aria-label={t('选择临摹底图')} disabled={disabled||preview}
      onChange={e=>{const input=e.currentTarget.files?.[0];e.currentTarget.value='';if(input)void load(input)}}/>
    <div className="p3d-row">
      <button type="button" disabled={disabled||preview} onClick={()=>file.current?.click()}>{t(url?'更换底图':'临摹底图')}</button>
      {!url&&<small>{t('只在本次摆姿显示，不导出')}</small>}
      {url&&<>
        <button type="button" disabled={disabled||preview} onClick={()=>visible?hide():show(true)}>{t(visible?'隐藏底图':'显示底图')}</button>
        <button type="button" disabled={disabled} onClick={clear}>{t('移除底图')}</button>
      </>}
    </div>
    {error&&<p role="alert">{error}</p>}
    {!!url&&visible&&!preview&&<fieldset disabled={disabled}>
      <legend>{t('临摹底图 · 不会导出')}</legend>
      <div className="p3d-row">
        <button type="button" aria-pressed={adjust} className={adjust?'on':''}
          onClick={()=>{drag.current=null;place(!adjust)}}>{t(adjust?'锁定并摆姿':'移动底图')}</button>
        <button type="button" className="trace-peek"
          onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);peek(true)}} onPointerUp={()=>peek(false)} onLostPointerCapture={()=>peek(false)}
          onPointerCancel={()=>peek(false)} onBlur={()=>peek(false)}
          onKeyDown={e=>{if(e.key===' '||e.key==='Enter')peek(true)}} onKeyUp={()=>peek(false)}>{t('按住对照')}</button>
        <button type="button" onClick={reset}>{t('底图居中')}</button>
      </div>
      <label>{t('透明度')}<input aria-label={t('底图透明度')} type="range" min={0} max={95} value={100-opacity} onChange={e=>fade(100-Number(e.target.value))}/>{100-opacity}%</label>
      <label>{t('缩放')}<input aria-label={t('底图缩放')} type="range" min={25} max={400} value={frame.zoom} onChange={e=>move({...frame,zoom:Number(e.target.value)})}/>{frame.zoom}%</label>
    </fieldset>}
  </div>
}
