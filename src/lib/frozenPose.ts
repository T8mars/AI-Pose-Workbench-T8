import type { PoseItem } from '@/types/gallery'

/** A frozen 3D bitmap is not a switchable catalog line/depth pair. No scene identifier crosses a migration boundary. */
export type FrozenKind = NonNullable<PoseItem['pose3dOutput']>
const labels = { model: '3D 灰模', depth: '3D 深度图', skeleton: '3D 骨架' } as const
const angles = ['当前机位','正面','俯视','仰视','侧面','斜侧']
export function frozenKind(value: unknown): FrozenKind | undefined {
  return value==='model'||value==='depth'||value==='skeleton' ? value : undefined
}
export function frozenLabel(item: Pick<PoseItem,'pose3dOutput'>): string {
  const key = frozenKind(item.pose3dOutput)
  return key ? labels[key] : ''
}
export function readFrozen(value: unknown): { kind:FrozenKind; angle?:string } | undefined {
  if (!value || typeof value!=='object') return undefined
  const item=value as Record<string,unknown>, kind=frozenKind(item.kind)
  if (!kind) return undefined
  const angle=typeof item.angle==='string' && angles.includes(item.angle) ? item.angle : undefined
  return angle ? {kind,angle} : {kind}
}
export function frozenMetadata(item: PoseItem) { return readFrozen({kind:item.pose3dOutput,angle:item.角度}) }
