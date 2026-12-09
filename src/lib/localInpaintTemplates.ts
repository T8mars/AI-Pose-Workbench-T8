import { featherMask } from './localInpaintRaster'

export type InpaintTemplate = 'background' | 'garment'
export const INPAINT_TEMPLATE_PROMPT_LIMIT = 320
// Real-image quality is still under review. Standard builds keep the original
// free mask only; QA uses an explicit, separate Vite mode.
export const INPAINT_TEMPLATES_ENABLED = import.meta.env?.MODE === 'qa-retouch'

export function isInpaintTemplate(value: unknown): value is InpaintTemplate {
  return value === 'background' || value === 'garment'
}

export function scopedInpaintPrompts(template: InpaintTemplate | undefined, text: string) {
  if (!template) return { positive: text, negative: '' }
  const description = text.trim()
  if (!description || description.length > INPAINT_TEMPLATE_PROMPT_LIMIT) throw new Error('invalid-template-description')
  if (template === 'background') return {
    positive: `Empty background plate, no foreground subject. ${description}. Clean unoccupied composition, scenery and lighting only.`,
    negative: 'person, people, face, portrait, human, body, hair, hands, figure, mannequin, garment, text, watermark',
  }
  return {
    positive: `Change only the color or material of the selected garment: ${description}. Retain the original garment cut, fit, seams and folds, and preserve the person, skin, hair, accessories and background. Follow the existing lighting and shadows.`,
    negative: 'different garment, changed neckline, removed seams, changed face, changed skin, changed body or pose, altered background, new text, watermark',
  }
}

/**
 * Template input is marked coverage at source resolution. Background marks
 * PROTECTED foreground; garments mark EDITABLE fabric. A template feathers
 * toward the editable side only, unlike the unscoped brush.
 */
export function templateMatte(selection: Uint8Array,width: number,height: number,radius: number,template?: InpaintTemplate,guardAlpha?: Uint8Array) {
  if (!template) return featherMask(selection,width,height,radius)
  if (guardAlpha && guardAlpha.length!==selection.length) throw new Error('invalid-guard-matte')
  const targets=new Uint8Array(selection.length)
  for (let i=0;i<selection.length;i++) {
    // Even a partially covered guard pixel stays untouched; feather into edits only.
    if (guardAlpha?.[i]) continue
    const marked = selection[i]>=128
    if (template==='background' ? !marked : marked) targets[i]=255
  }
  const coverage=featherMask(targets,width,height,radius,true)
  for (let i=0;i<coverage.length;i++) {
    // Never let the feather spill over into pixels the template has protected.
    if (!targets[i]) coverage[i]=0
  }
  return coverage
}

export function inpaintCoverage(matte:Uint8Array) {
  let editable=0,strong=0
  for (const value of matte) { if (value!==0) editable++; if (value===255) strong++ }
  return { editable, protected:matte.length-editable, strong }
}

/**
 * Select one connected patch sampled by the editor, never all similar colors in
 * the image. A packed bitmap keeps the operation replayable without retaining
 * a second full-size RGBA image per history step.
 */
export function connectedInpaintColor(data:Uint8ClampedArray,width:number,height:number,x:number,y:number,tolerance:number) {
  const size=width*height
  if(data.length!==4*size||!Number.isInteger(x)||x<0||x>=width||!Number.isInteger(y)||y<0||y>=height||
     !Number.isInteger(tolerance)||tolerance<4||tolerance>96)throw new Error('invalid-selection-color')
  const bits=new Uint8Array(Math.ceil(size/8)),stack=new Uint32Array(size),seed=(y*width+x)*4
  let next=0,read=0
  function offer(index:number){
    if(inpaintRegionContains(bits,index))return
    const at=index*4
    if(Math.max(Math.abs(data[seed]-data[at]),Math.abs(data[seed+1]-data[at+1]),Math.abs(data[seed+2]-data[at+2]),Math.abs(data[seed+3]-data[at+3]))>tolerance)return
    bits[index>>3]|=1<<(index&7)
    stack[next++]=index
  }
  offer(y*width+x)
  while(read<next){
    const at=stack[read++],column=at%width
    if(column>0)offer(at-1)
    if(column+1<width)offer(at+1)
    if(at>=width)offer(at-width)
    if(at+width<size)offer(at+width)
  }
  return {bits, count:next}
}
export function inpaintRegionContains(bits:Uint8Array,index:number){return Boolean(bits[index>>3]&(1<<(index&7)))}
