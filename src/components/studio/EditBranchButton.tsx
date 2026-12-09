import { useId, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { GitBranchIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { branchComfyInputs, editBranchAvailableConfig } from '@/lib/editBranch'
import { toast } from '@/lib/notifications'
import { t } from '@/i18n'
import { useStudio } from '@/store/studioStore'
import { PROVIDER_META } from '@/services/aiGenerator'
import type { GenerationHistoryItem } from '@/types/gallery'

export function EditBranchButton({ item, compact = false }: { item: GenerationHistoryItem; compact?: boolean }) {
  const { apiConfig, hydrated, startEditBranch } = useStudio()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [reuseSettings, setReuse] = useState(false)
  const [keepReferences, setKeep] = useState(false)
  const [node, setNode] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const nodeInputId = useId()
  const projected = editBranchAvailableConfig(item, apiConfig, reuseSettings)
  const comfy = projected.activeProvider === 'comfyui'
  const choices = comfy ? branchComfyInputs(projected) : []
  const chosen = choices.some(input => input.nodeId === node) ? node : choices.length === 1 ? choices[0].nodeId : ''
  const unsupported = projected.activeProvider === 'pixai'
  const label = t('基于这张继续编辑')
  async function start() {
    if (!hydrated || pending) return
    setPending(true)
    setError('')
    try {
      await startEditBranch(item.id, { reuseSettings, keepReferences, comfyNodeId: chosen })
      setOpen(false)
      toast.success(t('已创建编辑分支，未提交生成。'))
      void navigate({ to: '/studio' })
    } catch (failure) {
      setError(failure instanceof Error ? t(failure.message) : t('无法创建编辑分支。'))
    } finally { setPending(false) }
  }

  return <Dialog open={open} onOpenChange={value => {
    if (pending) return
    setOpen(value)
    if (value) { setError(''); setNode(''); setReuse(false); setKeep(false) }
  }}>
    <DialogTrigger asChild>
      <Button type="button" size={compact ? 'icon-sm' : 'sm'} variant="outline" disabled={!hydrated} aria-label={label} title={label}>
        <GitBranchIcon />{!compact && label}
      </Button>
    </DialogTrigger>
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{label}</DialogTitle>
        <DialogDescription>{t('原成片和生成记录不变。创建后只打开编辑草稿，不会提交任务。')}</DialogDescription>
      </DialogHeader>
      {item.snapshot && <div className="space-y-3 text-sm">
        <label className="flex items-start gap-2"><input type="checkbox" checked={reuseSettings} onChange={event => { setReuse(event.target.checked); setNode('') }} />{t('沿用原成片的渠道和生成参数（不替换连接设置）')}</label>
        <label className="flex items-start gap-2"><input type="checkbox" checked={keepReferences} onChange={event => setKeep(event.target.checked)} />{t('同时保留原配方中的参考图')}</label>
      </div>}
      <p className="text-sm text-muted-foreground">{t('编辑渠道：{name}', { name: t(PROVIDER_META[projected.activeProvider].name) })}</p>
      {comfy && choices.length > 0 && <div className="space-y-1 text-sm">
        <label htmlFor={nodeInputId}>{t('成片绑定的 ComfyUI 图片节点')}</label>
        <select id={nodeInputId} value={chosen} onChange={event => setNode(event.target.value)} className="h-10 w-full rounded-md border bg-background px-2">
          <option value="">{t('请选择图片节点')}</option>
          {choices.map(input => <option value={input.nodeId} key={input.nodeId}>{input.label} · #{input.nodeId}</option>)}
        </select>
      </div>}
      {(unsupported || comfy && !choices.length) && <p role="status" className="text-sm text-destructive">{t('请先选择支持图像编辑的渠道，或导入含图片节点的 ComfyUI 工作流。')}</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" disabled={pending} onClick={() => setOpen(false)}>{t('取消')}</Button>
        <Button type="button" disabled={pending || unsupported || comfy && !chosen} onClick={() => void start()}>{t('创建编辑分支')}</Button>
      </div>
    </DialogContent>
  </Dialog>
}
