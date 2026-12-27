import { t } from '@/i18n'
import { ownedHistoryImage } from './historyMedia'
import { blobToDataUrl, rasterImageMime } from './imageFiles'
import { losslessRgbaPng, plainPngRgba } from './inpaintPngPixels'
import { RH_UPLOAD_BYTES } from './runningHubEndpoints'
import { compositeInpaintRgba, compositeInpaintTemplateRgba, inpaintGeometry } from './localInpaintRaster'
import { monochromeRetouchPlate, tintRetouchSelection, transferGarmentSurface } from './localInpaintColor'
import type { EditBranchReference, RecipeState } from '@/types/gallery'

export type MaskedEdit = Extract<EditBranchReference, { target: 'mask' }>
export type MaskedEditInput = Pick<Extract<MaskedEdit, { cloudProvider: string }>, 'surveyStamp' | 'maskPng' | 'width' | 'height' | 'cloudProvider' | 'template' | 'targetColor'>

const dataRaster = /^data:image\/(?:png|jpe?g|webp|gif|avif);base64,[a-z\d+/=]+$/i
const localRaster = /^\/(?:assets|img|thumbs)\/[a-z\d._\/-]+\.(?:png|jpe?g|webp|gif|avif)$/i

export function editableRasterHref(url: string) {
  return Boolean(ownedHistoryImage(url)) || dataRaster.test(url) || (localRaster.test(url) && !/\/\.{1,2}(?:\/|$)|\/\//.test(url))
}

export function rasterCanvas(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error(t('无法读取或绘制局部修图图像。'))
  return { canvas, ctx }
}

export async function rasterPixels(url: string) {
  if (!editableRasterHref(url) || url.length > 45 * 1024 * 1024) throw new Error(t('无法读取或绘制局部修图图像。'))
  const response = await fetch(url, { redirect: 'error', credentials: 'omit' })
  if (!response.ok) throw new Error(t('无法读取或绘制局部修图图像。'))
  const blob = await response.blob()
  if (blob.size > 32 * 1024 * 1024 || !blob.type.startsWith('image/')) throw new Error(t('无法读取或绘制局部修图图像。'))
  const img = await createImageBitmap(blob)
  try {
    const geometry = inpaintGeometry(img.width, img.height)
    const { canvas, ctx } = rasterCanvas(geometry.width, geometry.height)
    ctx.drawImage(img, 0, 0)
    return { canvas, ctx, geometry, blob }
  } finally { img.close() }
}

async function canvasPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'))
  if (!blob) throw new Error(t('无法读取或绘制局部修图图像。'))
  return blob
}

/** Decode a locally selected file, then discard original metadata via a clean canvas. */
export async function prepareMaskedGuide(file: Blob): Promise<Blob> {
  const invalid = () => new Error(t('引导图须为可读取的 PNG、JPEG 或 WebP（不超过 10 MiB）。'))
  if (!file.size || file.size > RH_UPLOAD_BYTES) throw invalid()
  const mime = await rasterImageMime(file)
  if (mime !== 'image/png' && mime !== 'image/jpeg' && mime !== 'image/webp') throw invalid()
  let bitmap: ImageBitmap | undefined
  try {
    bitmap = await createImageBitmap(file.slice(0, file.size, mime))
    inpaintGeometry(bitmap.width, bitmap.height)
    const { canvas, ctx } = rasterCanvas(bitmap.width, bitmap.height)
    ctx.drawImage(bitmap, 0, 0)
    const png = await canvasPngBlob(canvas)
    if (png.size > RH_UPLOAD_BYTES) throw invalid()
    return png
  } catch {
    throw invalid()
  } finally {
    bitmap?.close()
  }
}

export async function canvasPng(canvas: HTMLCanvasElement): Promise<string> {
  return blobToDataUrl(await canvasPngBlob(canvas))
}

export async function encodeInpaintMask(matte: Uint8Array, width: number, height: number) {
  if (!matte.some(x => x !== 0) || matte.length !== width * height) throw new Error(t('请先用画笔涂出需要调整的区域。'))
  const { canvas, ctx } = rasterCanvas(width, height)
  const buffer = ctx.createImageData(width, height)
  for (let i = 0; i < matte.length; i++) {
    buffer.data[i*4] = buffer.data[i*4+1] = buffer.data[i*4+2] = matte[i]
    buffer.data[i*4+3] = 255
  }
  ctx.putImageData(buffer, 0, 0)
  return canvasPng(canvas)
}

function sourceArguments(recipe: RecipeState) {
  const edit = recipe.editBranch
  if (edit?.target !== 'mask') throw new Error(t('没有可用的局部修图蒙版。'))
  const source = recipe.extraImages?.find(ref => ref.id === edit.referenceId)
  if (!source || !edit.maskPng.startsWith('data:image/png;base64,')) throw new Error(t('没有可用的局部修图蒙版。'))
  return { source, edit }
}

