export type Pressure = 'normal' | 'trim' | 'warning' | 'critical'
export type HealthSample = {
  at:number; rendererMiB:number; privateMiB?:number; availableMiB:number; totalMiB:number
  pressure:Pressure; lightSession:boolean; recovered:boolean
}
declare global {
  interface Window {
    workbenchHealth?: {
      status:()=>Promise<HealthSample|null>
      takeFresh:()=>Promise<boolean>
      subscribe:(listener:(sample:HealthSample)=>void)=>()=>void
      exportReport:()=>Promise<boolean>
      clearHttp:()=>Promise<void>
      httpBytes:()=>Promise<number>
    }
  }
}
const key='t8_runtime_prefs_v1'
export const PREVIEW_BUDGETS=[32,64,128,256,512] as const
export type RuntimeSettings={budget:number;low:boolean;autoTrim:boolean}
export function normalizeSettings(value?: Partial<RuntimeSettings>|null):RuntimeSettings {
  return {budget:PREVIEW_BUDGETS.find(n=>n===value?.budget)??128,low:value?.low===true,autoTrim:value?.autoTrim!==false}
}
function load():RuntimeSettings {
  try { return normalizeSettings(JSON.parse(localStorage.getItem(key)||'{}')) }
  catch {return normalizeSettings()}
}
let preferences=load()
let sample:HealthSample|null=null
let resumedSession=false
const listeners=new Set<()=>void>()
const notify=()=>listeners.forEach(fn=>fn())
export function watchRuntime(listener:()=>void) {
  listeners.add(listener)
  return ()=>{listeners.delete(listener)}
}
export const runtimeSettings=()=>preferences
export const runtimeSample=()=>sample
export function configureRuntime(patch:Partial<RuntimeSettings>){
  preferences=normalizeSettings({...preferences,...patch})
  if (patch.low!==undefined) resumedSession=true
  notify()
  try { localStorage.setItem(key,JSON.stringify(preferences));return true } catch {return false}
}
export function isLowMemory(){return preferences.low || Boolean(sample?.lightSession&&!resumedSession)}
export function conserveMemory(){return isLowMemory() || sample?.pressure==='critical' || sample?.pressure==='warning'}
export function limitNewSubmissions(){return sample?.pressure==='critical'}
export function startRuntimeMonitor(){
  const bridge=window.workbenchHealth
  let active=true
  const accept=(next:HealthSample|null)=>{
    if(!active||!next||next.at<(sample?.at??0))return
    sample=next
    notify()
  }
  const storage=(event:StorageEvent)=>{if(event.key===key){preferences=load();notify()}}
  window.addEventListener('storage',storage)
  const stop=bridge?.subscribe(accept)
  void bridge?.status().then(accept).catch(()=>{})
  return ()=>{active=false;stop?.();window.removeEventListener('storage',storage)}
}
