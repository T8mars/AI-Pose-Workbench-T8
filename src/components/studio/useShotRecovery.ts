import { useLayoutEffect,useState,useRef,useEffect,useEffectEvent } from 'react'
import {
  recoveryKey,makeCheckpoint,decodeCheckpoint,encodeCheckpoint,type Checkpoint,type SheetState,
} from '@/lib/shotRecovery'

const readFailure='无法读取上次记录，未覆盖旧数据。请另存系列卡。'
const writeFailure='本机保存失败，请另存系列卡或检查可用空间。'
const conflict='其他窗口修改了恢复点，本窗口暂停自动保存。请另存系列卡。'
function read(){
  let raw:string|null=null
  try{
    raw=localStorage.getItem(recoveryKey)
    return {point:raw&&raw!=='off'?decodeCheckpoint(raw):null,raw,error:'',off:raw==='off'}
  }catch{return {point:null,raw,error:readFailure,off:false}}
}
export function useShotRecovery({open,ready,manual,base,style,opts,rows,locks,planId,available}:SheetState&{
  open:boolean;available:boolean;ready:()=>boolean;manual:boolean;base:string;style:string
}){
  const canWrite=useEffectEvent(ready)
  const [state,set]=useState(read)
  const last=useRef(state)
  useEffect(()=>{
    const sync=(event:StorageEvent)=>{
      if(event.key!==recoveryKey&&event.key!==null)return
      const next=read()
      last.current={...next,error:!next.off&&rows.length?conflict:next.error}
      set(last.current)
    }
    window.addEventListener('storage',sync)
    return ()=>window.removeEventListener('storage',sync)
  },[rows.length])
  function write(point:Checkpoint|null,off=false){
    const old=last.current
    try{
      const raw=off?'off':point?encodeCheckpoint(point):null
      if(localStorage.getItem(recoveryKey)!==old.raw){
        last.current={...old,error:conflict}
      }else{
        if(raw===null)localStorage.removeItem(recoveryKey)
        else localStorage.setItem(recoveryKey,raw)
        last.current={point,raw,off,error:''}
      }
    }catch{last.current={...old,error:writeFailure}}
    set(last.current)
  }
  // Synchronous bounded structural write so close/reload immediately after an
  // edit cannot race a pending timer or the queue's separate IDB transaction.
  useLayoutEffect(()=>{
    const old=last.current
    if(!open||!available||old.off||old.error||!rows.length||opts.art.grid||opts.trial||!canWrite())return
    try{
      const point=makeCheckpoint(base,{rows,opts,locks,planId},manual,style)
      if(old.point&&JSON.stringify({...point,card:{...point.card,date:old.point.card.date}})===old.raw)return
      write(point)
    }catch{last.current={...old,error:writeFailure};set(last.current)}
  },[open,available,rows,opts,locks,planId,manual,base,style,state.off,state.error])
  function retry(){
    // Retry only a failed write. Do not overwrite a damaged or newer copy from another window.
    if(last.current.error!==writeFailure||last.current.off)return
    last.current={...last.current,error:''}
    set(last.current)
  }
  return {...state,discard:()=>write(null),toggle:()=>write(null,!state.off),
    retry:state.error===writeFailure&&!state.off&&available&&rows.length?retry:undefined}
}
