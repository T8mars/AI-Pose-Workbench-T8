import { graphContainsCredentials } from './comfyWorkflowProfiles'
import { recipeHasRestrictedReference } from './generationPrivacy'
import { assetIsPrivate, isMarked, recipeIsPrivate, type PrivacyMarks } from './manualPrivacy'
import { referenceImageUrl } from './recipeImages'
import { portableWorkRaster } from './workPackRaster'
import { editableRasterHref } from './localInpaintBrowser'
import { blobToDataUrl } from './imageFiles'
import { editNamedDrafts, normalizeDraftName, reviewedDraft, sameDraftName, type NamedDraft } from './namedDrafts'
import { followPortrait, INITIAL_HAIR, normalizeHair } from './hairDesign'
import { STYLE_CARD_NOTE_LIMIT, STYLE_PRESETS } from './stylePresets'
import type { StudioDraft } from './studioDraft'
import type { ApiConfig, CharacterAngleView, CostumeItem, PortraitItem, RecipeState } from '@/types/gallery'
import { activeCharacterViews, validCharacterViews } from './characterAngles'

export const CREATIVE_CARDS_KEY='t8_creative_cards_v1'
export const CREATIVE_CARDS_LIMIT=24
export const CREATIVE_CARD_NAME_LIMIT=40
const bytesLimit=50*1024*1024
const oneCardLimit=12*1024*1024

export type CreativeCardKind='portrait'|'costume'|'style'
export const CREATIVE_CARD_LABELS={portrait:'角色卡',costume:'穿搭卡',style:'风格卡'} as const
type CardBase={id:string; revision:number; name:string; createdAt:number; bytes:number; privateLocal?:true}
export type CreativeCard=CardBase & (
  | {kind:'portrait'; ref:PortraitItem; views?:CharacterAngleView[]; hair?:ApiConfig['hair']}
  | {kind:'costume'; ref:CostumeItem; viewLabel?:string}
  | {kind:'style'; style:{preset:string;note:string}}
)
export type CaptureCreativeCard={kind:CreativeCardKind;name:string;note:string;privateLocal:boolean;views?:CharacterAngleView[]; portraitId?:string}

function normalizeLabel(s:string,max:number) {
  return Array.from(creativeCardName(s)).slice(0,max).join('')
}
export function creativeCardName(value:string) {
  return normalizeDraftName(value.replace(/\p{Cc}/gu,' '))
}
function hasAccessDetail(value:string, config:ApiConfig) {
  return graphContainsCredentials(value) || /(?:https?:\/\/|\b(?:authorization|api[_ -]?key|token|password|secret)\s*[:=])/i.test(value)
    || Object.values(config.providers).some(endpoint=>[endpoint.apiKey,endpoint.baseUrl].some(secret=>typeof secret==='string' && secret.trim().length>=6 && value.includes(secret.trim())))
}
const cardCostumeSource=new Set(['charadb','gia-anime','shisei','system'])

function catalogAsset(src:string,kind:'portrait'|'costume') {
  const uri=referenceImageUrl(src)
  const scope=kind==='portrait'?'(?:assets/system-portraits/(?:img|thumbs)/|(?:img|thumbs)/portrait/)':'(?:assets/system-costumes/(?:img|thumbs)/|(?:img|thumbs)/costume/)'
  return new RegExp('^/'+scope+'[\\p{L}\\p{M}0-9_/ .%~()-]+\\.(?:png|jpe?g|webp)$','iu').test(uri) &&
    !uri.includes('%') && !uri.split('/').some(part=>part==='..'||part==='.') ? uri : undefined
}
function preparedId(value:string) {
  if (!/^[a-z\d_.:@-]{1,240}$/i.test(value)) throw new Error('此素材编号无法安全保存为创作卡。')
  return value
}

async function freezeCreativeImage(src:string, thumb:string, kind:'portrait'|'costume', browseOnly:boolean,
 encode: (source:string)=>Promise<{url:string;width:number;height:number;bytes:number}>) {
  const catalog=browseOnly?catalogAsset(src,kind):undefined
  if (catalog) return { original:catalog, thumbnail:catalogAsset(thumb,kind) || catalog }
  const local=referenceImageUrl(src)
  if (!editableRasterHref(local)) throw new Error('创作卡只保存内置或本机图片，请先上传本地文件。')
  const {url,width,height,bytes}=await encode(local)
  if (!/^data:image\/png;base64,[a-z0-9+/]+=*$/i.test(url)) throw new Error('创作卡图片编码失败。')
  return {original:url,thumbnail:url, width,height,bytes}
}

async function localCreativeRaster(source:string) {
  const response=await fetch(source,{credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(10_000)})
  if (!response.ok || !response.headers.get('content-type')?.startsWith('image/')) throw new Error('无法读取创作卡的本地图片。')
  const encoded=await portableWorkRaster(await response.blob())
  return { url:await blobToDataUrl(encoded.blob),width:encoded.width,height:encoded.height,bytes:encoded.blob.size }
}

