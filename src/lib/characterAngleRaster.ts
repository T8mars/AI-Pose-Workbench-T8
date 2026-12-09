import type { CharacterAngleKind, CharacterAngleView } from '@/types/gallery'
import { ANGLE_BYTES_LIMIT, ANGLE_SIDE_LIMIT, validCharacterViews } from './characterAngles'
import { workImageSize } from './workPackRaster'
import { rasterCanvas, canvasPng } from './localInpaintBrowser'

export async function readCharacterAngle(kind: CharacterAngleKind, file: File): Promise<CharacterAngleView> {
  const expected=await workImageSize(file)
  const bitmap=await createImageBitmap(file)
  try {
    if (bitmap.width*bitmap.height!==expected.width*expected.height) throw new Error('辅助角图片无法读取。')
    const scale=Math.min(1,ANGLE_SIDE_LIMIT/Math.max(bitmap.width,bitmap.height))
    const {canvas,ctx}=rasterCanvas(Math.max(1,Math.round(bitmap.width*scale)),Math.max(1,Math.round(bitmap.height*scale)))
    ctx.drawImage(bitmap,0,0,canvas.width,canvas.height)
    const png=await canvasPng(canvas)
    if (png.length*0.75>ANGLE_BYTES_LIMIT || !validCharacterViews([{kind,png}])) throw new Error('辅助角图片无法读取。')
    return {kind,png}
  } finally { bitmap.close() }
}
