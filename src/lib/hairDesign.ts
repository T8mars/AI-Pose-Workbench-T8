import type { ApiConfig, HairChoice, RecipeState } from '@/types/gallery'

export const LENGTHS=['超短发','短发','中发','中长发','长发','超长发']
export const COLORS=['自然黑','茶棕','冷棕','栗棕','奶茶色','亚麻金','酒红','银灰','雾蓝','粉棕']
export const FRINGES=['空气刘海','齐刘海','八字刘海','法式刘海','眉上刘海','斜刘海','无刘海']
export const HAIR_GROUPS=[
  ['短发与直发','精灵短发','一刀切波波头','短款狼尾','锁骨直发','柔顺直发','姬发式'],
  ['层次与卷发','韩式层次剪','蝴蝶剪','法式大波浪','慵懒微卷','羊毛卷','水波纹'],
  ['扎发与盘发','高马尾','低马尾','侧马尾','双马尾','半扎发','高丸子头','低盘发','慵懒盘发'],
  ['编发','鱼骨辫','侧肩麻花辫','双编发','法式编发'],
]
export const HAIR_STYLES=HAIR_GROUPS.flatMap(([, ...items])=>items)
export const INITIAL_HAIR:HairChoice={style:'',length:'',fringe:'',color:''}
const isChoice=(s:unknown,values:string[])=>typeof s==='string'&&values.includes(s)?s:''
export function cleanHairStyle(raw:unknown){
  if(typeof raw!=='string')return ''
  const value=raw.trim()
  // A style is a short label, never a template, connection value or prompt fragment.
  if(!value||value==='custom'||value.length>48||!/^[- \p{L}\p{Mark}0-9·・（）()，、]+$/u.test(value)||
    /(?:token|password|api[- ]?key|secret|sk-|[a-z\d]{20,})/i.test(value))return ''
  return value
}
export function normalizeHair(raw?:Partial<HairChoice>|null):HairChoice|undefined{
  if(!raw||typeof raw!=='object')return
  const choice={style:cleanHairStyle(raw.style),length:isChoice(raw.length,LENGTHS),
    color:isChoice(raw.color,COLORS),fringe:isChoice(raw.fringe,FRINGES)}
  if(!compatibleLength(choice.style,choice.length))choice.length=''
  return Object.values(choice).some(Boolean)?choice:undefined
}
export function compatibleLength(style:string,length:string) {
  if(!style||!length)return true
  const index=LENGTHS.indexOf(length)
  if(index<0)return false
  if(/精灵短发/.test(style))return index<=1
  if(/波波头|短款狼尾/.test(style))return index===1 || index===2
  if(/锁骨/.test(style))return index===2 || index===3
  if(/马尾|盘发|丸子头|编发|鱼骨辫|麻花辫|姬发式|大波浪/.test(style))return index>=2
  return index>0
}
export function withHairStyle(base:HairChoice,style:string):HairChoice {
  return {...base,style,length:compatibleLength(style,base.length)?base.length:''}
}
export function hairLabel(hair:HairChoice){
  return [hair.length,hair.style,hair.fringe,hair.color].filter(Boolean).join(' · ')
}
export function activeHair(recipe:RecipeState,config:ApiConfig){
  if(!recipe.portrait||recipe.portrait.settingCard||recipe.editBranch||(config.activeProvider==='comfyui'&&config.comfyuiParams.inputMode==='t2i'))return
  return normalizeHair(config.hair)
}
const marker='• 发型设计：'
const suffix='；保持脸型、五官比例与人物身份不变。'
function removeOwnLine(text:string) {
  return text.split('\n').flatMap(line=>{
    if(!line.startsWith(marker))return [line]
    const end=line.indexOf(suffix)
    if(end<0)return [line]
    // User text appended to a generated paragraph is not part of the layer.
    const tail=line.slice(end+suffix.length)
    return tail?[tail]:[]
  }).join('\n')
}
export function replaceHairLayer(text:string,recipe:RecipeState,config:ApiConfig,manual?:ReadonlySet<string>){
  const hair=activeHair(recipe,config)
  if(!text.trim())return text
  if(!hair)return followPortrait(text)
  const style=hair.style&&!HAIR_STYLES.includes(hair.style)
    ? hair.style+'（仅参考造型，发色'+(hair.fringe?'和刘海':'')+'以单独设置为准）' : hair.style
  const notes=[!manual?.has('length')&&hair.length&&'发长为'+hair.length,!manual?.has('length')&&style&&'发型为'+style,hair.fringe&&'前额为'+hair.fringe,
    manual?.has('color')?'':hair.color?'发色为'+hair.color:'保留参考人像的发色'].filter(Boolean)
  // Replace only the workbench's generated clauses; prose that the user wrote
  // elsewhere remains intact. The same transform applies to a restored shot.
  const body=removeOwnLine(text).split('\n').map(line=>{
    if(line.startsWith('• 人物：'))return line.replace(/保持其脸型、五官、发型(?:（[^\n]*?）)?和发色一致。/,'保持其脸型、五官和人物身份一致。')
    if(line.startsWith('• 角色设定参考：'))return line.replace('、发型、发色、肤色及服装配饰一致','、肤色及服装配饰一致')
    if(line.startsWith('• 人像：'))return line.replace('，保持发型、发长和发色一致','').replace('、发型、发长和发色','').replace('发型、发长和发色、','')
    return line
  }).join('\n')
  if(!notes.length)return body
  return (body.trim()?body+'\n':'')+marker+notes.join('，')+suffix
}
export function followPortrait(text:string) {
  if(!text.includes(marker))return text
  const body=removeOwnLine(text)
  if(body===text)return text
  return body.split('\n').map(line=>{
    if(line.startsWith('• 人物：'))return line.replace('保持其脸型、五官和人物身份一致。','保持其脸型、五官、发型和发色一致。')
    if(line.startsWith('• 角色设定参考：'))return line.replace('保持角色的脸型、五官、肤色及服装配饰一致','保持角色的脸型、五官、发型、发色、肤色及服装配饰一致')
    return line
  }).join('\n')
}
export function uniqueStyles(styles:string[]) {
  const list=[...new Set(styles.map(cleanHairStyle).filter(Boolean))]
  return list.length>=2&&list.length<=6&&list.length===styles.length?list:[]
}
