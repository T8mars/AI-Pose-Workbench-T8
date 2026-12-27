import { useNavigate } from '@tanstack/react-router'
import { ArrowUpRightIcon } from 'lucide-react'
import { useState } from 'react'
import { ProjectShelfDialogs } from '@/components/history/ProjectShelfDialogs'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { t } from '@/i18n'
import { editableRasterHref } from '@/lib/localInpaintBrowser'
import { outputIsPrivate } from '@/lib/manualPrivacy'
import { readPrivacyMarks } from '@/store/useManualPrivacy'
import { canRestoreSurveyRecipe,supportsContinuation, type ContinueMode } from '@/lib/photoSurvey'
import { modeName, surveyText as label } from '@/lib/photoSurveyLabels'
import { toast } from '@/lib/notifications'
import { useStudio } from '@/store/studioStore'
import type { GenerationHistoryItem } from '@/types/gallery'
import { EditBranchButton } from './EditBranchButton'
import { LocalInpaintButton } from './LocalInpaintButton'

const MODES: ContinueMode[] = ['repeat', 'pose', 'costume', 'scene']

export function PhotoSurveyContinue({ item }: { item: GenerationHistoryItem }) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [project, setProject] = useState(false)
  const [mode, setMode] = useState<ContinueMode>()
  const [error, setError] = useState('')
  const { restoreHistoryDraft, privacyReady } = useStudio()
  const navigate = useNavigate()
  const title = label('选这张续创', 'Continue from this', 'สร้างต่อจากรูปนี้')
  const privateNotice = label('私密成片不进入写真导演，当前草稿不变。', 'Private photos cannot enter Photo Director. Your draft is unchanged.',
    'รูปส่วนตัวใช้กับโหมดกำกับภาพไม่ได้ แบบร่างยังเหมือนเดิม')

  async function restore(selected: ContinueMode) {
    if (busy || !privacyReady) return
    setBusy(true)
    setError('')
    try {
      if (outputIsPrivate(item, await readPrivacyMarks())) {
        setError(privateNotice)
        return
      }
      await restoreHistoryDraft(item,selected)
      toast.success(t('已恢复整套草稿，未提交生成'))
      await navigate({ to: '/studio' })
    } catch (e) {
      setError(t(e instanceof Error ? e.message : '配方保存失败，请检查浏览器存储空间'))
    } finally { setBusy(false) }
  }

  return <Dialog open={open} onOpenChange={next => {
    if (busy) return
    setOpen(next)
    setError('')
    setMode(undefined)
  }}>
    <DialogTrigger asChild><Button size="sm"><ArrowUpRightIcon />{title}</Button></DialogTrigger>
    {open && <DialogContent className="max-h-[92dvh] gap-4 overflow-y-auto sm:max-w-xl">
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{label('保留原图，只打开草稿。生成、上传和公开发布都需要另行操作。',
          'The original stays unchanged. Generation, uploads and publication are separate actions.',
          'เก็บรูปเดิมไว้และเปิดเฉพาะแบบร่าง การสร้าง อัปโหลด และเผยแพร่ต้องทำแยกกัน')}</DialogDescription>
      </DialogHeader>
      <div className="flex min-w-0 items-center gap-3">
        {editableRasterHref(item.imageUrl) && <img className="size-20 shrink-0 rounded bg-muted object-contain" src={item.imageUrl} alt="" />}
        <div className="min-w-0 space-y-1">
          <p className="wrap-anywhere font-medium">{item.recipeSummary}</p>
          <p className="wrap-anywhere text-xs text-muted-foreground">{item.provider} · {item.model} · {new Date(item.createdAt).toLocaleString()}</p>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => setProject(true)}>{t('加入项目')}</Button>
        </div>
      </div>
      {project && <ProjectShelfDialogs request={{ mode: 'add', historyId: item.id }} onClose={() => setProject(false)} />}
      <div className="min-w-0 space-y-2 border-t pt-3">
        <p className="font-medium">{label('沿用原配方', 'Use original recipe', 'ใช้สูตรเดิม')}</p>
        {outputIsPrivate(item) ? <p className="text-xs text-muted-foreground">{privateNotice}</p> : canRestoreSurveyRecipe(item) ? <>
          <div className="grid grid-cols-2 gap-2">
            {MODES.filter(value=>item.snapshot&&supportsContinuation(item.snapshot.recipe,value)).map(value => <Button key={value} size="sm" variant={mode === value ? 'default' : 'outline'} aria-pressed={mode === value}
              disabled={busy} onClick={() => { setMode(value); setError('') }}>{modeName(value)}</Button>)}
          </div>
          {item.snapshot?.recipe.portrait?.settingCard&&<p className="text-xs text-muted-foreground">{t('设定卡已包含整套服装，续创不会套用自由组合的衣服。')}</p>}
          {mode && <div className="space-y-2 rounded-md border bg-muted/50 p-3">
            <p className="text-xs">{t('将替换当前参考图、提示词、渠道、模型和生图参数；不会改变密钥或提交生成。')}</p>
            <p className="line-clamp-3 whitespace-pre-wrap wrap-anywhere text-xs text-muted-foreground">{item.snapshot?.prompt || t('空提示词')}</p>
            <Button size="sm" disabled={!privacyReady || busy} onClick={() => void restore(mode)}>
              {busy ? t('正在保存…') : label('确认打开草稿', 'Open draft', 'ยืนยันเปิดแบบร่าง')} · {modeName(mode)}
            </Button>
          </div>}
        </> : <p className="text-xs text-muted-foreground">{label(
          '整套续创需要真真 AI 或 RunningHub 的普通生成快照和本机参考图。旧成片可直接编辑。',
          'To repeat a recipe, use a standard Zhenzhen AI or RunningHub snapshot with local references. Older results can still be edited.',
          'ต้องมีข้อมูลการสร้างทั่วไปของ Zhenzhen AI หรือ RunningHub และรูปอ้างอิงในเครื่อง รูปเก่ายังแก้ไขได้')}</p>}
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      </div>
      <fieldset className="min-w-0 space-y-2 border-t pt-3" disabled={busy}>
        <p className="font-medium">{label('用成图做修改', 'Edit the rendered image', 'แก้ไขจากภาพที่สร้างแล้ว')}</p>
        <div className="flex flex-wrap gap-2"><EditBranchButton item={item} /><LocalInpaintButton item={item} /></div>
      </fieldset>
    </DialogContent>}
  </Dialog>
}