export async function captureCreativeCard(input:CaptureCreativeCard,recipe:RecipeState,config:ApiConfig,marks:PrivacyMarks,
 {id,at,encode=localCreativeRaster}:{id:string;at:number;encode?:typeof localCreativeRaster}):Promise<CreativeCard> {
  const name=creativeCardName(input.name)
  if (!name || Array.from(name).length>CREATIVE_CARD_NAME_LIMIT || hasAccessDetail(name,config)) throw new Error('请输入不包含连接信息的创作卡名称。')
  const privateLocal=input.privateLocal || recipeIsPrivate(recipe,marks) || input.kind==='costume' && recipe.costume?.source==='fan'
  const base={id,createdAt:at,name,revision:1,bytes:0,...(privateLocal?{privateLocal:true as const}:{})}
  if (input.kind==='style') {
    const source=input.note.trim()
    if (source.length>STYLE_CARD_NOTE_LIMIT || hasAccessDetail(source,config) || /\p{Cc}/u.test(source.replace(/[\t\n\r]/g,''))) {
      throw new Error('风格补充过长，或包含连接信息。请只填写画面要求。')
    }
    const preset=Object.hasOwn(STYLE_PRESETS,config.stylePreset)?config.stylePreset:'realistic'
    return {...base,kind:'style',style:{preset,note:source}}
  }
  const entry=recipe[input.kind]
  if (!entry) throw new Error(input.kind==='portrait'?'请先选好人像再保存角色卡。':'请先选好服装再保存穿搭卡。')
  const selected=input.kind==='costume'?recipe.costume!:null
  const source=selected ? selected.预览图 || selected.原图 : entry.原图
  if (!source) throw new Error('选中的素材缺少原图。')
  const embedded=await freezeCreativeImage(source,entry.缩略图,input.kind,entry.source!=='upload' && entry.source!=='fan',encode)
  const sameCatalog=!embedded.original.startsWith('data:')
  const label=(value:string|undefined,max=76)=>typeof value==='string' && !hasAccessDetail(value,config)?normalizeLabel(value,max):''
  const itemBase={id:preparedId(entry.id),缩略图:embedded.thumbnail,原图:embedded.original,检索:name}
  if (input.kind==='portrait') {
    const face=recipe.portrait!
    if (input.portraitId!==undefined && face.id!==input.portraitId) throw new Error('当前人像已更换；未保存辅助角。')
    const views=input.views ?? activeCharacterViews(recipe)
    if (views.length && !validCharacterViews(views)) throw new Error('辅助角图片无法读取。')
    const hair=normalizeHair(config.hair)
    if(hair && hasAccessDetail(hair.style,config))throw new Error('发型名称包含连接信息。')
    // An explicitly captured "follow portrait" is different from a legacy
    // card that predates hair settings and should replace only the face.
    return {...base,kind:'portrait',hair:hair??{...INITIAL_HAIR},...(views.length?{views:structuredClone(views)}:{}),ref:{...itemBase,
      ...(sameCatalog ? (face.source==='local'?{source:'local' as const}:{}) : {source:'upload' as const}),
      标题:label(face.标题) || name,发型名称:label(face.发型名称) || name,发长:label(face.发长,20),分区:label(face.分区,24),
      宽:embedded.width ?? (Number.isSafeInteger(face.宽)?face.宽:0),高:embedded.height ?? (Number.isSafeInteger(face.高)?face.高:0),
      字节数:embedded.bytes ?? (Number.isSafeInteger(face.字节数)?face.字节数:0),精选:false,热门:false}}
  }
  const outfit=recipe.costume!
  const type=sameCatalog && outfit.source && cardCostumeSource.has(outfit.source) ? outfit.source
    : sameCatalog ? undefined : outfit.source==='fan'?'fan':'upload'
  const viewLabel=label(outfit.views?.find(view=>view.id===outfit.selectedView)?.label || outfit.selectedView,40)
  return {...base,kind:'costume',ref:{...itemBase,...(type?{source:type}:{}),服装名称:label(outfit.服装名称)||name,
    分类:label(outfit.分类,40),关键词:'',标签:[],预览图:embedded.original,敏感:recipeHasRestrictedReference({portrait:null,costume:outfit,pose:null})},
    ...(viewLabel?{viewLabel}:{})}
}

