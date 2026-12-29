import { version } from '../../package.json'
import type { PoseItem } from '@/types/gallery'
import { isT8Pose } from '@/api/gallery'
import { poseImagePath } from './recipeImages'
import { skippedPose } from './poseSkips'
import { rasterImageMime } from './imageFiles'

export const poseProblems=['手部','脚部','肢体数量','关节方向','深度异常','其他'] as const
type Issue=typeof poseProblems[number]
export function poseFormatLabel(item:PoseItem,depth:boolean){
  return depth?'深度图':isT8Pose(item)?'线稿':'白模'
}
export function poseReviewInfo(item:PoseItem,depth:boolean,issue:Issue){
  if(item.source==='upload'||!/^[\w.-]{1,128}$/.test(item.id)||!poseProblems.includes(issue))
    throw Error('只能复制内置姿势的问题编号。')
  const number=/^[A-Za-z0-9_-]{1,40}$/.test(item.姿势编号)?item.姿势编号:'-'
  const angle=['正面','斜侧','俯视','仰视','侧面'].includes(item.角度)?item.角度:'-'
  return ['T8 v'+version,number,item.id,angle,poseFormatLabel(item,depth),issue].join(' · ')
}

// Only the built-in bytes of the view the user chose to skip; never record
// filenames, pixels, URLs, or any relationship with uploaded material.
const storage='t8_pose_skip_digests_v1'
type Stamp={id:string;depth:boolean;hash:string}
function stamps():Stamp[]{
  try{
    const all=JSON.parse(localStorage.getItem(storage)||'[]')
    return Array.isArray(all)?all.slice(0,128).filter(x=>x&&typeof x.id==='string'&&typeof x.depth==='boolean'&&/^[0-9a-f]{64}$/.test(x.hash)):[]
  }catch{return []}
}
async function digest(item:PoseItem,depth:boolean){
  const path=poseImagePath(item,depth).replace(/^\//,'')
  if(item.source==='upload'||!/^((assets\/system-poses\/)?img)\/[\w./-]+\.(png|webp|jpe?g)$/i.test(path)||path.includes('..'))return
  const response=await fetch('/'+path,{redirect:'error',cache:'no-cache',credentials:'omit'})
  if(!response.ok||Number(response.headers.get('Content-Length'))>16*1024*1024)return
  const blob=await response.blob()
  if(!blob.size||blob.size>16*1024*1024||!await rasterImageMime(blob))return
  const hash=await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())
  return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('')
}
const writing=new Map<string,symbol>()
export async function recordSkipped(item:PoseItem,depth:boolean,skip:boolean){
  const seq=Symbol()
  writing.set(item.id,seq)
  try{
    const hash=skip?await digest(item,depth):undefined
    if(writing.get(item.id)!==seq)return
    const records=stamps().filter(x=>x.id!==item.id)
    if(hash&&skippedPose(item))records.unshift({id:item.id,depth,hash})
    if(records.length)localStorage.setItem(storage,JSON.stringify(records.slice(0,128)))
    else localStorage.removeItem(storage)
  }catch{/* A failed optional fingerprint must never undo the user's skip. */}
  finally{if(writing.get(item.id)===seq)writing.delete(item.id)}
}
export async function changedSkipped(item:PoseItem){
  const prior=stamps().find(x=>x.id===item.id)
  if(!prior||!skippedPose(item))return
  try{
    const hash=await digest(item,prior.depth)
    if(hash&&hash!==prior.hash&&skippedPose(item))return poseFormatLabel(item,prior.depth)
  }catch{/* No evidence of a change. */}
}
