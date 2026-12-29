import { ART_FIELDS,resolveChoices } from './photoArt'
import type { PhotoRow } from './photoPlan'
import type { PhotoSettings } from './photoSeries'
import { editShot } from './photoShots'

// Range numbers are displayed round numbers, not positions within the visible tab.
export function roundNumbers(value:string,total:number){
  const parts=value.normalize('NFKC').trim().replace(/\s*[-–—~至到]\s*/g,'-').split(/[,、;\s]+/)
  if(value.length>512||!Number.isInteger(total)||total<1||total>100)return
  const result=new Set<number>()
  for(const token of parts){
    if(!/^\d{1,3}(-\d{1,3})?$/.test(token))return
    const [a,b=a]=token.split('-').map(Number)
    if(a<1||a>b||b>total)return
    for(let n=a;n<=b;n++)result.add(n)
  }
  return [...result].sort((a,b)=>a-b)
}
export function compactRounds(nums:number[]){
  const parts:string[]=[]
  for(let i=0;i<nums.length;i++){
    const a=nums[i]
    while(nums[i+1]===nums[i]+1)i++
    parts.push(a===nums[i]?String(a):a+'-'+nums[i])
  }
  return parts.join('、')
}
export function batchLight(rows:PhotoRow[],opts:PhotoSettings,value:string,light:string){
  if(opts.art.grid||opts.mode==='ordered'||!Object.hasOwn(ART_FIELDS.light.options,light))return
  const numbers=roundNumbers(value,rows.length)
  if(!numbers)return
  const changed:number[]=[],protectedRows:number[]=[],same:number[]=[]
  let next=rows
  for(const n of numbers){
    const i=n-1,row=rows[i]
    if(row.queued||row.pinned||row.missing?.length){ protectedRows.push(n);continue }
    const current=row.shot?.light??(opts.art.choices.light.mode!=='custom'
      ? resolveChoices(opts.art,row.seed??opts.seed,opts.groupSeed??opts.seed,row.shot?.take??i,[]).labels.light:undefined)
    if(current===light){same.push(n);continue}
    next=editShot(next,i,{...row.shot,light})
    changed.push(n)
  }
  return {rows:next,changed,protectedRows,same}
}
