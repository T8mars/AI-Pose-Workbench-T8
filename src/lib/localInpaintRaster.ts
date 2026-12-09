export const INPAINT_MAX_PIXELS = 8_388_608
export const INPAINT_MAX_SIDE = 4096
export const INPAINT_MAX_FEATHER = 64
export const INPAINT_MIN_SIDE = 64

export function checkInpaintDimensions(width: number, height: number) {
  // Reject oversized real pixel assets before allocating edit buffers.
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < INPAINT_MIN_SIDE || height < INPAINT_MIN_SIDE
      || width > INPAINT_MAX_SIDE || height > INPAINT_MAX_SIDE || width * height > INPAINT_MAX_PIXELS) {
    throw new Error('inpaint-size')
  }
}

export function inpaintGeometry(width: number, height: number) {
  checkInpaintDimensions(width, height)
  // Only pad the model input. Crop the exact padding off the model output before the
  // final composite; original coordinates are always top-left aligned.
  const paddedWidth = Math.ceil(width / 8) * 8
  const paddedHeight = Math.ceil(height / 8) * 8
  if (paddedWidth * paddedHeight > INPAINT_MAX_PIXELS) throw new Error('inpaint-size')
  return { width, height, paddedWidth, paddedHeight }
}

export function loopbackInpaintBase(input: string, pageOrigin: string): string | undefined {
  const value = input.trim().replace(/\/+$/, '')
  const relay = /^\/comfy\/port\/([1-9][0-9]{0,4})$/.exec(value)
  if (relay && Number(relay[1]) <= 65535 && /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::[1-9][0-9]{0,4})?$/.test(pageOrigin)) return value
  // Require a literal address and port. Localhost DNS, redirects, unpinned relays, paths and foreign LAN endpoints are not accepted.
  const direct = /^http:\/\/(?:127\.0\.0\.1|\[::1\]):([1-9][0-9]{0,4})$/.exec(value)
  return direct && Number(direct[1]) <= 65535 ? value : undefined
}

export type InpaintPoint = { x: number; y: number }
export type InpaintStroke = { points: InpaintPoint[]; radius: number; erase: boolean }

export function pointToSource(x: number, y: number, display: { left: number; top: number; width: number; height: number }, width: number, height: number): InpaintPoint {
  return {
    x: Math.min(width - 0.5, Math.max(0.5, (x - display.left) * width / display.width)),
    y: Math.min(height - 0.5, Math.max(0.5, (y - display.top) * height / display.height)),
  }
}

/** Native-size circular brush and eraser. Draw the segment continuously rather than depending on event frequency. */
export function strokeMask(ctx: CanvasRenderingContext2D, stroke: InpaintStroke) {
  const [start, ...points] = stroke.points
  if (!start || !Number.isFinite(stroke.radius) || stroke.radius < 1) return
  ctx.save()
  ctx.globalCompositeOperation = stroke.erase ? 'destination-out' : 'source-over'
  ctx.fillStyle = ctx.strokeStyle = '#fff'
  ctx.beginPath()
  ctx.arc(start.x, start.y, stroke.radius, 0, 2 * Math.PI)
  ctx.fill()
  if (points.length) {
    ctx.lineWidth = stroke.radius * 2
    ctx.lineCap = ctx.lineJoin = 'round'
    ctx.beginPath()
    ctx.moveTo(start.x, start.y)
    for (const point of points) ctx.lineTo(point.x, point.y)
    ctx.stroke()
  }
  ctx.restore()
}

/** Bounded separable box feather, 0 outside exact support. No per-image min/max normalization. */
export function featherMask(matte: Uint8Array, width: number, height: number, radius: number, normalizeFrameEdge = false): Uint8Array {
  if (matte.length !== width * height || !Number.isInteger(radius) || radius < 0 || radius > INPAINT_MAX_FEATHER) throw new Error('invalid-matte')
  if (radius === 0) return new Uint8Array(matte)
  const span = radius * 2 + 1
  const rows = new Uint16Array(matte.length)
  for (let y = 0; y < height; y++) {
    const offset = y * width
    let sum = 0
    for (let x = 0; x < Math.min(width, radius + 1); x++) sum += matte[offset+x]
    for (let x = 0; x < width; x++) {
      rows[offset+x] = sum
      if (x >= radius) sum -= matte[offset+x-radius]
      if (x+radius+1 < width) sum += matte[offset+x+radius+1]
    }
  }
  const out = new Uint8Array(matte.length)
  const window = (index: number, size: number) => Math.min(size - 1, index + radius) - Math.max(0, index - radius) + 1
  const heights = normalizeFrameEdge ? Uint8Array.from({ length: height }, (_, i) => window(i, height)) : undefined
  for (let x = 0; x < width; x++) {
    const xSpan=normalizeFrameEdge?window(x,width):span
    let sum = 0
    for (let y = 0; y < Math.min(height, radius + 1); y++) sum += rows[y*width+x]
    for (let y = 0; y < height; y++) {
      // Round to an 8-bit coverage used by both model input and final composite.
      out[y*width+x] = Math.round(sum / (xSpan * (heights?.[y] ?? span)))
      if (y >= radius) sum -= rows[(y-radius)*width+x]
      if (y+radius+1 < height) sum += rows[(y+radius+1)*width+x]
    }
  }
  return out
}