function validCardImage(source:unknown,kind:'portrait'|'costume') {
  return typeof source==='string' && source.length<oneCardLimit && (
    /^data:image\/png;base64,[a-z0-9+/]+=*$/i.test(source) || Boolean(catalogAsset(source,kind)))
}
export function readableCreativeCards(value:unknown):CreativeCard[] {
  if (value===undefined) return []
  if (!Array.isArray(value) || value.some(card=>!card || typeof card.id!=='string' || typeof card.name!=='string' ||
    !Object.hasOwn(CREATIVE_CARD_LABELS,card.kind) || !Number.isSafeInteger(card.revision) || !Number.isSafeInteger(card.bytes) ||
    (card.kind==='style'?!card.style || typeof card.style.note!=='string' || card.style.note.length>STYLE_CARD_NOTE_LIMIT || graphContainsCredentials(card.style.note) || !Object.hasOwn(STYLE_PRESETS,card.style.preset)
      :!card.ref?.id || !validCardImage(card.ref.原图,card.kind) || !validCardImage(card.ref.缩略图,card.kind) ||
        (card.kind==='portrait' && card.views!==undefined && !validCharacterViews(card.views)) ||
        (card.kind==='costume' && !validCardImage(card.ref.预览图,card.kind))))) {
    throw new Error('无法读取本机创作卡。')
  }
  return value as CreativeCard[]
}

export function appendCreativeCard(previous:unknown,card:CreativeCard) {
  const before=readableCreativeCards(previous)
  if (before.length>=CREATIVE_CARDS_LIMIT) throw new Error('创作卡架已满，请先删除不再使用的卡。')
  if (before.some(row=>row.id===card.id || row.kind===card.kind && sameDraftName(row.name,card.name))) throw new Error('已有同类同名创作卡。')
  const bytes=new TextEncoder().encode(JSON.stringify(card)).byteLength
  if (bytes>oneCardLimit || bytes+before.reduce((sum,row)=>sum+row.bytes,0)>bytesLimit) throw new Error('创作卡素材超过本机容量，请缩小图片或删除不用的卡。')
  return [{...card,bytes},...before]
}
export function currentCreativeCard(rows:unknown,identity:{id:string;revision:number}) {
  const found=readableCreativeCards(rows).find(row=>row.id===identity.id && row.revision===identity.revision)
  if (!found) throw new Error('此创作卡已被其他页面改动，请重新打开。')
  return found
}
export function creativeCardPrivate(card:CreativeCard,marks:PrivacyMarks) {
  return card.privateLocal===true || isMarked(marks,'draft',card.id) ||
    card.kind!=='style' && (card.ref.source==='fan' || assetIsPrivate(card.ref,marks))
}
export function creativeCardVisible(card:CreativeCard,marks:PrivacyMarks,safe:boolean) {
  return !safe || !creativeCardPrivate(card,marks) &&
    (card.kind!=='costume' || !recipeHasRestrictedReference({portrait:null,costume:card.ref,pose:null}))
}

export function projectCreativeCard(draft:StudioDraft,card:CreativeCard,marks:PrivacyMarks,safe:boolean):StudioDraft {
  if (!creativeCardVisible(card,marks,safe)) throw new Error('此创作卡需要解锁当前会话。')
  const result=card.kind==='style' ? {...draft,options:{...draft.options,stylePreset:card.style.preset,styleCardNote:card.style.note}}
    : {...draft,recipe:{...draft.recipe,[card.kind]:structuredClone(card.ref)}}
  if (card.kind==='portrait' && card.hair) {
    const hair=normalizeHair(card.hair)
    if (hair!==result.options.hair) result.options={...result.options,hair}
    if (!hair && result.prompt!==null) result.prompt=followPortrait(result.prompt)
  }
  if (card.kind==='portrait') result.recipe.characterAngles = card.views?.length ?
    {portraitId:card.ref.id,views:structuredClone(card.views)} : undefined
  if (creativeCardPrivate(card,marks)) result.recipe={...result.recipe,privateLocal:true}
  return result
}
// A portable draft can have the literal ID "current". Keep the editor option
// separate from stored IDs, and bind confirmation to what the user selected.
export function creativeDestination(row?:Pick<NamedDraft,'id'>) {
  return row ? 'draft:' + row.id : 'current'
}
export function applyCreativeToNamed(previous:NamedDraft[]|undefined,target:NamedDraft|Pick<NamedDraft,'id'|'revision'>,card:CreativeCard,marks:PrivacyMarks,safe:boolean,now:number) {
  // The shelf passes its reviewed row through the store into the write transaction.
  const found='draft' in target ? reviewedDraft(previous,target) :
    previous?.find(row=>row.id===target.id && row.revision===target.revision)
  if (!found) throw new Error('此草稿已在其他页面更改，请重新打开后再操作。')
  if (safe && (isMarked(marks,'draft',found.id) || recipeIsPrivate(found.draft.recipe,marks) || recipeHasRestrictedReference(found.draft.recipe))) {
    throw new Error('这份草稿含私密内容，请先解锁当前会话。')
  }
  const draft=projectCreativeCard(found.draft,card,marks,safe)
  return editNamedDrafts(previous,{action:'save',id:found.id,updatedAt:now,replaceRevision:found.revision,name:found.name,draft})
}
