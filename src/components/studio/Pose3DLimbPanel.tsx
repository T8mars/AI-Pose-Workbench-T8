import { useRef, useState } from 'react'
import type { LimbMeasurement, Rig, SupportAudit } from '@/lib/pose3dSession'

type Report = { version: number; limbs:LimbMeasurement[]; supports: SupportAudit }
const names = { hand_l:'左手', hand_r:'右手', foot_l:'左脚', foot_r:'右脚', seat:'座面' }
const kinds = { wrist:'手腕', sole:'脚底', heel:'脚跟', forefoot:'前掌' }
const mm=(n:number)=> (n*1000).toFixed(1)+' mm'

function warnings({limbs,supports}:Report) {
  const results:string[]=[]
  for (const row of limbs) {
    if(row.status==='drift') results.push(names[row.id]+'锁点偏移 '+mm(row.gap!))
  }
  for(const row of supports.contacts) {
    if(!row.ok) results.push(names[row.id]+(row.gap===null?'不在支撑面内':'支撑偏差 '+mm(Math.abs(row.gap))))
  }
  if(supports.collision && !supports.collision.ok) {
    results.push('道具穿入 '+mm(supports.collision.maximumDepth)+'，地面穿入 '+mm(supports.collision.floorPenetration))
  }
  return results
}

/** Never use a previous report as permission to export. Read the actual rig
 * again even when the last operation was a drag or an imported project. */
export function usePoseInspection(version:number) {
  const [report,setReport] = useState<Report>()
  const [joint,setJoint] = useState('')
  const restore = useRef<(() => void) | undefined>(undefined)
  function back() {
    const prior = restore.current
    restore.current=undefined
    if(prior){prior();setJoint('')}
  }
  function check(rig:Rig,confirmOutput=false) {
    if(confirmOutput) back()
    const next={version,limbs:rig.limbAudit(),supports:rig.supportAudit()}
    setReport(next)
    const issues=warnings(next)
    return !confirmOutput || !issues.length ||
      window.confirm('出图前检查：\n'+issues.join('\n')+'\n确定按现状继续吗？取消可返回查看，不会修改姿势。')
  }
  const current=report?.version===version?report:undefined
  function panel(rig:Rig, disabled:boolean, select:(part:string)=>void, fail:(reason:string)=>void) {
    return <fieldset disabled={disabled}>
      <legend>出图前检查</legend>
      <div className="p3d-row">
        <button type="button" onClick={()=>{try{check(rig)}catch{fail('手脚检查未完成，请检查骨骼绑定。')}}}>检查手脚与支撑</button>
        {joint && <button type="button" onClick={back}>返回检查前视角</button>}
      </div>
      {current && <div role="region" aria-label="手脚检查结果">
        {current.limbs.map(row=><div key={row.id} className="p3d-row">
          <small>{names[row.id]} · {row.status==='unlocked'?'未锁定，未检查':row.status==='unavailable'?'未绑定，未检查':
            kinds[row.kind!]+' '+mm(row.gap!)+(row.status==='drift'?' · 超限':' · 正常')}</small>
          {row.status!=='unavailable' && <button type="button" aria-label={'侧看'+names[row.id]} aria-pressed={joint===row.id}
            onClick={()=>{try{
              back();select(row.id);restore.current=rig.inspectSide(row.id);setJoint(row.id)
            }catch{fail('无法定位该关节。')}}}>侧看</button>}
        </div>)}
        <small>{!current.supports.available?'该模型不支持道具接触量测。':!current.supports.collision?'未放置支撑道具。':
          '支点 '+current.supports.contacts.filter(x=>x.ok).length+'/'+current.supports.contacts.length+'，道具与地面'+(current.supports.collision.ok?'未超限':'存在偏差')}</small>
        {warnings(current).map(w=><div key={w} role="status"><strong>{w}</strong></div>)}
      </div>}
      <small>锁点偏差超过 15 mm 会提示。侧看不改变输出机位。此项不检测人体自穿插。</small>
    </fieldset>
  }
  return {check,back,panel,inspecting:!!joint}
}
