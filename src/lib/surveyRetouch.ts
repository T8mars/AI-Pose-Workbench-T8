import type { GenerationHistoryItem } from '@/types/gallery'
import type { Rect } from './photoSurvey'
import { featherMask, checkInpaintDimensions } from './localInpaintRaster'

export type SurveyOrigin = { surveyItem: Pick<GenerationHistoryItem, 'id' | 'imageUrl' | 'createdAt'> }

export function sameSurveySource({surveyItem}: SurveyOrigin, item: GenerationHistoryItem) {
  return surveyItem.id === item.id && surveyItem.createdAt === item.createdAt && surveyItem.imageUrl === item.imageUrl
}

function validate(box: Rect) {
  if (![box.x,box.y,box.width,box.height].every(Number.isFinite) || box.x < 0 || box.y < 0 ||
      box.width <= 0 || box.height <= 0 || box.x + box.width > 1 || box.y + box.height > 1) {
    throw new Error('invalid-survey-box')
  }
}

/** Keep a small context around the annotation. Source pixels are never resampled. */
export function surveyFocus(box: Rect) {
  validate(box)
  const scale=Math.min(8,Math.max(1,0.8/Math.max(box.width,box.height)))
  const center=(v:number)=>Math.min(1-0.5/scale,Math.max(0.5/scale,v))
  return { scale, x:center(box.x+box.width/2), y:center(box.y+box.height/2) }
}

/** A box only limits the brush, never paints it. Clip both before blur (no bleed
 * in from outside) and after blur (no changes to occluding fingers, face etc.). */
export function surveyMatte(selection: Uint8Array, width:number, height:number, radius:number, box:Rect, guard?:Uint8Array) {
  validate(box)
  checkInpaintDimensions(width,height)
  if (selection.length!==width*height || (guard && guard.length!==selection.length)) throw new Error('invalid-survey-mask')
  const left=Math.ceil(box.x*width), right=Math.floor((box.x+box.width)*width)
  const top=Math.ceil(box.y*height), bottom=Math.floor((box.y+box.height)*height)
  function clip(data:Uint8Array) {
    for(let y=0;y<height;y++) {
      const start=y*width
      if (y<top || y>=bottom) { data.fill(0,start,start+width);continue }
      data.fill(0,start,start+left)
      data.fill(0,start+right,start+width)
      if (guard) for(let i=start+left;i<start+right;i++) if(guard[i]) data[i]=0
    }
    return data
  }
  return clip(featherMask(clip(selection.slice()),width,height,radius))
}
