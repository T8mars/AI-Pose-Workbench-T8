import type { GenerationHistoryItem as Photo, SurveyStamp } from '@/types/gallery'
import { historyMediaStatus } from './generationPrivacy'
import { HISTORY_KEY, historyImageHandle } from './historyMedia'
import { localImage } from './passedPhotos'
import { workImageSize } from './workPackRaster'
import { localIdentity } from './localIdentity'
import { idbReadMany, idbUpdateMany } from './idbStorage'
import { outputIsPrivate, PRIVACY_MARKS_KEY, type PrivacyMarks } from './manualPrivacy'
import { readReviews, repairList, reviewChange, reviewKey, SURVEY_KEY, type RepairPoint, type Review, type Reviews } from './photoSurvey'

const keys=[HISTORY_KEY,PRIVACY_MARKS_KEY,SURVEY_KEY]
function stale():never{throw Error('Unverified repair origin')}
const identity=(p:RepairPoint)=>localIdentity(JSON.stringify([p.kind,p.box.x,p.box.y,p.box.width,p.box.height]))
export function surveyStamp(item:Photo,review:Review):SurveyStamp|undefined {
  const {points,active}=repairList(review)
  if(!points[active]||points.length<2||!points.some((p,i)=>!p.done&&i!==active))return
  return {parent:reviewKey(item),index:active,point:identity(points[active])}
}
export function relayPoints(parent:Photo,review:Review|undefined,stamp:SurveyStamp){
  const {points}=repairList(review)
  const targeted=points[stamp.index]
  if(review?.pass||stamp.parent!==reviewKey(parent)||!Number.isInteger(stamp.index)||
    !targeted||identity(targeted)!==stamp.point||points.filter(p=>identity(p)===stamp.point).length!==1)stale()
  return points.filter((p,i)=>i!==stamp.index&&!p.done)
}
export function canRelay(item:Photo,marks:PrivacyMarks){
  return historyMediaStatus(item)!=='restricted'&&!outputIsPrivate(item,marks)&&
    (/^data:image\/(png|jpeg|webp);/i.test(item.imageUrl)||item.imageUrl.startsWith('blob:'))
}
function sourceRef(child:Photo){
  const recipe=child.snapshot?.recipe
  const branch=recipe?.editBranch
  return recipe?.extraImages?.find(item=>item.id===branch?.referenceId)?.url
}
function plan(parent:Photo,child:Photo,[raw,rawMarks,rawReviews]:readonly unknown[]){
  if(!Array.isArray(raw)||parent.id===child.id||child.createdAt<parent.createdAt||
    (rawMarks!==undefined&&(!rawMarks||Array.isArray(rawMarks)||typeof rawMarks!=='object')))stale()
  const marks=(rawMarks??{}) as PrivacyMarks
  for(const item of [parent,child]){
    const found=raw.filter(row=>row.id===item.id)
    const original=found[0] as Photo
    if(found.length!==1||original.createdAt!==item.createdAt||original.imageUrl!==historyImageHandle(item.imageUrl)||
       !canRelay(item,marks)||outputIsPrivate(original,marks)||historyMediaStatus(original)==='restricted')stale()
  }
  const saved=raw.find(row=>row.id===child.id) as Photo
  const branch=child.snapshot?.recipe.editBranch
  const src=sourceRef(child)
  if(branch?.target!=='mask'||!branch.surveyStamp||branch.parentId!==parent.id||!src||
    sourceRef(saved)!==historyImageHandle(src)||JSON.stringify(saved.snapshot?.recipe.editBranch)!==JSON.stringify(branch))stale()
  const reviews=readReviews(rawReviews as Reviews)
  const previous=reviews[reviewKey(parent)]
  const points=relayPoints(parent,previous,branch.surveyStamp)
  const existing=!!reviews[reviewKey(child)]
  return {points,existing,reviews,branch,src,history:raw,stamp:JSON.stringify([previous,existing])}
}

async function image(url:string){
  const file=localImage(url)
  if(!file||file.size>32*1024*1024)throw Error()
  return file.read()
}
async function digest(url:string){
  return new Uint8Array(await crypto.subtle.digest('SHA-256',await (await image(url)).arrayBuffer())).join('-')
}
export async function inspectRelay(parent:Photo,child:Photo){
  const {branch,src,stamp,points,existing}=plan(parent,child,await idbReadMany(keys))
  if(src!==parent.imageUrl&&await digest(src)!==await digest(parent.imageUrl))stale()
  let aligned=true
  for(const row of [parent,child]){
    const blob=await image(row.imageUrl)
    const header=await workImageSize(blob,false,32*1024*1024)
    const bitmap=await createImageBitmap(blob)
    try{
      if(header.width!==branch.width||header.height!==branch.height||
         bitmap.width!==branch.width||bitmap.height!==branch.height)aligned=false
    }finally{bitmap.close()}
  }
  return {stamp,points,existing,aligned}
}
export async function applyRelay(parent:Photo,child:Photo,stamp:string,confirmed:boolean){
  if(!confirmed)stale()
  const inspected=await inspectRelay(parent,child)
  if(!inspected.aligned||inspected.stamp!==stamp)stale()
  return idbUpdateMany(keys,values=>{
    const view=plan(parent,child,values)
    if(view.stamp!==stamp||view.existing||!view.points.length)stale()
    const next=reviewChange(view.reviews,child,{restore:{issues:[],points:view.points,active:0}},view.history)
    if(next[reviewKey(child)]?.points?.length!==view.points.length)stale()
    return {writes:[[SURVEY_KEY,next]],result:true}
  })
}
