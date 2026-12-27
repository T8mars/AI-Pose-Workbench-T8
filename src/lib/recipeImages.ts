import maintainedAssets from '@/api/maintainedAssets.json'
import type { CostumeItem, PortraitItem, PoseItem, RecipeState } from '@/types/gallery'

// Recipe snapshots can outlive a build; use the current catalog format.
const editorialLinePaths = new Map(
  maintainedAssets.pose.map(({ 原图 }) => 原图)
    .filter(path => /^assets\/system-poses\/img\/t8_editorial_[^/]+\.(?:png|webp)$/.test(path))
    .map(path => [path.slice(0, path.lastIndexOf('.')), path] as const),
)

function currentEditorialLinePath(src: string): string {
  if (!/^\/?assets\/system-poses\/img\/t8_editorial_[^/]+\.(?:png|webp)$/.test(src)) return src
  const path = editorialLinePaths.get(src.replace(/^\//, '').replace(/\.[^.]+$/, ''))
  return path ? (src.startsWith('/') ? '/' : '') + path : src
}

export function referenceImageUrl(src: string): string {
  const path = currentEditorialLinePath(src)
  return /^(data:|blob:|https?:\/\/|\/)/i.test(path) ? path : '/' + path
}

// The same depth layout applies to the synced gallery and the shipped first-party gallery.
function depthVariant(raw: string, kind: 'img' | 'thumbs'): string {
  const clean = raw.replace(/^\/+/, '')
  const systemPrefix = 'assets/system-poses/'
  const prefix = (clean.startsWith(systemPrefix) ? systemPrefix : '') + kind + '/'
  if (!clean.startsWith(prefix) || clean.startsWith(prefix + 'depth/')) return raw
  return prefix + 'depth/' + clean.slice(prefix.length).replace(/\.(jpe?g|png)$/i, '.webp')
}

export function poseThumbPath(pose: PoseItem, useDepth = Boolean(pose.useDepth)): string {
  const raw = pose.缩略图
  return pose.source === 'upload' || !useDepth ? raw : depthVariant(raw, 'thumbs')
}

export function poseImagePath(pose: PoseItem, useDepth = Boolean(pose.useDepth)): string {
  const raw = pose.原图 || pose.缩略图
  if (pose.source === 'upload') return raw
  return useDepth ? depthVariant(raw, 'img') : currentEditorialLinePath(raw)
}

export function validDepthPath(pose: PoseItem) {
  if (pose.source === 'upload' || !pose.useDepth) return true
  const depth = poseImagePath(pose)
  return /^\/?(?:assets\/system-poses\/)?img\/depth\/(?!.*\.\.)[^?#:\\]+\.(?:png|webp|jpe?g)$/i.test(depth)
}

export function uploadedReferences(name: string, url: string, width: number, height: number, bytes: number) {
  const base = { id: crypto.randomUUID(), source: 'upload' as const, 原图: url, 缩略图: url, 检索: name }
  const portrait: PortraitItem = {
    ...base, 分区: '上传', 发长: '', 发型名称: name, 标题: name,
    宽: width, 高: height, 字节数: bytes, 精选: false, 热门: false,
  }
  const costume: CostumeItem = {
    ...base, 分类: '上传', 服装名称: name, 标签: [], 关键词: '', 预览图: url,
  }
  const pose: PoseItem = {
    ...base, 体系: '上传', 姿势编号: '', 分类: '上传', 姿势名称: name, 角度: '',
  }
  return { portrait, costume, pose }
}

export const CUSTOM_REFERENCE_SECTIONS = { portrait: '自定义脸谱', costume: '自定义服装', pose: '自定义姿势' } as const
export type ReferenceItems = ReturnType<typeof uploadedReferences>
export type ReferenceKind = keyof ReferenceItems

export function customReference<K extends ReferenceKind>(kind: K, name: string, url: string, width: number, height: number, bytes: number): ReferenceItems[K] {
  const items = uploadedReferences(name, url, width, height, bytes)
  items.portrait.分区 = CUSTOM_REFERENCE_SECTIONS.portrait
  items.costume.分类 = CUSTOM_REFERENCE_SECTIONS.costume
  items.pose.体系 = items.pose.分类 = CUSTOM_REFERENCE_SECTIONS.pose
  return items[kind]
}

export function recipeBackup(recipe: RecipeState): RecipeState {
  return {
    portrait: recipe.portrait?.source === 'upload' ? null : recipe.portrait,
    costume: recipe.costume?.source === 'upload' ? null : recipe.costume,
    pose: recipe.pose?.source === 'upload' ? null : recipe.pose,
    extraImages: [],
    workflowImages: {},
  }
}
