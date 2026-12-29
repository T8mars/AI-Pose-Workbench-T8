import { rasterImageMime } from './imageFiles'

export const WORK_IMAGE_MAX = 12 * 1024 * 1024
type Size = { width: number; height: number }
function invalid(): never { throw new Error('资料包图片不是受支持的有效 PNG、JPEG 或 WebP。') }
function size(width: number, height: number): Size {
  if (!width || !height || width > 8192 || height > 8192 || width * height > 24_000_000) {
    throw new Error('资料包图片尺寸或像素数超过限制。')
  }
  return { width, height }
}
const dec = new TextDecoder()
function four(bytes: Uint8Array, i: number) {
  return dec.decode(bytes.subarray(i, i + 4))
}

// Inspect the declared raster size before asking the browser to decode it.
export async function workImageSize(blob: Blob, requirePng = false, maxBytes = WORK_IMAGE_MAX) {
  if (!blob.size || blob.size > maxBytes) throw new Error('资料包中的文件超过大小限制。')
  const declared = await readHeader(blob, requirePng, false)
  return size(declared.width, declared.height)
}

// The history can contain originals larger than the portable pack limits.
// Only use these untrusted dimensions as a hint for a smaller decode; never
// accept a pack or allocate a canvas using an unchecked header.
export async function previewImageSize(blob: Blob) {
  return readHeader(blob.slice(0, 128 * 1024), false, true)
}

async function readHeader(blob: Blob, requirePng: boolean, preview: boolean): Promise<Size> {
  function dimensions(width: number, height: number) {
    if (!width || !height) return invalid()
    return { width, height }
  }
  const mime = await rasterImageMime(blob)
  if (!mime || (requirePng && mime !== 'image/png')) return invalid()
  const data = new Uint8Array(await blob.arrayBuffer())
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength)
  if (preview && mime === 'image/gif' && data.length >= 10) {
    return dimensions(v.getUint16(6, true), v.getUint16(8, true))
  }
  if (mime === 'image/png' && data.length >= 33 && four(data, 12) === 'IHDR' && v.getUint32(8) === 13) {
    return dimensions(v.getUint32(16), v.getUint32(20))
  }
  if (mime === 'image/webp' && data.length >= 30) {
    const le24 = (i: number) => data[i] | (data[i + 1] << 8) | (data[i + 2] << 16)
    if (four(data, 12) === 'VP8X') return dimensions(le24(24) + 1, le24(27) + 1)
    if (four(data, 12) === 'VP8 ' && data[23] === 0x9d && data[24] === 1 && data[25] === 0x2a) {
      return dimensions(v.getUint16(26, true) & 0x3fff, v.getUint16(28, true) & 0x3fff)
    }
    if (four(data, 12) === 'VP8L' && data[20] === 0x2f) {
      const info = v.getUint32(21, true)
      return dimensions((info & 0x3fff) + 1, ((info >>> 14) & 0x3fff) + 1)
    }
  }
  if (mime === 'image/jpeg') {
    for (let i = 2; i + 4 < data.length;) {
      if (data[i++] !== 0xff) break
      while (data[i] === 0xff) i++
      const marker = data[i++]
      if (marker === 0xda || marker === 0xd9 || i + 2 > data.length) break
      const length = v.getUint16(i)
      if (length < 2 || i + length > data.length) break
      if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker) && length >= 8) {
        return dimensions(v.getUint16(i + 5), v.getUint16(i + 3))
      }
      i += length
    }
  }
  return invalid()
}

// Fresh pixel-only PNG: source filenames, EXIF, comments and appended bytes never go in a pack.
export function rasterFit(width:number,height:number,edge?:2048){
  const scale=edge?Math.min(1,edge/Math.max(width,height)):1
  return {width:Math.max(1,Math.round(width*scale)),height:Math.max(1,Math.round(height*scale))}
}
export async function portableWorkRaster(blob: Blob, requirePng = false, maxBytes = WORK_IMAGE_MAX, edge?:2048) {
  const expected = await workImageSize(blob, requirePng, maxBytes)
  const bitmap = await createImageBitmap(blob).catch(invalid)
  const canvas = document.createElement('canvas')
  try {
    size(bitmap.width,bitmap.height)
    const view = rasterFit(bitmap.width,bitmap.height,edge)
    if (bitmap.width * bitmap.height !== expected.width * expected.height) return invalid()
    canvas.width = view.width; canvas.height = view.height
    const ctx = canvas.getContext('2d')
    if (!ctx) return invalid()
    ctx.imageSmoothingQuality='high'
    ctx.drawImage(bitmap, 0, 0, view.width, view.height)
    const png = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error('资料包图片无法重新编码。')), 'image/png'))
    if (png.size > maxBytes) throw new Error('资料包中的文件超过大小限制。')
    return { blob: png, ...view }
  } finally { bitmap.close(); canvas.width=canvas.height=1 }
}
