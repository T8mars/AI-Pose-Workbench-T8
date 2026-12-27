import type { ApiConfig, RecipeState } from '@/types/gallery'
import { recipeHasRestrictedReference } from './generationPrivacy'
import { idbReadMany } from './idbStorage'
import { isMarked, PRIVACY_MARKS_KEY, recipeIsPrivate, type PrivacyMarks } from './manualPrivacy'
import { NAMED_DRAFTS_KEY, type NamedDraft } from './namedDrafts'
import { baseKey, validLink, type DraftLink } from './photoSeries'

export type DraftOption={link:DraftLink; name:string; changes:string[]; sameBase:boolean}
export function matchesLink(a:DraftLink,b?:DraftLink){
  return a.id===b?.id&&a.updatedAt===b.updatedAt&&a.revision===b.revision&&a.digest===b.digest
}
async function pointer(row:NamedDraft):Promise<DraftLink>{
  const bytes=new TextEncoder().encode(JSON.stringify([row.name,row.bytes,row.draft]))
  const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))
  return {id:row.id,revision:row.revision,updatedAt:row.updatedAt,digest:Array.from(hash,b=>b.toString(16).padStart(2,'0')).join('')}
}
async function accessibleDrafts(safe:boolean){
  const [raw,flags]=await idbReadMany([NAMED_DRAFTS_KEY,PRIVACY_MARKS_KEY])
  if(!Array.isArray(raw)||flags!==undefined&&(!flags||typeof flags!=='object'||Array.isArray(flags)))return []
  const marks=(flags??{}) as PrivacyMarks
  return (raw as NamedDraft[]).filter(row=>row?.draft?.recipe&&row.draft.options&&typeof row.name==='string'&&
    raw.filter(r=>r?.id===row.id).length===1&&!isMarked(marks,'draft',row.id)&&!recipeIsPrivate(row.draft.recipe,marks)&&
    (!safe||!recipeHasRestrictedReference(row.draft.recipe)))
}
export async function resolveLink(link:DraftLink,safe:boolean,base:string){
  const row=(await accessibleDrafts(safe)).find(row=>row.id===link.id)
  if(!validLink(link)||!row||!matchesLink(link,await pointer(row))||baseKey(row.draft.recipe)!==base)
    throw Error('关联草稿已更改、移除或受限。原系列卡仍可查看。')
  return row
}
export function compareDraft(row:NamedDraft,recipe:RecipeState,prompt:string|null,config:ApiConfig){
  const options=row.draft.options
  const provider=options.activeProvider
  const sameBase=baseKey(recipe)===baseKey(row.draft.recipe)
  const selected=config.providers[provider]
  return {sameBase,changes:[
    !sameBase&&'参考图或用途',
    row.draft.prompt!==prompt&&'提示词',
    (provider!==config.activeProvider||!selected||options.models?.[provider]?.model!==selected.model||
      options.models?.[provider]?.customModel!==selected.customModel)&&'渠道或模型',
    (options.stylePreset!==config.stylePreset||options.styleCardNote!==config.styleCardNote||
       JSON.stringify(options.hair)!==JSON.stringify(config.hair))&&'画风或发型',
    !!options.sendStitchedSheet!==!!config.sendStitchedSheet&&'拼图',
  ].filter((v):v is string=>!!v)}
}
export async function draftOptions(safe:boolean,recipe:RecipeState,prompt:string|null,config:ApiConfig){
  const list:DraftOption[]=[]
  for(const row of await accessibleDrafts(safe)){
    const link=await pointer(row)
    if(validLink(link))list.push({link,name:row.name,...compareDraft(row,recipe,prompt,config)})
  }
  return list
}
