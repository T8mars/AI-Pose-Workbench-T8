import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { ownedHistoryImage } from '@/lib/historyMedia'
import { acquireThumbnail } from '@/lib/previewCache'
import { conserveMemory, watchRuntime } from '@/lib/runtimeHealth'

export function HistoryThumbnail({src,alt,className}:{src:string;alt:string;className:string}){
  const node=useRef<HTMLImageElement>(null)
  const small=useSyncExternalStore(watchRuntime,conserveMemory,()=>false)
  const [shown,setShown]=useState<{src:string;url:string}>()
  const original=ownedHistoryImage(src)
  const local=!!original||/^data:image\/(?:png|jpeg|webp|gif|avif);base64,/.test(src)
  useEffect(()=>{
    if(!local||!node.current)return
    let release:(()=>void)|undefined
    let disposed=false
    const show=()=>{release??=acquireThumbnail(src,url=>{if(!disposed)setShown({src,url})},original)}
    const hide=()=>{release?.();release=undefined;setShown(undefined)}
    if(typeof IntersectionObserver==='undefined'){show();return ()=>{disposed=true;release?.()}}
    const observer=new IntersectionObserver(entries=>{
      if(disposed||!entries.length)return
      if(entries[entries.length-1].isIntersecting)show()
      else hide()
    },{rootMargin:'230px'})
    observer.observe(node.current)
    return ()=>{disposed=true;observer.disconnect();release?.()}
  },[src,local,small,original])
  const view=local?(shown?.src===src?shown.url:undefined):src
  return <img ref={node} alt={alt} loading="lazy" decoding="async" src={view}
    className={className+(view?'':' opacity-0')} />
}
