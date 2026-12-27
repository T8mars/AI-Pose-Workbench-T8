import type { ApiConfig } from '@/types/gallery'
import { localIdentity } from './localIdentity'
import { lineKey, type PhotoRow } from './photoPlan'
import type { PhotoSettings } from './photoSeries'
import type { SeedanceBatch } from './seedanceBatch'

export type Exposure = { round:number; copy:number }
export type SeriesRequest = { planId:string; revision:number; copies:number; rounds:number; signature:ReturnType<typeof shootSignature> }
type Receipt = { batchId:string; rounds:number[]; copies:number }
export type ShootProgress = Omit<SeriesRequest,'revision'|'copies'> & { receipts:Receipt[] }
export type ShootLedger = Record<string,ShootProgress>

// A small local change detector. Never retain the provider object (API key,
// endpoint), rendered prompts, filenames or images in the progress ledger.
export function shootSignature(config:ApiConfig,opts:PhotoSettings,custom:string|null|undefined,rows:PhotoRow[]) {
  const sign=(...values:unknown[])=>localIdentity(JSON.stringify(values))
  const p=config.activeProvider
  const model=config.providers[p].model
  return {
    channel:sign(p,model,p==='seedance'?config.seedanceParams[model]:null,config.sendStitchedSheet),
    styling:sign(config.stylePreset,config.styleCardNote,config.hair,opts.art,opts.rebuild,opts.rebuild?null:custom),
    copies:opts.copies, serial:opts.serial,
    rows:rows.map(r=>sign(lineKey(r.recipe),...(r.recipe.extraImages?.some(x=>x.purpose)?[r.recipe.extraImages.map(x=>[x.id,x.purpose])]:[]),r.note,r.seed??opts.seed,opts.groupSeed,...(r.decision?[r.decision]:[]),...(r.shot?[r.shot]:[]))),
  }
}
export function takenRounds(progress?:ShootProgress) {
  return new Set(progress?.receipts.flatMap(receipt=>receipt.rounds))
}
export function resumeRows(rows:PhotoRow[],progress?:ShootProgress) {
  if(!progress)return rows
  const taken=takenRounds(progress)
  return rows.map((row,i)=>!row.queued&&taken.has(i+1)?{...row,queued:true,selected:false}:row)
}
export function continuationChanges(progress:ShootProgress, signature:ShootProgress['signature']) {
  const before=progress.signature
  const taken=takenRounds(progress)
  return [
    before.channel!==signature.channel && '渠道、模型或出图参数',
    before.styling!==signature.styling && '风格、发型或提示词',
    before.serial!==signature.serial && '执行顺序',
    before.copies!==signature.copies && '每轮张数 '+before.copies+' → '+signature.copies,
    signature.rows.some((key,i)=>!taken.has(i+1)&&key!==before.rows[i]) && '剩余轮的参考图、排表种子或补充词',
  ].filter(Boolean).join('、')
}
export function shootStatus(progress:ShootProgress,batches:SeedanceBatch[]) {
  let planned=0, present=0, done=0, attention=0
  for(const receipt of progress.receipts){
    planned+=receipt.rounds.length*receipt.copies
    const batch=batches.find(b=>b.id===receipt.batchId)
    if(!batch)continue
    for(const item of batch.items){
      present++
      if(item.status==='done'&&!item.skipped&&!item.abandoned)done++
      if(['attention','unknown','failed'].includes(item.status)||item.skipped||item.abandoned)attention++
    }
  }
  return {planned,done,attention,archived:planned-present,pending:present-done-attention}
}

/** Runs inside the queue's read/write transaction, alongside all item snapshots.
 * Even unknown / staged / skipped exposures already have a queue identity.
 * Recovery and retries belong to that original item, never to a new series send. */
export function addReceipt(ledger:ShootLedger|undefined,batch:SeedanceBatch):ShootLedger|undefined {
  const run=batch.director?.shoot
  if(!run)return ledger
  const {planId,rounds,copies,revision,signature}=run
  if(!/^[\w-]{1,100}$/.test(planId)||planId in Object.prototype ||
     !Number.isInteger(rounds)||rounds<1||rounds>100||![1,2,4,8].includes(copies)||signature.rows.length!==rounds||
     signature.copies!==copies||!batch.items.length)throw Error('续拍计划信息不完整，请重新预览。')
  const prior=ledger?.[planId]
  if(revision!==(prior?.receipts.length??0)||prior&&prior.rounds!==rounds)
    throw Error('此计划已在其他窗口入队，请重新载入系列卡。')
  const already=takenRounds(prior)
  const selected:number[]=[]
  if(batch.items.length%copies)throw Error('轮次的份数不完整。')
  for(const [i,item] of batch.items.entries()){
    const e=item.exposure
    if(!e||!Number.isInteger(e.round)||e.round<1||e.round>rounds||e.copy!==1+i%copies ||
       (i%copies ? e.round!==selected.at(-1) : already.has(e.round)))
      throw Error('该轮次已入队或份次有误，请在原批次处理。')
    if(e.copy===1){already.add(e.round);selected.push(e.round)}
  }
  const receipt={batchId:batch.id,rounds:selected,copies}
  return {...ledger,[planId]:{planId,rounds,signature,receipts:[...prior?.receipts??[],receipt]}}
}
