import type { RecipeState } from '@/types/gallery'
import { referenceImageUrl } from './recipeImages'
import { editableRasterHref } from './localInpaintBrowser'
import { blobToDataUrl } from './imageFiles'

export async function durableImage(url: string, strictLocal = false): Promise<string> {
  if (strictLocal && !editableRasterHref(referenceImageUrl(url))) throw new Error('Not a local pixel asset')
  if (url.startsWith('data:image/')) return url
  const response = await fetch(referenceImageUrl(url), strictLocal ? { redirect:'error',credentials:'omit' } : undefined)
  if (!response.ok) throw new Error('图片下载失败')
  const blob = await response.blob()
  if (!blob.type.startsWith('image/')) throw new Error('引用不是图片')
  return blobToDataUrl(blob)
}
export async function durableRecipe(recipe: RecipeState, keepRemoteReferences = false, strictLocal = false) {
  const next = structuredClone(recipe)
  for (const item of [next.portrait, next.costume, next.pose]) {
    if (item?.source === 'upload') {
      item.原图 = await durableImage(item.原图,strictLocal)
      item.缩略图 = item.原图
      if ('预览图' in item) item.预览图 = item.原图
    }
  }
  for (const image of [...(next.extraImages || []), ...Object.values(next.workflowImages || {})]) {
    if (strictLocal || !keepRemoteReferences || !/^https?:\/\//i.test(image.url)) image.url = await durableImage(image.url,strictLocal)
  }
  return next
}
