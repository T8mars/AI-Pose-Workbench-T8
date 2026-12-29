import type { GenerationHistoryItem } from '@/types/gallery'
import type { BatchItem, SeedanceBatch } from './seedanceBatch'
import type { ShootLedger } from './shootProgress'
import { historyImageType } from './historyMedia'
import { isMarked, jobIsPrivate, outputIsPrivate, type PrivacyMarks } from './manualPrivacy'
import { historyMediaStatus, recipeHasRestrictedReference } from './generationPrivacy'

type ShotLink={batch:SeedanceBatch; job:BatchItem; round:number; copy:number; copies:number}
export type ShotLinks=Map<string,ShotLink>

/** Joining separate batches requires a unique ledger, matching revision and
 * complete set of exposures for each resident batch. History order, titles,
 * filenames and completion time are deliberately irrelevant. */
export function shootLinks(planId:string|undefined, batches:readonly SeedanceBatch[],ledger?:ShootLedger):ShotLinks|undefined{
  if(!planId||typeof planId!=='string'||planId in Object.prototype||!ledger||!Object.hasOwn(ledger,planId))return
  const progress=ledger[planId]
  if(!progress||progress.planId!==planId||!Array.isArray(progress.receipts)||!progress.receipts.length||progress.receipts.length>100||!Number.isInteger(progress.rounds)||
     progress.rounds<1||progress.rounds>100)return
  const links:ShotLinks=new Map()
  const seenRounds=new Set<number>(),seenBatches=new Set<string>()
  for(const [revision,receipt] of progress.receipts.entries()){
    if(!receipt||typeof receipt.batchId!=='string'||!receipt.batchId||seenBatches.has(receipt.batchId)||![1,2,4,8].includes(receipt.copies)||
       !Array.isArray(receipt.rounds)||!receipt.rounds.length)return
    if(Object.values(ledger).some(other=>other!==progress&&Array.isArray(other?.receipts)&&other.receipts.some(r=>r?.batchId===receipt.batchId)))return
    seenBatches.add(receipt.batchId)
    for(const r of receipt.rounds){
      if(!Number.isInteger(r)||r<1||r>progress.rounds||seenRounds.has(r))return
      seenRounds.add(r)
    }
    const found=batches.filter(b=>b.id===receipt.batchId)
    if(!found.length)continue // Occupied but archived, not an invitation to send again.
    if(found.length!==1)return
    const batch=found[0],request=batch.director?.shoot
    if(request?.planId!==planId||request.rounds!==progress.rounds||request.revision!==revision||
       request.copies!==receipt.copies||request.signature?.copies!==receipt.copies||
       request.signature?.rows?.length!==progress.rounds||!Array.isArray(batch.items)||batch.items.length!==receipt.copies*receipt.rounds.length)return
    const addresses=new Set<number>()
    for(const [index,job] of batch.items.entries()){
      const point=job?.exposure
      if(!job?.id||links.has(job.id)||!point||point.round!==receipt.rounds[Math.floor(index/receipt.copies)]||
         point.copy!==1+index%receipt.copies||
        point.copy<1||point.copy>receipt.copies||addresses.has(point.round*10+point.copy))return
      addresses.add(point.round*10+point.copy)
      links.set(job.id,{job,batch,round:point.round,copy:point.copy,copies:receipt.copies})
    }
  }
  for(const batch of batches)if(!seenBatches.has(batch.id)&&
      (batch.director?.shoot?.planId===planId||batch.items.some(item=>links.has(item.id))))return
  return links
}

export function belongsToShot(item:GenerationHistoryItem,link?:ShotLink){
  return !!link&&item.id===link.job.id&&item.batchId===link.batch.id&&link.job.status==='done'&&
    link.job.resultId===item.id&&!link.job.abandoned&&!link.job.skipped
}

export function joinedHistory(items:readonly GenerationHistoryItem[],batches:readonly SeedanceBatch[],ledger?:ShootLedger){
  if(!items.length||!items[0].batchId||new Set(items.map(i=>i.id)).size!==items.length)return
  const first=batches.find(b=>b.id===items[0].batchId)
  const links=shootLinks(first?.director?.shoot?.planId,batches,ledger)
  return links&&items.every(i=>belongsToShot(i,links.get(i.id)))?links:undefined
}

// Do not fall back to single-batch numbering if a ledger exists but contradicts
// the selected items. Older batches without a ledger keep their legacy handling.
export function receiptExpected(batch:SeedanceBatch|undefined,ledger?:ShootLedger){
  const plan=batch?.director?.shoot?.planId
  return !!batch&&!!ledger&&(!!plan&&Object.hasOwn(ledger,plan)||
    Object.values(ledger).some(s=>Array.isArray(s?.receipts)&&s.receipts.some(r=>r?.batchId===batch.id)))
}

export function shareableLink(link:ShotLink,marks:PrivacyMarks){
  const recipe=(link.job.variant?.snapshot??link.batch.snapshot)?.recipe
  return !!recipe&&!recipeHasRestrictedReference(recipe)&&!jobIsPrivate(link.job.id,recipe,marks)&&!isMarked(marks,'result',link.job.id)
}

export function trialResults(links:ShotLinks|undefined,history:GenerationHistoryItem[],marks:PrivacyMarks,safe:boolean,count=4){
  const cells=Array.from({length:count},()=>[] as {copy:number;label:string;url?:string}[])
  if(!links)return cells
  for(const link of links.values()){
    const {job,batch,round,copy}=link
    if(round>count||batch.director?.shoot?.rounds!==count)continue
    const entries=history.filter(i=>i.id===job.id)
    const entry=entries.length===1?entries[0]:undefined
    const recipe=(job.variant?.snapshot??batch.snapshot)?.recipe
    const hidden=!recipe||jobIsPrivate(job.id,recipe,marks)||isMarked(marks,'result',job.id)||entry&&outputIsPrivate(entry,marks)||
      safe&&(recipeHasRestrictedReference(recipe)||entry&&historyMediaStatus(entry)==='restricted')
    const local=entry&&belongsToShot(entry,link)&&/^image\/(png|jpe?g|webp|avif|gif)$/.test(historyImageType(entry.imageUrl)??'')
    const label=hidden?'已隐藏':job.skipped||job.abandoned?'已跳过':job.status==='done'?local?'已出图':'本机无可用原图':
      job.status==='failed'?'生成失败':job.status==='unknown'||job.status==='attention'?'待核对':job.status==='queued'?'已入队':'生成中'
    cells[round-1].push({copy,label,url:!hidden&&local?entry.imageUrl:undefined})
  }
  return cells.map(group=>group.sort((a,b)=>a.copy-b.copy))
}
