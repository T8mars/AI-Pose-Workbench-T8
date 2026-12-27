import type { GenerationHistoryItem } from '@/types/gallery'
import type { SeedanceBatch } from './seedanceBatch'
import type { PrivacyMarks } from './manualPrivacy'
import type { ShootLedger } from './shootProgress'
import { joinedHistory, receiptExpected } from './shootLinks'
import { historyDelivery } from './passedPhotos'
import { readReviews, reviewChange, reviewKey, type Reviews } from './photoSurvey'

type Photo=GenerationHistoryItem
export type Round={round:number;slots:(Photo|undefined)[]}

// Only use real job receipts. Do not infer an identity from reverse history
// order, the displayed title, the filtered row number or older batch summaries.
export function historyRounds(items: readonly Photo[], batches:readonly SeedanceBatch[], marks: PrivacyMarks, ledger?: ShootLedger):Round[] {
  const linked=joinedHistory(items,batches,ledger)
  if(linked){
    const allowed=new Set(historyDelivery(items,marks,{},batches,true,ledger).files.map(f=>f.key))
    const groups=new Map<number,Round>()
    for(const item of items){
      if(!allowed.has(reviewKey(item)))continue
      const {round,copy,copies}=linked.get(item.id)!
      const group=groups.get(round)??{round,slots:Array(copies).fill(undefined)}
      group.slots[copy-1]=item
      groups.set(round,group)
    }
    return [...groups.values()].sort((a,b)=>a.round-b.round)
  }
  const id=items[0]?.batchId
  if(!id||items.some(item=>item.batchId!==id))return []
  const matches=batches.filter(b=>b.id===id)
  const batch=matches[0], shoot=batch?.director?.shoot
  if(receiptExpected(batch,ledger)||matches.length!==1 || !shoot?.planId || ![2,4,8].includes(shoot.copies) ||
      !Number.isInteger(shoot.rounds)||shoot.rounds<1||shoot.rounds>100)return []
  const ids=new Map(items.map(item=>[item.id,item]))
  if(ids.size!==items.length || new Set(batch.items.map(row=>row.id)).size!==batch.items.length)return []
  const allowed=new Set(historyDelivery(items,marks,{},[batch],true).files.map(f=>f.key))
  const groups=new Map<number,Round>()
  const used=new Set<number>()
  for(const job of batch.items){
    const item=ids.get(job.id)
    if(!item)continue
    if(!job.exposure || job.status!=='done'||job.resultId!==item.id)return []
    ids.delete(job.id)
    const {round,copy}=job.exposure
    if(!Number.isInteger(round)||!Number.isInteger(copy)||round<1||round>shoot.rounds||copy<1||copy>shoot.copies)return []
    const pair=round*10+copy
    if(used.has(pair))return []
    used.add(pair)
    if(!allowed.has(reviewKey(item)))continue
    const group=groups.get(round)??{round,slots:Array(shoot.copies).fill(undefined)}
    group.slots[copy-1]=item
    groups.set(round,group)
  }
  return ids.size?[]:[...groups.values()].sort((a,b)=>a.round-b.round)
}

export function roundIdentity(group:Round) {
  return JSON.stringify([group.round,group.slots.map(p=>p&&reviewKey(p))])
}

// Replace the visible passes for just this round in one IndexedDB update.
// Check all affected keys against the UI; a later edit in another window wins.
export function applyRoundChoice(raw: Reviews|undefined, seen: Reviews, group: Round, change: {id:string}|{restore:Reviews},
  history:readonly Photo[]) {
  let next=readReviews(raw)
  const photos=group.slots.filter((item):item is Photo=>!!item)
  if('id' in change && !photos.some(item=>item.id===change.id))throw Error('Unknown copy')
  for(const item of photos){
    const key=reviewKey(item)
    if(JSON.stringify(next[key])!==JSON.stringify(seen[key]))throw Error('Reviews changed')
    if('restore' in change)next=reviewChange(next,item,{restore:change.restore[key]},history)
    else if(!!next[key]?.pass!==(item.id===change.id))next=reviewChange(next,item,'pass',history)
  }
  return next
}