async function resolveSource(recipe: RecipeState) {
  const { source, edit } = sourceArguments(recipe)
  const [original, selection] = await Promise.all([rasterPixels(source.url), rasterPixels(edit.maskPng)])
  for (const image of [original, selection]) if (image.geometry.width !== edit.width || image.geometry.height !== edit.height) {
    throw new Error(t('蒙版和原成片尺寸不一致；未提交。'))
  }
  const { width, height } = original.geometry
  // This may be a reopened/imported draft, not the output of encodeInpaintMask.
  // Reject ambiguous color/alpha or mislabeled bytes before any app upload.
  const invalidMask = () => new Error(t('蒙版必须为不透明灰度 PNG，黑色保留、白色编辑。'))
  if (await rasterImageMime(selection.blob) !== 'image/png') throw invalidMask()
  const maskPixels = selection.ctx.getImageData(0,0,width,height).data
  const mask = new Uint8Array(width * height)
  for (let i = 0; i < mask.length; i++) {
    const at = i * 4, gray = maskPixels[at]
    if (maskPixels[at+1] !== gray || maskPixels[at+2] !== gray || maskPixels[at+3] !== 255) throw invalidMask()
    mask[i] = gray
  }
  if (!mask.some(value => value > 0)) throw new Error(t('请先用画笔涂出需要调整的区域。'))
  if (edit.template && !mask.some(value => value === 0)) throw new Error(t('模板必须同时包含修改区与保护区。'))
  return { original, selection, mask, edit }
}

export async function checkBackdropInputs(recipe:RecipeState) {
  const {original}=await resolveSource(recipe)
  const {paddedWidth:width,paddedHeight:height}=original.geometry
  return {width,height}
}

export async function flattenInpaintInputs(recipe: RecipeState): Promise<[Blob, Blob]> {
  const { original, selection, mask,edit } = await resolveSource(recipe)
  const { width, height, paddedWidth, paddedHeight } = original.geometry
  const padImage = rasterCanvas(paddedWidth, paddedHeight)
  const padMask = rasterCanvas(paddedWidth, paddedHeight)
  if(!edit.cloudProvider&&edit.template==='garment'&&edit.targetColor){
    const source=original.ctx.getImageData(0,0,width,height)
    source.data.set(tintRetouchSelection(source.data,mask,edit.targetColor))
    original.ctx.putImageData(source,0,0)
  }
  padImage.ctx.drawImage(original.canvas,0,0)
  if (paddedWidth > width) padImage.ctx.drawImage(original.canvas,width-1,0,1,height,width,0,paddedWidth-width,height)
  if (paddedHeight > height) padImage.ctx.drawImage(padImage.canvas,0,height-1,paddedWidth,1,0,height,paddedWidth,paddedHeight-height)
  padMask.ctx.fillStyle = '#000'
  padMask.ctx.fillRect(0, 0, paddedWidth, paddedHeight)
  padMask.ctx.drawImage(selection.canvas,0,0)
  return Promise.all([canvasPngBlob(padImage.canvas), canvasPngBlob(padMask.canvas)])
}

export async function finalizeInpaint(recipe: RecipeState, result: string) {
  const [data, output] = await Promise.all([resolveSource(recipe), rasterPixels(result)])
  const { original, mask,edit } = data
  const { width, height, paddedWidth, paddedHeight } = original.geometry
  if (output.geometry.width !== paddedWidth || output.geometry.height !== paddedHeight) {
    throw new Error(t('后端成片尺寸与蒙版不匹配；没有保存或覆盖原成片。'))
  }
  const before = original.ctx.getImageData(0, 0, width, height)
  const candidate = output.ctx.getImageData(0, 0, width, height)
  let edited=candidate.data
  if(!edit.cloudProvider&&edit.template==='garment'){
    const guided=edit.targetColor?tintRetouchSelection(before.data,mask,edit.targetColor):before.data
    edited=transferGarmentSurface(guided,candidate.data,mask,width,height)
  } else if(edit.template==='background'&&edit.targetColor){
    edited=monochromeRetouchPlate(candidate.data,width,height,edit.targetColor)
  }
  // Only transparent source PNGs need the straight-alpha path: opaque images
  // keep their former Canvas encode and other input formats keep native decode.
  let mayLoseSourceSamples = false
  for(let i=3;i<before.data.length;i+=4)if(before.data[i]!==255){mayLoseSourceSamples=true;break}
  const straight = mayLoseSourceSamples ? await plainPngRgba(original.blob,width,height) : undefined
  const source = straight ?? before.data
  const rgba = edit.template
    ? compositeInpaintTemplateRgba(source, edited, mask, candidate.data)
    : compositeInpaintRgba(source, edited, mask)
  if(straight)return blobToDataUrl(await losslessRgbaPng(rgba,width,height))
  before.data.set(rgba)
  original.ctx.putImageData(before, 0, 0)
  return canvasPng(original.canvas)
}
