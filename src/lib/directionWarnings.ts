import type { HairChoice } from '@/types/gallery'
import { localIdentity } from './localIdentity'

export type Decision = { choice:'manual'|'settings'|'ignore'; stamp:string }
export function validDecision(v?:Decision) {
  return v===undefined || !!v && ['manual','settings','ignore'].includes(v.choice) &&
    typeof v.stamp==='string' && /^\d+-[a-f0-9]{1,8}-[a-f0-9]{1,8}$/.test(v.stamp)
}
type Axis='framing'|'angle'|'length'|'color'
type Conflict={axis:Axis;message:string;parameter?:string;excerpts:string[]}
export type DirectionReview={stamp:string;conflicts:Conflict[];decision?:Decision['choice']}
type Rules=[Axis,string,RegExp,RegExp,RegExp,RegExp]
const rules:Rules[]=[
  ['framing','景别冲突：脸部特写和全身入画不能同时满足。',/^(?:大特写|近景)$/, /^(?:全身|远景)$/,
    /(?:脸部|面部|人脸|脸的)(?:大)?特写|只(?:要|拍|留|显示)(?:头部|脸|面部)|face close[- ]?up/u,
    /(?:全身照|拍全身|全身入镜|全身入画|全身构图|从头到脚|头到脚完整|full[- ]body)/u],
  ['angle','机位冲突：俯拍和仰拍方向相反。',/^(?:俯拍|顶拍)$/, /^仰拍$/,
    /(?:正上方(?:垂直|拍|俯视|俯拍)|垂直向下拍|俯拍|顶拍|俯视拍摄|overhead shot|top[- ]down view)/u,
    /(?:仰拍|从下往上拍|仰视拍摄|low[- ]angle shot)/u],
  ['length','发长冲突：同时要求长发和短发。',/^(?:超)?长发$/, /^(?:超)?短发$/,
    /(?<!中)长[直卷]?发|\blong hair\b/u, /短[直卷]?发|\bshort hair\b/u],
  ['color','发色冲突：黑发和银灰发要求不同。',/^自然黑$/, /^银灰$/,
    /(?:乌黑|自然黑|黑色|纯黑)的?(?:[长短]?[直卷]?|头)发|黑发|\bblack hair\b/u,
    /(?:银灰|银白|银色)的?(?:[长短]?[直卷]?|头)发|\bsilver hair\b/u],
]
const negative=/(?:不要|不拍|不许|不得|不能|不是|不用|不做|避免|取消|禁止|排除|谢绝|拒绝|无须|无需|别用|别拍|非(?:脸部|面部|全身|俯拍|仰拍|长发|短发)|勿|\b(?:not|avoid|without|no|never)\b)/u
const sources=['手写词','导演补充','风格卡','本轮动作']
// Each row is derived from immutable inputs. Only a confirmed decision for the
// exact same inputs may drop an excerpt. Never persist a copy of the prompt.
export function reviewDirections(texts:string[], framing?:string, angle?:string, hair?:HairChoice, decision?:Decision) {
  const params={framing,angle,length:hair?.length,color:hair?.color}
  const conflicts:Conflict[]=[]
  const clauses=texts.map((text,i)=>text.split(/([;，,。!?！？\n\r；]+)/u).map((raw,j)=>{
    const phrase=raw.trim().normalize('NFKC').toLowerCase()
    const test=j%2 || negative.test(phrase) || /^(?:• 发型设计：|• 发型设计:)/.test(phrase)
      ? '' : phrase.replace(/[“「"][^”」"]*[”」"]/gu,'')
    return {text:raw,test,source:sources[i],cut:false}
  }))
  const all=clauses.flat()
  const omit=new Set<Axis>()
  for(const [axis,message,a,b,first,second]of rules){
    const param=params[axis]||''
    const x=all.filter(c=>first.test(c.test)),y=all.filter(c=>second.test(c.test))
    const opposing=a.test(param)?y:b.test(param)?x:[]
    if(!opposing.length&&(!x.length||!y.length))continue
    const pieces=opposing.length?opposing:[...x,...y]
    const excerpts=[...new Set(pieces.map(c=>c.source+'「'+c.text.trim()+'」'))]
    conflicts.push({axis,message,parameter:opposing.length?param:undefined,excerpts})
    for(const piece of opposing)piece.cut=true
  }
  const warnings:string[]=[]
  let review:DirectionReview|undefined
  if(conflicts.length){
    const stamp=localIdentity(JSON.stringify([texts,params]))
    const choice=decision?.stamp===stamp?decision.choice:undefined
    review={stamp,conflicts,decision:choice}
    for(const c of conflicts){
      if(!choice||!c.parameter&&choice!=='ignore')warnings.push(c.message)
      if(choice==='manual'&&c.parameter)omit.add(c.axis)
    }
  }
  const resolved=clauses.map((parts,i)=>{
    if(review?.decision!=='settings'||!parts.some(p=>p.cut))return texts[i]
    // Preserve unrelated clauses, including negative directions and variables.
    let out=''
    for(let j=0;j<parts.length;j+=2)if(!parts[j].cut)out+=parts[j].text+(parts[j+1]?.text??'')
    return out.trim()
  })
  return {review,warnings,omit,resolved}
}
