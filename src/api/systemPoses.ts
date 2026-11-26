import type { PoseItem } from '@/types/gallery'

const root = 'assets/system-poses'
const stepTurnAngles = [
  ['front', '正面'],
  ['high', '俯视'],
  ['low', '仰视'],
  ['side', '侧面'],
  ['diag', '斜侧'],
] as const

// First-party entries ship with the application, independently of the upstream source directory.
export const systemPoses: readonly PoseItem[] = stepTurnAngles.map(([view, angle]) => {
  const id = 't8_step_turn_P080_' + view
  return {
    id,
    catalogAddedOn: '2026-11-26',
    体系: '全身单人・标准系',
    姿势编号: 'P080',
    分类: '站姿',
    姿势名称: '踏台回望',
    角度: angle,
    缩略图: root + '/thumbs/' + id + '.jpg',
    原图: root + '/img/' + id + '.png',
    检索: id + ' 全身单人・标准系 站姿 踏台回望 上台阶 踏步 回头 ' + angle,
  }
})
