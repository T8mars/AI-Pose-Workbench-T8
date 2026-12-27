import { isNsfwCostume, isNsfwPose } from '@/api/gallery'
import type { RecipeState, PortraitItem, CostumeItem, PoseItem } from '@/types/gallery'
import { getLang, type Lang } from '@/i18n'
import { galleryMatcher } from './gallerySearch'
import { photoSlots, actionKey, itemKey, pickPoses, type PhotoItem, type PhotoSlot, type PhotoPools, type Locks } from './photoPlan'
import { assetIsPrivate, type PrivacyMarks } from './manualPrivacy'
import { shortcutKey, type ReferenceShortcuts } from './referenceShortcuts'
import { selectCostumeView } from './costumeSources'

export type Scope='library'|'similar'|'starred'|'custom'|'chosen'
export interface Selection {
  scope:Scope
  categories:string[]
  keyword:string
  chosen:string[]
}
export type Filters=Record<PhotoSlot,Selection>
export type Catalog={portrait:PortraitItem[];costume:CostumeItem[];pose:PoseItem[]}
export const emptyFilter=():Selection=>({scope:'library',categories:[],keyword:'',chosen:[]})
export const defaultFilters=():Filters=>({portrait:emptyFilter(),costume:emptyFilter(),pose:emptyFilter()})
export const slotNames={portrait:'人像',costume:'服装',pose:'姿势'} as const
export function refId(x:PhotoItem){
  return shortcutKey({source:x.source==='upload'?'custom':x.source==='fan'?'fan':'builtin',id:x.id})
}
export function category(x:PhotoItem){
  return '标题' in x ? x.发长||x.分区 : '体系' in x ? x.体系+' / '+x.分类 : x.分类
}
export function accessible(x:PhotoItem,safe:boolean,marks:PrivacyMarks){
  if(assetIsPrivate(x,marks))return false
  return !safe || !('体系' in x ? isNsfwPose(x) : '服装名称' in x && (x.source==='fan'||isNsfwCostume(x)))
}
export interface Lens {
  angle:string; full:boolean; real:boolean;depth:boolean
}
export function available(catalog:Catalog,lens:Lens):Catalog{
  return {
    portrait:catalog.portrait,
    costume:catalog.costume.filter(x=>!lens.real || x.一级分类!=='二次元').map(x=>selectCostumeView(x)),
    pose:pickPoses(catalog.pose.filter(x=>!lens.full || x.体系==='全身单人・标准系'),lens.angle,lens.depth)
  }
}
function similar(x:PhotoItem,current:PhotoItem|null){
  if(!current || current.source==='upload'||x.source==='upload'||category(x)!==category(current))return false
  if('分区' in x && '分区' in current)return x.分区===current.分区
  if('服装名称' in x && '服装名称' in current)return x.source===current.source && x.一级分类===current.一级分类
  return true
}
/** Used by both the modal's uncommitted draft and the submitted plan. */
export function slotCandidates(list:PhotoItem[],base:PhotoItem|null,spec:Selection,stars:ReferenceShortcuts[PhotoSlot],lang:Lang=getLang()){
  if(spec.scope==='chosen'){
    const map=new Map(list.map(x=>[refId(x),x]))
    const selected=[...new Set(spec.chosen)]
    const choices=selected.map(k=>map.get(k)).filter((x):x is PhotoItem=>!!x)
    return {choices,missing:choices.length!==selected.length}
  }
  const seen=new Set<string>()
  const favorite=new Set(stars.starred.map(shortcutKey))
  const matches=galleryMatcher(spec.keyword,lang)
  const choices:PhotoItem[]=[]
  for(const x of list){
    if(spec.scope==='starred'?!favorite.has(refId(x)):spec.scope==='similar'?!similar(x,base):
      spec.scope==='custom'?x.source!=='upload':x.source==='upload'||x.source==='fan')continue
    if(spec.categories.length && !spec.categories.includes(category(x)))continue
    if(!matches(x))continue
    const id=refId(x)
    if(!seen.has(id)){seen.add(id);choices.push(x)}
  }
  return {choices,missing:false}
}
export function buildPools(base:RecipeState,filtered:Catalog,filters:Filters,locks:Locks,stars:ReferenceShortcuts,lang:Lang=getLang()){
  const output: PhotoPools={portrait:[],costume:[],pose:[]}
  const missing:PhotoSlot[]=[]
  for(const key of photoSlots){
    const slot:(PhotoItem|null)[]=output[key]
    if(locks[key]){slot.push(base[key]);continue}
    const candidates=slotCandidates(filtered[key],base[key],filters[key],stars[key],lang)
    if(candidates.missing)missing.push(key)
    for(const item of candidates.choices)slot.push(item)
  }
  return {pools:output,missing}
}

/** Build once per candidate change instead of scanning the entire gallery per row on every keystroke. */
export function indexPools(pools:PhotoPools){
  const index=new Map<PhotoSlot,Map<string,string>>()
  for(const k of photoSlots){
    const entries=new Map<string,string>()
    for(const x of pools[k])if(x)entries.set(itemKey(x),x.原图)
    index.set(k,entries)
  }
  return index
}
export function staleInput(row:RecipeState,base:RecipeState,locks:Locks,index:ReturnType<typeof indexPools>,allowFirst:boolean,missing?:PhotoSlot[]){
  return photoSlots.some(k=>{
    if(missing?.includes(k)&&!locks[k]&&!allowFirst)return false
    const entry=row[k]
    if(locks[k]||allowFirst)return itemKey(entry)!==itemKey(base[k])||entry?.原图!==base[k]?.原图
    const key=itemKey(entry), candidates=index.get(k)
    return !entry||!candidates?.has(key)||candidates.get(key)!==entry.原图
  })
}

/** A camera override does not extend the user's source, keyword, favourites
 * or picked list. It must still be a view of an eligible action. */
export function cameraOptions(catalog:Catalog,lens:Lens,pool:PhotoPools['pose'],base:PoseItem|null,
  filter:Selection,stars:ReferenceShortcuts['pose'],lang:Lang=getLang()){
  if(lens.angle==='*')return []
  const groups=new Set(pool.filter(p=>!!p).map(actionKey))
  const alternatives=pickPoses(catalog.pose.filter(p=>groups.has(actionKey(p))&&(!lens.full||p.体系==='全身单人・标准系')),'*',lens.depth)
  return slotCandidates(alternatives,base,filter,stars,lang).choices as PoseItem[]
}
