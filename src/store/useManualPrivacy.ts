import { useCallback, useEffect, useRef, useState } from 'react'
import { idbRead, idbUpdate } from '@/lib/idbStorage'
import { changedPrivacy, PRIVACY_MARKS_KEY, type PrivacyKind, type PrivacyMarks } from '@/lib/manualPrivacy'

export async function readPrivacyMarks():Promise<PrivacyMarks> {
  const data = await idbRead<PrivacyMarks>(PRIVACY_MARKS_KEY)
  return data && typeof data==='object' && !Array.isArray(data) ? data : {}
}

export function useManualPrivacy() {
  const [marks,setMarks]=useState<PrivacyMarks>({})
  const [ready,setReady]=useState(false)
  const [error,setError]=useState(false)
  const channel=useRef<BroadcastChannel|null>(null)
  const latest=useRef(0)
  useEffect(()=>{
    let active=true
    const refresh=async()=>{
      const request=++latest.current
      try {
        const value=await readPrivacyMarks()
        if (active && request===latest.current) { setMarks(value);setReady(true);setError(false) }
      } catch { if (active && request===latest.current) {setReady(false);setError(true)} }
    }
    const bus=typeof BroadcastChannel==='undefined'?null:new BroadcastChannel(PRIVACY_MARKS_KEY)
    channel.current=bus
    if (bus) bus.onmessage=()=>void refresh()
    window.addEventListener('focus',refresh)
    void refresh()
    return ()=>{active=false;bus?.close();channel.current=null;window.removeEventListener('focus',refresh)}
  },[])
  const syncStored=useCallback((updated:PrivacyMarks, announce=false)=>{
    latest.current++
    setMarks(updated);setReady(true);setError(false)
    if (announce) channel.current?.postMessage(null)
  },[])
  const mark=useCallback(async (kind:PrivacyKind,id:string,privateLocal:boolean)=>{
    const updated=await idbUpdate<PrivacyMarks>(PRIVACY_MARKS_KEY,saved=>changedPrivacy(saved,kind,id,privateLocal))
    syncStored(updated,true)
  },[syncStored])
  return { marks, ready, mark, error, syncStored }
}
