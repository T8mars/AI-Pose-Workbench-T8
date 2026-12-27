import type { GenerationHistoryItem } from '@/types/gallery'
import type { PrivacyMarks } from './manualPrivacy'
import type { SeedanceBatch } from './seedanceBatch'
import type { ShootLedger } from './shootProgress'
import { belongsToShot, shareableLink, shootLinks } from './shootLinks'
import { exposureName, historyDelivery } from './passedPhotos'
import { reviewKey } from './photoSurvey'
import { historyMediaStatus } from './generationPrivacy'
import { outputIsPrivate } from './manualPrivacy'
import { folderSnapshot, scanFolder, type FolderPhoto } from './folderSurvey'
import { localIdentity } from './localIdentity'

export type PlanCheck = { id:string; scans:Map<string,FolderPhoto[]>; failed:Set<string> }

/** No cross-directory reads while opening a plan. "Saved" is a queue receipt,
 * not proof that a user has not edited or moved an output since then. */
export function seriesStatus(planId:string,batches:SeedanceBatch[],ledger:ShootLedger|undefined,
  history:GenerationHistoryItem[],marks:PrivacyMarks,check?:PlanCheck) {
  const links=shootLinks(planId,batches,ledger)
  if(!links||!ledger)return
  const receipts=ledger[planId].receipts
  const all=receipts.reduce((n,r)=>n+r.rounds.length*r.copies,0)
  const ordered=[...links.values()].sort((a,b)=>a.round-b.round||a.copy-b.copy)
  const seen=new Map<string,GenerationHistoryItem|null>()
  for(const h of history)seen.set(h.id,seen.has(h.id)?null:h)
  const folders=new Map<string,SeedanceBatch>()
  const entries=ordered.map(link=>{
    const {batch,job,round,copy}=link
    const item=seen.get(job.id)
    const done=job.status==='done'&&!job.skipped&&!job.abandoned
    const hidden=!shareableLink(link,marks)||item===null||item&&(!belongsToShot(item,link)||
      outputIsPrivate(item,marks)||historyMediaStatus(item)==='restricted')
    if(batch.folder&&!hidden&&done)folders.set(batch.id,batch)
    return {round,copy,batch,job,done,hidden,photo:done&&!hidden&&item?item:undefined}
  })
  const candidates=entries.flatMap(e=>e.photo?[e.photo]:[])
  const allowed=new Set(historyDelivery(candidates,marks,{},batches,true,ledger).files.map(f=>f.key))
  const photos=candidates.filter(item=>allowed.has(reviewKey(item)))
  const id=localIdentity(JSON.stringify([planId,receipts,entries.map(e=>[e.job.id,e.batch.folder?.token,
    e.job.status,e.job.resultId,e.job.disk,e.hidden,e.photo?.createdAt])]))
  const verified=check?.id===id?check:undefined
  const jobs=entries.map(e=>{
    const {job,batch,round,copy,done,hidden,photo}=e
    const name=exposureName(round,copy)
    const local=!!photo&&allowed.has(reviewKey(photo))
    const saved=done&&!hidden&&!!batch.folder&&job.disk==='saved'&&job.resultId===job.id
    const record=saved?verified?.scans.get(batch.id)?.find(p=>p.id===job.id):undefined
    const proof=record?.proof
    const checked=!!proof&&proof.round===round&&proof.copy===copy&&proof.id===job.id
    const issue=hidden?'已隐藏':!done?(job.abandoned||job.skipped?'已跳过':job.status==='failed'?'生成失败':
      job.status==='attention'||job.status==='unknown'?'待核对':'尚未出图'):
      batch.folder&&!saved?(job.disk==='conflict'?'写入冲突':job.disk==='full'?'磁盘空间不足':'未落盘'):
      saved&&verified&&!checked?(record?.reason==='missing'?'目录文件缺失':record?.reason==='changed'?'文件与凭证不符':
        record?.reason==='receipt'?'缺少文件凭证':verified.failed.has(batch.id)||record?.reason==='unverified'?'核对失败':'未取得核验结果'):
      !local?'历史无本机原图':''
    return {name,local,saved,checked,done,issue,target:hidden?undefined:{batch:batch.id,item:job.id}}
  })
  return {id,planId,photos,all,archived:all-links.size,batches:receipts.length,folders:[...folders.values()],
    checked:verified?jobs.filter(j=>j.checked).length:undefined,done:jobs.filter(j=>j.done).length,
    saved:jobs.filter(j=>j.saved).length,issues:jobs.filter(j=>!!j.issue)}
}

export async function checkSeries(id:string,folders:SeedanceBatch[],live:()=>boolean) {
  const result:PlanCheck={id,scans:new Map(),failed:new Set()}
  for(const batch of folders){
    if(!live())return
    try{
      const {slots}=await folderSnapshot(batch)
      if(!live())return
      result.scans.set(batch.id,await scanFolder(batch,slots,window.batchOutput,true))
    }catch{result.failed.add(batch.id)}
  }
  return live()?result:undefined
}
