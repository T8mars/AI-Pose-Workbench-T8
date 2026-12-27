import type { PortraitItem, RecipeState } from '@/types/gallery'
import { blobToDataUrl, rasterImageMime } from './imageFiles'

// This is a separate optional catalog. Never move the pinned base gallery revision
// or turn a missing character pack into an application startup failure.
export const CHAR_REV = 'b32ad4dbb17cedd50ff4735730bc8f076552dbda'
export const CHAR_HOME = 'https://github.com/anhao/ai-pose-gallery-zh/tree/' + CHAR_REV
export const CHAR_ROOT = 'https://raw.githubusercontent.com/anhao/ai-pose-gallery-zh/' + CHAR_REV + '/'
export const CHAR_INDEX = 'data/character-zh.json'
const INDEX_DIGEST = 'ffc2bad3f64313fca3f3fe61a63ad2ec3720b0f2d760f36e4929a9063e68e3a6'
const CACHE = 't8-characters-' + CHAR_REV
export const MIX_STASH = 't8_before_setting_card_v1'
export interface CharacterRow {
  id: string; 姓名: string; 标题: string; 分类: string; 画风: string; 发型: string; 年龄: string
  标签: string[]; 色卡: string[]; 穿搭摘要: string; 检索: string; 缩略图: string; 原图: string; 字节数: number
  宽: number; 高: number
}

export async function verifyCharacterIndex(bytes: ArrayBuffer): Promise<CharacterRow[]> {
  if (bytes.byteLength !== 992746) throw new Error('角色清单版本不匹配。')
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)), b=>b.toString(16).padStart(2,'0')).join('')
  if (hash !== INDEX_DIGEST) throw new Error('角色清单校验失败。')
  const rows:CharacterRow[] = JSON.parse(new TextDecoder().decode(bytes))
  if (!Array.isArray(rows) || rows.length !== 1000 || rows.some((r,i) =>
    r.id !== 'char_' + String(i+1).padStart(3,'0') || r.原图 !== 'img/character/'+r.id+'.webp' ||
    r.缩略图 !== 'thumbs/character/'+r.id+'.webp' || r.宽 !== 1536 || r.高 !== 1024)) throw new Error('角色清单不完整。')
  return rows
}

// The original list has no per-row safety field. Use conservative category
// and metadata restrictions in addition to the local user's privacy marks.
export function restrictedCharacter(r:CharacterRow) {
  return !/^\d+$/.test(r.年龄) || Number(r.年龄) < 18 ||
    /纯欲|泳装|性感|内衣|吊袜|低胸|情趣|透视|比基尼|胸衣|深V|裸露|露胸|蕾丝袜|束胸|吊带袜|乳胶|网袜/i.test([r.分类,r.标题,r.穿搭摘要,...r.标签].join(' '))
}
export function settingId(r: CharacterRow) { return 'setting_' + r.id }
export function settingIssue(recipe: RecipeState, provider: string, stitch = false) {
  if (!recipe.portrait?.settingCard) return
  if (!['runninghub-cn','runninghub-global','seedance'].includes(provider)) return '角色设定请使用 RunningHub 国内、海外或真真 AI 图生图。'
  if (!recipe.portrait.原图) return '请重新选择一张角色设定卡。'
  if (!recipe.pose || !(recipe.pose.原图 || recipe.pose.缩略图)) return '请为角色设定卡选择一个姿势。'
  if (recipe.costume || recipe.extraImages?.length || recipe.editBranch || recipe.characterAngles ||
      Object.keys(recipe.workflowImages ?? {}).length || stitch) return '角色设定仅发送图 1 设定卡和图 2 姿势。请移除额外参考或关闭拼图。'
}
export function settingRecipe(card: PortraitItem, previous: RecipeState): RecipeState {
  if (!card.settingCard || !card.原图) throw new Error('请重新选择一张角色设定卡。')
  return { portrait: card, costume: null, pose: previous.pose, extraImages: [],
    ...(previous.privateLocal ? {privateLocal:true} : {}) }
}
export function settingPrompt(recipe: RecipeState, style: string) {
  return ['只生成一张单人、完整场景的成片。',
    '图1是同一角色的多视图设定卡。沿用同一个人的五官、发型、体型、整套服饰、鞋袜、配件和配色，不照搬卡片版式。',
    recipe.pose ? '图2只提供动作和镜头角度，不采用其人物外貌、材质或服装。保持自然的四肢与手指。' : '',
    style, '不要分屏、多视图、拼贴、重复人物、服装拆解、色卡、文字、标志或水印。'].filter(Boolean).join('\n')
}

async function cache() {
  try { return await caches.open(CACHE) } catch { return undefined }
}
export async function clearSettingCache() { await caches.delete(CACHE) }

