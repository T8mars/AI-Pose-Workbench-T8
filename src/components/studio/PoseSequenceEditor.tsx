import { frozenLabel } from '@/lib/frozenPose'
import { ArrowDownIcon, ArrowUpIcon, PlusIcon, Trash2Icon } from 'lucide-react'
import { isNsfwPose } from '@/api/gallery'
import { Button } from '@/components/ui/button'
import { poseName, t, term } from '@/i18n'
import { poseThumbPath, referenceImageUrl } from '@/lib/recipeImages'
import { MAX_POSE_SEQUENCE, MIN_POSE_SEQUENCE, movePoseSequence, poseSequenceMode, type PoseSequenceRow } from '@/lib/poseSequence'

export function PoseSequenceEditor({ rows, onChange, onPick, locked, safeMode }: {
  rows: PoseSequenceRow[]
  onChange: (rows: PoseSequenceRow[]) => void
  onPick: () => void
  locked: boolean
  safeMode: boolean
}) {
  return <section className="grid gap-2" aria-label={t('指定姿势队列')}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-xs text-muted-foreground">{t('固定人像、服装及参数，只按下方顺序更换姿势。已选 {n} / {max} 项。', { n: rows.length, max: MAX_POSE_SEQUENCE })}</p>
      <Button type="button" variant="outline" size="sm" onClick={onPick} disabled={locked || rows.length >= MAX_POSE_SEQUENCE}>
        <PlusIcon />{t('从图库加入姿势')}
      </Button>
    </div>
    {rows.length < MIN_POSE_SEQUENCE && <p className="text-xs text-muted-foreground">{t('请先选好人像、服装，并加入至少 3 个姿势。')}</p>}
    {rows.length > 0 && <ol className="grid gap-1">
      {rows.map(({ id, pose }, index) => {
        const restricted = safeMode && isNsfwPose(pose)
        const changeMode = () => onChange(rows.map(row => row.id === id ? { ...row, pose: { ...pose, useDepth: !poseSequenceMode(pose) } } : row))
        return <li key={id} className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-2 rounded-md border p-2 text-xs sm:flex">
          <span className="flex items-center gap-2">
            <span className="w-4 text-muted-foreground">{index + 1}</span>
            {!restricted && <img src={referenceImageUrl(poseThumbPath(pose, poseSequenceMode(pose)))} alt="" loading="lazy" className="size-9 rounded object-contain" />}
          </span>
          <span className="min-w-0 flex-1 truncate">{restricted ? t('此轮素材在安全模式下隐藏。')
            : [pose.姿势编号 || pose.id, poseName(pose), term(pose.角度)].filter(Boolean).join(' · ')}</span>
          <div className="col-span-2 flex shrink-0 flex-wrap items-center gap-1">
            {!restricted && pose.pose3dOutput && <span className="px-2 text-muted-foreground">{t(frozenLabel(pose))}</span>}
            {!restricted && !pose.pose3dOutput && <Button type="button" variant="outline" size="sm" disabled={locked || pose.source === 'upload'} onClick={changeMode}>
              {t(pose.source === 'upload' ? '原图' : poseSequenceMode(pose) ? '深度图' : '素体白模')}
            </Button>}
            <Button type="button" variant="ghost" size="icon-sm" disabled={locked || !index} onClick={() => onChange(movePoseSequence(rows, index, -1))}
              aria-label={t('上移第 {n} 轮', { n: index + 1 })}><ArrowUpIcon /></Button>
            <Button type="button" variant="ghost" size="icon-sm" disabled={locked || index === rows.length - 1} onClick={() => onChange(movePoseSequence(rows, index, 1))}
              aria-label={t('下移第 {n} 轮', { n: index + 1 })}><ArrowDownIcon /></Button>
            <Button type="button" variant="ghost" size="icon-sm" disabled={locked} onClick={() => onChange(rows.filter(row => row.id !== id))}
              aria-label={t('移除第 {n} 轮', { n: index + 1 })}><Trash2Icon /></Button>
          </div>
        </li>
      })}
    </ol>}
  </section>
}