export function compositeInpaintRgba(original: Uint8ClampedArray, edited: Uint8ClampedArray, matte: Uint8Array): Uint8ClampedArray {
  if (original.length !== edited.length || original.length !== 4 * matte.length) throw new Error('inpaint-size-mismatch')
  const result = new Uint8ClampedArray(original)
  for (let i = 0; i < matte.length; i++) {
    const coverage = matte[i]
    if (coverage === 0) continue // exact RGBA equality outside the feathered mask
    const index = i * 4
    if (coverage === 255) { result.set(edited.subarray(index,index+4), index); continue }
    const back = (255 - coverage) * original[index+3]
    const front = coverage * edited[index+3]
    const sum = back + front
    result[index+3] = Math.round(sum / 255)
    for (let c = 0; c < 3; c++) result[index+c] = sum ? Math.round((back * original[index+c] + front * edited[index+c]) / sum) : 0
  }
  return result
}

/**
 * Templates change scene or fabric, not the source image's opacity.
 * The app alpha is only RGB confidence, even when the color transform itself
 * produces an opaque raster. Zero-matte and hidden source RGBA are copied.
 */
export function compositeInpaintTemplateRgba(
  original: Uint8ClampedArray,
  edited: Uint8ClampedArray,
  matte: Uint8Array,
  alphaEvidence: Uint8ClampedArray = edited,
): Uint8ClampedArray {
  if (original.length !== edited.length || original.length !== 4 * matte.length || original.length !== alphaEvidence.length) {
    throw new Error('inpaint-size-mismatch')
  }
  const result = new Uint8ClampedArray(original)
  for (let i = 0; i < matte.length; i++) {
    const coverage = matte[i]
    if (!coverage) continue
    const index = i * 4
    const confidence = alphaEvidence[index + 3]
    if (!confidence || !original[index + 3]) continue
    const weight = coverage * confidence / (255 * 255)
    for (let c = 0; c < 3; c++) {
      const j = index + c
      result[j] = Math.round(original[j] + (edited[j] - original[j]) * weight)
    }
  }
  return result
}

export function buildLocalInpaintGraph(checkpoint: string, seed: number, denoise: number, template?: 'background'|'garment', backdropSize?:{width:number;height:number}):Record<string,{class_type:string;inputs:Record<string,unknown>}> {
  // Never forward imported/custom executable nodes. These are standard local ComfyUI nodes.
  if (!checkpoint.trim() || checkpoint.length > 180 || /[:\u0000-\u001f]/.test(checkpoint)
      || !Number.isSafeInteger(seed) || seed < 0 || !Number.isFinite(denoise) || denoise < 0.15 || denoise > 1) {
    throw new Error('invalid-inpaint-options')
  }
  const basic = {
    '1': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: checkpoint } },
    '2': { class_type: 'LoadImage', inputs: { image: 'pose_studio_inpaint_original.png' } },
    '3': { class_type: 'LoadImage', inputs: { image: 'pose_studio_inpaint_mask.png' } },
    '4': { class_type: 'ImageToMask', inputs: { image: ['3',0], channel: 'red' } },
    '5': { class_type: 'CLIPTextEncode', inputs: { clip: ['1',1], text: '' } },
    '6': { class_type: 'CLIPTextEncode', inputs: { clip: ['1',1], text: '' } },
    '7': { class_type: 'VAEEncodeForInpaint', inputs: { pixels: ['2',0], vae: ['1',2], mask: ['4',0], grow_mask_by: 0 } },
    '8': { class_type: 'KSampler', inputs: { model: ['1',0], positive: ['5',0], negative: ['6',0],
      latent_image: ['7',0], seed, steps: 25, cfg: 6, sampler_name: 'euler', scheduler: 'normal', denoise } },
    '9': { class_type: 'VAEDecode', inputs: { samples: ['8',0], vae: ['1',2] } },
    '10': { class_type: 'SaveImage', inputs: { images: ['9',0], filename_prefix: 'T8/local-inpaint' } },
  }
  if(template==='background'){
    const {width=0,height=0}=backdropSize??{}
    checkInpaintDimensions(width,height)
    if(width%8!==0||height%8!==0)throw new Error('invalid-backdrop-size')
    // Render an independent backdrop plate. Never send source pixels, subject
    // references, or the mask to this graph. The browser does the composite.
    return {
      '1':basic['1'],'5':basic['5'],'6':basic['6'],
      '8':{...basic['8'],inputs:{...basic['8'].inputs,denoise:1,latent_image:['12',0]}},
      '9':basic['9'],'10':{...basic['10'],inputs:{...basic['10'].inputs,filename_prefix:'T8/retouch-backdrop'}},
      '12':{class_type:'EmptyLatentImage',inputs:{width,height,batch_size:1}},
    }
  }
  // A garment edit starts with the real garment latent. VAEEncodeForInpaint
  // erases selected pixels and encourages the model to invent different seams.
  if(template==='garment')return {...basic,
    '7':{class_type:'VAEEncode',inputs:{pixels:['2',0],vae:['1',2]}},
    '8':{...basic['8'],inputs:{...basic['8'].inputs,latent_image:['11',0]}},
    '11':{class_type:'SetLatentNoiseMask',inputs:{samples:['7',0],mask:['4',0]}},
  }
  return basic
}