// Inspect only the current revision's cache. Never fetch originals for a badge,
// or count a thumbnail or a failed download as a usable full-size reference.
export async function cachedSettingIds(rows: readonly CharacterRow[], signal: AbortSignal) {
  const ready = new Set<string>()
  const storage = await cache()
  if (!storage) return ready
  const known = new Set((await storage.keys()).map(request => request.url))
  for (const row of rows) {
    signal.throwIfAborted()
    if (!known.has(CHAR_ROOT + row.原图)) continue
    if (await settingImage(row,false,false,signal)) ready.add(row.id)
  }
  return ready
}
// At most four requests across both library entry points. A full preview
// should not wait for every remaining thumbnail on a slow connection.
const waiting: Array<() => void> = []
let active = 0
async function reserve(signal: AbortSignal, priority: boolean) {
  signal.throwIfAborted()
  if (active < 4) { active++; return }
  await new Promise<void>((resolve, reject) => {
    function start() { signal.removeEventListener('abort', cancel); resolve() }
    function cancel() {
      const index = waiting.indexOf(start)
      if (index !== -1) waiting.splice(index, 1)
      reject(signal.reason)
    }
    if (priority) waiting.unshift(start)
    else waiting.push(start)
    signal.addEventListener('abort', cancel, { once: true })
  })
}

async function download(path: string, signal: AbortSignal, limit: number, fresh=false) {
  await reserve(signal, !path.startsWith('thumbs/'))
  try {
    const timeout = AbortSignal.any([signal, AbortSignal.timeout(25000)])
    const read = (bypass = fresh) => fetch(CHAR_ROOT + path, {
      cache: bypass ? 'no-store' : 'default',
      credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal: timeout,
    })
    timeout.throwIfAborted()
    let result = await read()
    // One retry for a temporary gateway failure of this static GET only.
    // Never retry rate limits, credentials, uploads or generation requests.
    if ([502, 503, 504].includes(result.status)) {
      await result.body?.cancel()
      await new Promise(resolve => setTimeout(resolve, 400))
      timeout.throwIfAborted()
      result = await read(true)
    }
    if (!result.ok || !result.body || Number(result.headers.get('content-length')) > limit) {
      await result.body?.cancel()
      throw new Error('未能读取上游文件，请重试。')
    }
    const reader = result.body.getReader()
    const chunks: BlobPart[] = []
    let size = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > limit) {
        await reader.cancel()
        throw new Error('上游文件过大。')
      }
      chunks.push(value)
    }
    return new Blob(chunks)
  } finally {
    const next = waiting.shift()
    if (next) next()
    else active--
  }
}
export async function loadSettingIndex(online:boolean,signal:AbortSignal) {
  const storage=await cache()
  const data = online ? await download(CHAR_INDEX,signal,992746) : await (await storage?.match(CHAR_ROOT+CHAR_INDEX))?.blob()
  if (!data) return
  const rows=await verifyCharacterIndex(await data.arrayBuffer())
  signal.throwIfAborted()
  if (online) await storage?.put(CHAR_ROOT+CHAR_INDEX,new Response(data)).catch(()=>{})
  return rows
}
export async function settingImage(row:CharacterRow,thumb:boolean,online:boolean,signal:AbortSignal,fresh=false) {
  const key=thumb?row.缩略图:row.原图
  if (!/^char_\d{3,4}$/.test(row.id) || key!==(thumb?'thumbs':'img')+'/character/'+row.id+'.webp') throw new Error('图片路径无效。')
  const storage=await cache()
  const stored = fresh && online ? undefined : await storage?.match(CHAR_ROOT + key).catch(() => undefined)
  const limit = thumb ? 250000 : row.字节数
  const valid = async (image: Blob) => image.size <= limit && (thumb || image.size === limit) &&
    await rasterImageMime(image) === 'image/webp'
  if (stored) {
    const saved = await stored.blob().catch(() => undefined)
    if (saved && await valid(saved)) return saved.slice(0, saved.size, 'image/webp')
    await storage?.delete(CHAR_ROOT + key).catch(() => {})
  }
  if (!online) return
  const blob = await download(key, signal, limit, fresh)
  signal.throwIfAborted()
  if (!await valid(blob)) throw new Error('卡片图片校验失败。')
  const webp = blob.slice(0, blob.size, 'image/webp')
  await storage?.put(CHAR_ROOT + key, new Response(webp)).catch(() => {})
  return webp
}
export async function asSettingPortrait(blob:Blob,source:CharacterRow|string):Promise<PortraitItem>{
  const local=typeof source==='string'
  if(blob.size>12*1024*1024 || !['image/png','image/jpeg','image/webp'].includes(await rasterImageMime(blob)??'')) throw new Error('请选择不超过 12 MiB 的 PNG、JPG 或 WebP。')
  const bitmap=await createImageBitmap(blob)
  const {width,height}=bitmap
  bitmap.close()
  if (width*height>16_777_216 || (!local && (width!==source.宽||height!==source.高))) throw new Error('卡片尺寸不匹配或过大。')
  const url=await blobToDataUrl(blob.slice(0,blob.size,(await rasterImageMime(blob))!))
  return {id:local?'setting_local_'+crypto.randomUUID():settingId(source),source:'upload',分区:'角色设定',发长:'',发型名称:local?'':source.发型,
    标题:local?source.slice(0,100):source.姓名+' · '+source.标题,宽:width,高:height,字节数:blob.size,原图:url,缩略图:url,精选:false,热门:false,
    检索:local?'':source.检索,settingCard:{origin:local?'local':'upstream',restricted:!local&&restrictedCharacter(source)}}
}
