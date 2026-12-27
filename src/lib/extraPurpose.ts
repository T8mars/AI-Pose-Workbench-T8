import type { ApiConfig, ExtraReferenceImage, RecipeState, ReferencePurpose } from '@/types/gallery'
import { independentReferences, purposeLabels } from './requestReferences'

type Channel=Pick<ApiConfig,'activeProvider'>& Partial<Pick<ApiConfig,'providers'|'comfyuiParams'>>
export const purposes=Object.keys(purposeLabels) as ReferencePurpose[]
export function purposeSupported(config:Channel){
  if(config.activeProvider==='pixai')return false
  if(config.activeProvider!=='comfyui')return true
  const cp=config.comfyuiParams
  return !!cp&&cp.inputMode!=='t2i'&&!!cp.stitchedNodeId&&cp.stitchedNodeId!=='none'
}
const intents={
  scene:'场景、空间布局与背景，不沿用其中的人物、服装或姿势。',
  lighting:'光线方向、明暗关系与色调，不沿用其中的人物、服装、姿势或场景。',
  accessory:'配饰款式与材质，不沿用其中的人物、主服装、姿势或背景。',
}
export function purposeLine(extra:ExtraReferenceImage,tag:string){
  const p=extra.purpose
  return p&&Object.hasOwn(intents,p)&&!extra.role?'• 附图用途：仅参考'+tag+'的'+intents[p]:''
}
export function managedPurpose(line:string){
  const token=line.trim().match(/^• 附图用途：仅参考(图[1-9]\d*|<Picture [1-9]\d*>|拼图内标注「图[1-9]\d*」)的(.+)$/)
  return !!token&&Object.values(intents).includes(token[2])
}
export function purposeLines(recipe:RecipeState,config:Channel){
  const extras=recipe.extraImages??[]
  if(!extras.some(e=>e.purpose)||!purposeSupported(config))return []
  const refs=independentReferences(recipe)
  return extras.map(e=>{
    const index=refs.findIndex(x=>x.kind==='extra'&&x.id===e.id)+1
    if(!index)return ''
    // A cloud collage is appended. A ComfyUI collage is one image whose
    // *printed* labels count core slots and extras, not other LoadImage nodes.
    const tag=config.activeProvider==='comfyui'?'拼图内标注「图'+index+'」':
      config.activeProvider==='seedance'&&config.providers?.seedance?.model==='minimax-h3-image'?'<Picture '+index+'>':'图'+index
    return purposeLine(e,tag)
  })
}

export function purposeIssue(recipe:RecipeState,config:Channel,prompt?:string){
  const extras=recipe.extraImages??[]
  if(extras.some(e=>e.purpose)){
    if(!purposeSupported(config))return '当前渠道不会按该方式发送附图，请改回综合参考或更换渠道。'
    if(recipe.editBranch||recipe.portrait?.settingCard||new Set(extras.map(e=>e.id)).size!==extras.length||
      extras.some(e=>!e.id||!e.url||e.purpose&&(!purposes.includes(e.purpose)||e.role)))
      return '附图用途无法绑定，请检查图片和编号。'
  }
  if(prompt===undefined)return
  const expected=purposeLines(recipe,config).filter(Boolean)
  const actual=prompt.split(/\r?\n/).filter(managedPurpose).map(s=>s.trim())
  if(expected.length!==actual.length||expected.some((s,i)=>s!==actual[i]))
    return '附图用途与提示词不一致，请同步用途句或重置提示词。'
}

/** Only replace exact app-generated clauses, and only after the user asks. */
export function syncPurpose(prompt:string,recipe:RecipeState,config:Channel){
  const lines=prompt.split(/\r?\n/).filter(line=>!managedPurpose(line))
  const purposes=purposeLines(recipe,config).filter(Boolean)
  if(purposes.length){
    // Preserve any edited prose. Remove only literal default statements for
    // extras that are now deliberately limited.
    const extras=recipe.extraImages??[]
    const refs=independentReferences(recipe)
    const keep=new Map<string,number[]>()
    for(const e of extras){
      const name=e.name||'补充元素'
      const targets=keep.get(name)??[]
      const number=refs.findIndex(r=>r.kind==='extra'&&r.id===e.id)+1
      if(!e.purpose&&number)targets.push(number)
      keep.set(name,targets)
    }
    for(let i=0;i<lines.length;i++){
      const match=lines[i].match(/^• 附加参考：融合图(\d+)（(.+)）中的元素、配饰、背景或光影细节。$/)
      if(!match)continue
      const targets=keep.get(match[2])
      if(!targets)continue
      // Names are not unique. Rebind a remaining plain extra, even when
      // an identically named reference was moved or acquired a purpose.
      const target=targets.shift()
      if(target)lines[i]=lines[i].replace(/^• 附加参考：融合图\d+/,'• 附加参考：融合图'+target)
      else lines.splice(i--,1)
    }
  }
  return [...lines,...purposes].join('\n')
}
