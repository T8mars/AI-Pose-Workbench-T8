import { useState, type FormEvent } from 'react'
import type { PoseSupport, Rig, SupportAudit, SupportContact, SupportPreset } from '@/lib/pose3dSession'

const names:Record<SupportContact,string>={seat:'臀部贴座面',foot_l:'左脚落地',foot_r:'右脚落地',hand_l:'左手搭扶手',hand_r:'右手搭扶手'}
const cm=(x:number)=>(x*100).toFixed(1)
const mm=(x:number)=>(x*1000).toFixed(1)
export function Pose3DSupportPanel({value,rig,edit,enabled,disabled,version,presets}:{
 value?:PoseSupport;rig:Rig|null;edit:(apply:(r:Rig)=>void)=>void;enabled:boolean;disabled:boolean;version:number;presets:readonly SupportPreset[]
}){
 const [selected,setSelected]=useState('')
 const [report,setReport]=useState<{version:number;data:SupportAudit}|null>(null)
 const [notice,setNotice]=useState('')
 const preset=presets.find(x=>x.id===selected)??presets[0]
 const audited=report?.version===version?report.data:null
 const contacts:SupportContact[]=value?.kind==='chair'?['seat','foot_l','foot_r','hand_l','hand_r']:['foot_l','foot_r',value?.side==='r'?'hand_r':'hand_l']
 function apply(operation:(r:Rig)=>void){setNotice('');setReport(null);edit(operation)}
 function save(e:FormEvent<HTMLFormElement>){
  e.preventDefault()
  if(!value)return
  const fd=new FormData(e.currentTarget)
  const number=(key:string)=>Number(fd.get(key))/100
  const side=fd.get('side')==='r'?'r':'l'
  const flip=value.kind==='rail'&&side!==value.side
  apply(r=>r.supportSet({x:number('x'),z:number('z'),railHeight:number('rail'),...(value.kind==='chair'?{height:number('height')}:{side,contacts:value.contacts.filter(id=>!flip||!id.startsWith('hand'))})}))
 }
 return <fieldset disabled={disabled}><legend>座椅与扶手</legend>
  <div className="p3d-row" role="group" aria-label="支撑道具">
   {([['chair','座椅'],['rail','独立扶手'],['none','无道具']] as const).map(([id,label])=>
    <button key={id} type="button" aria-pressed={(value?.kind||'none')===id} className={(value?.kind||'none')===id?'on':''} onClick={()=>apply(r=>r.supportSet(id))}>{label}</button>)}
  </div>
  {enabled&&preset&&<><div className="p3d-row">
   <label>支撑预设 <select aria-label="支撑预设" value={preset.id} onChange={e=>setSelected(e.target.value)}>
    {presets.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
   <button type="button" onClick={()=>apply(r=>r.supportPose(preset.id))}>应用支撑预设</button>
  </div><small>应用预设会重摆人物并重置旧手脚锁；可撤销。只贴一个部位不会清空旧锁。</small></>}
  {value&&<>
   <form key={JSON.stringify(value)} onSubmit={save} className="p3d-presets">
    <div>
     <label>横移 (cm)<input name="x" defaultValue={cm(value.x)} type="number" step=".1" min={-200} max={200} required/></label>
     <label>前后 (cm)<input name="z" defaultValue={cm(value.z)} type="number" step=".1" min={-200} max={200} required/></label>
    </div><div>
     {value.kind==='chair'?<label>座面高 (cm)<input name="height" defaultValue={cm(value.height)} type="number" step=".1" min={31} max={66} required/></label>:
      <label>扶手侧<select name="side" defaultValue={value.side}><option value="l">人物左手</option><option value="r">人物右手</option></select></label>}
     <label>{value.kind==='chair'?'扶手高出座面 (cm)':'扶手离地 (cm)'}<input name="rail" defaultValue={cm(value.railHeight)} type="number" step=".1" min={value.kind==='chair'?14:60} max={value.kind==='chair'?32:135} required/></label>
    </div>
    <div><small>只移动道具，不会自动拖动人物。</small><button type="submit">应用道具尺寸</button></div>
   </form>
   {enabled?<><div className="p3d-row" role="group" aria-label="贴合指定部位">
    {contacts.map(id=><button key={id} type="button" onClick={()=>apply(r=>r.supportSnap(id))}>{names[id]}</button>)}
   </div>
   <button type="button" onClick={()=>{try{if(rig){setReport({version,data:rig.supportAudit()});setNotice('')}}catch(e){setNotice(e instanceof Error?e.message:String(e))}}}>检查支点与穿插</button>
   <div aria-live="polite" className="p3d-support-report">
    {notice&&<small>{notice}</small>}
    {audited?.collision&&<>
     <small>{audited.contacts.length?(audited.contacts.every(item=>item.ok)&&audited.collision.ok?'已记录的支点均贴合':'检查到支点偏离或局部穿插'):'还没有已记录的支点；可先贴合一个部位。'}</small>
     <small>{audited.contacts.map(x=>names[x.id]+'：'+(x.gap===null?'不在支撑面内':x.gap<0?'低于表面 '+mm(-x.gap)+' mm':'高于表面 '+mm(x.gap)+' mm')).join(' · ')}</small>
     <small>道具穿入最深 {mm(audited.collision.maximumDepth)} mm · 地面穿入 {mm(audited.collision.floorPenetration)} mm</small>
    </>}
   </div></>:<small>此模型仅可摆放道具；自动贴合和量测目前仅支持内置人体。</small>}
  </>}
  <small>接触检查只量测人体网格与道具、地面的局部关系，不是物理模拟。建议到侧面观察手脚。</small>
 </fieldset>
}
