import {historyMediaStatus} from './generationPrivacy'
import {historyImageHandle} from './historyMedia'
import {outputIsPrivate, type PrivacyMarks} from './manualPrivacy'
import {reviewKey,type Reviews} from './photoSurvey'
import type {GenerationHistoryItem as Photo} from '@/types/gallery'
import type {PassedFile} from './passedPhotos'

export type Family={root:string;members:Photo[];signature:string}
export type VersionChoices=ReadonlyMap<string,{key:string;signature:string}>

// The edit edge is the *only* source of family membership. A matching
// filename, prompt, batch, round or timestamp does not make two photos edits.
// Traverse through a filtered-out parent only for validation; never add it to
// the displayed selection, mark it as passed or substitute it for a missing child.
export function versionScope(items:readonly Photo[],history:readonly Photo[],marks:PrivacyMarks){
  const byId=new Map<string,Photo>()
  const duplicates=new Set<string>()
  const keys=new Set<string>()
  for(const photo of history){
    const key=reviewKey(photo)
    if(byId.has(photo.id)||keys.has(key))duplicates.add(key)
    byId.set(photo.id,photo)
    keys.add(key)
  }
  const paths=new Map<string,Photo[]>()
  const groups=new Map<string,Family>()
  const byKey=new Map<string,Family>()
  function trace(photo:Photo){
    const path:Photo[]=[]
    const seen=new Set<string>()
    let child:Photo|undefined=photo
    while(child){
      const id=child.id,key=reviewKey(child)
      const row=byId.get(id)
      if(!id || !row || !Number.isFinite(row.createdAt) || row.createdAt!==child.createdAt ||
         seen.has(id)||duplicates.has(reviewKey(row))||duplicates.has(key)||
         !row.imageUrl || outputIsPrivate(row,marks)||historyMediaStatus(row)==='restricted')return
      path.push(row)
      seen.add(id)
      const edge=row.snapshot?.recipe?.editBranch
      if(edge===undefined)return path.reverse()
      if(!edge?.parentId || typeof edge.parentId!=='string')return
      child=byId.get(edge.parentId)
      // A later re-import cannot be the parent that created this edit.
      if(!child || child.createdAt>row.createdAt)return
    }
  }
  for(const item of items){
    const path=trace(item)
    if(!path)continue
    const key=reviewKey(item),root=reviewKey(path[0])
    const group=groups.get(root)??{root,members:[] as Photo[],signature:''}
    paths.set(key,path);group.members.push(item)
    groups.set(root,group);byKey.set(key,group)
  }
  for(const group of groups.values()){
    group.members.sort((a,b)=>paths.get(reviewKey(a))!.length-paths.get(reviewKey(b))!.length||a.createdAt-b.createdAt)
    group.signature=JSON.stringify(group.members.map(m=>paths.get(reviewKey(m))!.map(reviewKey)))
  }
  return {byKey,groups,paths}
}
export type VersionScope=ReturnType<typeof versionScope>

export function deliveryVersions(files:readonly PassedFile[],scope:VersionScope,choices:VersionChoices){
  const missing=files.some(f=>!scope.byKey.has(f.key))
  const available=new Set(files.map(f=>f.key))
  const pending:Family[]=[]
  let stale=false
  for(const [root,pick] of choices){
    const family=scope.groups.get(root)
    if(!family||family.signature!==pick.signature||!available.has(pick.key))stale=true
  }
  for(const group of scope.groups.values()){
    const choicesInGroup=group.members.filter(m=>available.has(reviewKey(m)))
    if(choicesInGroup.length>1&&!choices.has(group.root))pending.push(group)
  }
  const selected=files.filter(f=>{
    const group=scope.byKey.get(f.key)
    if(!group)return false
    const pick=choices.get(group.root)
    return !pick||(!stale&&pick.key===f.key)
  })
  return {files:selected,missing,stale,pending,blocked:missing||stale||pending.length>0}
}

// Re-read the lineage and permission of every relevant ancestor or sibling
// from the same transaction as the actual image/approval check. Fail closed
// if a choice no longer means what the reviewer saw.
export function assertVersionScope(previous:VersionScope,part:readonly PassedFile[],selected:readonly Photo[],
  saved:Photo[],marks:PrivacyMarks,before:Reviews,after:Reviews,checked:boolean){
  const current=versionScope(selected,saved,marks)
  for(const file of part){
    const family=previous.byKey.get(file.key)
    if(!family||family.signature!==current.byKey.get(file.key)?.signature)throw Error('Edits changed')
    for(const version of family.members){
      const k=reviewKey(version)
      if(!checked&&!!before[k]?.pass!==!!after[k]?.pass)throw Error('Approval changed')
      const now=current.paths.get(k)
      if(!now||previous.paths.get(k)?.some((item,i)=>historyImageHandle(item.imageUrl)!==now[i]?.imageUrl||
          item.snapshot?.recipe?.editBranch?.referenceId!==now[i]?.snapshot?.recipe?.editBranch?.referenceId))
        throw Error('Edit source changed')
    }
  }
}
