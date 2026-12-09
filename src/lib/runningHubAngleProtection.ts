import { t } from '@/i18n'
import { blobToDataUrl } from './imageFiles'
import { plainPngRgba, losslessRgbaPng } from './inpaintPngPixels'
import { canvasPng, rasterCanvas, rasterPixels } from './localInpaintBrowser'
import { checkInpaintDimensions, compositeInpaintTemplateRgba } from './localInpaintRaster'
import type { AngleReceipt } from './runningHubAngleReceipt'
import { angleComparisonOutline, assessAngleGeometry, type AngleGeometryReport } from './runningHubAngleGeometry'

export type AngleProtectedPreview = { png: string; geometry: AngleGeometryReport; outline?: string }

/** Only created for an accepted submission in this mounted Workbench.
 * Never serialize this, including in a receipt or a project backup.
 */
export type AngleProtectionScope = {
  provider: AngleReceipt['provider']
  timestamp: number
  taskId: string
  base: Blob
  mask: Blob
}

export function matchesAngleProtection(scope: AngleProtectionScope | undefined, receipt: AngleReceipt | null) {
  return !!scope && receipt?.state==='complete' && receipt.provider===scope.provider &&
    receipt.at===scope.timestamp && receipt.taskId===scope.taskId
}

async function readOriginal(file:Blob, signal:AbortSignal) {
  signal.throwIfAborted()
  const bmp=await createImageBitmap(file)
  try {
    signal.throwIfAborted()
    checkInpaintDimensions(bmp.width,bmp.height)
    const {ctx}=rasterCanvas(bmp.width,bmp.height)
    ctx.drawImage(bmp,0,0)
    return ctx.getImageData(0,0,bmp.width,bmp.height)
  } finally {bmp.close()}
}

const WIDTH_MISMATCH='应用原图和底图尺寸不同；不能生成保护版。'
const MASK_FORMAT='蒙版必须为不透明灰度 PNG，黑色保留、白色编辑。'
const RAW_FORMAT='无法读取底图、蒙版或应用原图；原回执不受影响。'
const ROUNDTRIP='保护版像素校验失败；仍可查看或下载应用原图。'

/** Preflight and protection must interpret the same gray and alpha planes. */
export function readAngleMaskMatte({width,height,data}:ImageData) {
  const coverage=new Uint8Array(width*height)
  let editable=0
  for(let i=0;i<coverage.length;i++){
    const at=i*4,r=data[at]
    if(data[at+1]!==r||data[at+2]!==r||data[at+3]!==255)throw new Error(t(MASK_FORMAT))
    coverage[i]=r
    if(r)editable++
  }
  return {coverage,editable}
}

/** Deterministic pixel compositing only. The raw result must already have
 * been downloaded by the existing receipt query; this does not call a service.
 */
export async function buildAngleProtectedPreview(scope:AngleProtectionScope, result:string, signal:AbortSignal):Promise<AngleProtectedPreview> {
  signal.throwIfAborted()
  if (!/^data:image\/(?:png|jpe?g|webp|gif|avif);base64,/i.test(result)) throw new Error(t(RAW_FORMAT))
  let base:ImageData,mask:ImageData,donor:Awaited<ReturnType<typeof rasterPixels>>
  try {
    base=await readOriginal(scope.base,signal)
    mask=await readOriginal(scope.mask,signal)
    donor=await rasterPixels(result)
    signal.throwIfAborted()
  } catch {
    signal.throwIfAborted()
    throw new Error(t(RAW_FORMAT))
  }
  const {width,height}=base
  if (donor.geometry.width!==width || donor.geometry.height!==height ||
      mask.width!==width || mask.height!==height) throw new Error(t(WIDTH_MISMATCH))
  const {coverage,editable}=readAngleMaskMatte(mask)
  if(!editable||editable===coverage.length)throw new Error(t('保护版需要同时有黑色保留区和可编辑区。'))
  const raw=donor.ctx.getImageData(0,0,width,height).data
  const geometry=assessAngleGeometry(width,height,base.data,raw,coverage)
  let hasAlpha=false
  for(let i=3;i<base.data.length;i+=4)if(base.data[i]!==255){hasAlpha=true;break}
  const native=hasAlpha ? await plainPngRgba(scope.base,width,height) : undefined
  signal.throwIfAborted()
  const original=native??base.data
  const merged=compositeInpaintTemplateRgba(original,raw,coverage)
  let png:string,bytes:Uint8ClampedArray
  // Validate what will really be saved against the same (native or browser)
  // source sample model. A Canvas round trip alone can hide lost source RGB.
  if(native){
    const blob=await losslessRgbaPng(merged,width,height)
    signal.throwIfAborted()
    const saved=await plainPngRgba(blob,width,height)
    if(!saved)throw new Error(t(ROUNDTRIP))
    bytes=saved
    png=await blobToDataUrl(blob)
  }else{
    const {canvas,ctx}=rasterCanvas(width,height)
    const image=ctx.createImageData(width,height)
    image.data.set(merged);ctx.putImageData(image,0,0)
    png=await canvasPng(canvas)
    signal.throwIfAborted()
    const readback=await rasterPixels(png)
    bytes=readback.ctx.getImageData(0,0,width,height).data
  }
  signal.throwIfAborted()
  for(let i=0;i<coverage.length;i++){
    const at=i*4
    if(bytes[at+3]!==original[at+3]||(!coverage[i]&&
      (bytes[at]!==original[at]||bytes[at+1]!==original[at+1]||bytes[at+2]!==original[at+2]))) {
      throw new Error(t(ROUNDTRIP))
    }
  }
  // Optional inspection aid: bound to the same in-memory receipt and never saved or uploaded.
  let outline:string|undefined
  if(geometry.opaqueContourLoss&&!geometry.severeFrameLoss){
    const cue=angleComparisonOutline(width,height,base.data,raw)
    if(cue){
      try{
        const {canvas,ctx}=rasterCanvas(cue.width,cue.height)
        const image=ctx.createImageData(cue.width,cue.height)
        image.data.set(cue.pixels);ctx.putImageData(image,0,0)
        outline=await canvasPng(canvas)
      }catch{ /* Optional evidence must not interrupt the exact protected preview. */ }
      signal.throwIfAborted()
    }
  }
  return {png,geometry,outline}
}

// Keep the PNG-only entry usable for existing offline replay tools.
export async function buildAngleProtectedPng(scope:AngleProtectionScope, result:string, signal:AbortSignal) {
  return (await buildAngleProtectedPreview(scope,result,signal)).png
}
