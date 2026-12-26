import { frozenLabel } from '@/lib/frozenPose'
import { useQueryClient } from '@tanstack/react-query'
import { Link, useLocation } from '@tanstack/react-router'
import { CopyIcon, DicesIcon, LoaderCircleIcon, PersonStandingIcon, ShirtIcon, SparklesIcon, Trash2Icon, UserRoundIcon, XIcon } from 'lucide-react'
import { toast } from '@/lib/notifications'
import { costumesQuery, portraitsQuery, posesQuery } from '@/api/gallery'
import { poseThumbPath, referenceImageUrl } from '@/lib/recipeImages'
import { workflowIdentity } from '@/lib/comfyWorkflowParameters'
import { Button } from '@/components/ui/button'
import { buildStudioRecipePrompt } from '@/services/aiGenerator'
import { DraftNotice } from '@/components/common/DraftNotice'
import { replaceHairLayer } from '@/lib/hairDesign'
import { styleCardPrompt } from '@/lib/stylePresets'
import { renderReferencePrompt, referenceRoleError } from '@/lib/referenceRoles'
import { characterAnglePlan } from '@/lib/characterAngles'
import { useStudio } from '@/store/studioStore'
import { costumeName, portraitStyle, portraitTitle, poseName, t } from '@/i18n'

export function RecipeDock() {
  const { pathname } = useLocation()
  const { recipe, apiConfig, customPrompt, hydrated, privacyReady, draftLocked, isGenerating, chooseSetting, setPortrait, setCostume, setPose, toggleRecipePoseDepth, clearRecipe, randomizeRecipe } = useStudio()
  const qc = useQueryClient()
  const extraCount = (recipe.extraImages || []).length
  const workflowImages = apiConfig.activeProvider === 'comfyui' && recipe.workflowImagesIdentity === workflowIdentity(apiConfig.comfyuiParams.workflowJson)
    ? Object.entries(recipe.workflowImages || {}) : []
  const setting = !!recipe.portrait?.settingCard
  const count = [recipe.portrait, recipe.costume, recipe.pose].filter(Boolean).length + extraCount + workflowImages.length

  // 在合成台、设置页、指南页隐藏底部悬浮栏，避免与页面内组件重复
  if (pathname.startsWith('/studio') || pathname.startsWith('/settings') || pathname.startsWith('/guide')) {
    return null
  }

  if (!hydrated || !privacyReady || draftLocked) return <DraftNotice />

  const handleRandom = async () => {
    if (recipe.portrait?.settingCard) {
      randomizeRecipe({ poses: (await qc.ensureQueryData(posesQuery)).items })
      return
    }
    const [posesRes, costumes, portraits] = await Promise.all([
      qc.ensureQueryData(posesQuery),
      qc.ensureQueryData(costumesQuery),
      qc.ensureQueryData(portraitsQuery),
    ])
    randomizeRecipe({
      poses: posesRes.items,
      costumes,
      portraits,
    })
  }

  const handleCopyPrompt = async () => {
    const comfy = apiConfig.activeProvider === 'comfyui'
    const omit = comfy && apiConfig.comfyuiParams.inputMode === 't2i'
    const reserved = comfy ? characterAnglePlan(apiConfig,recipe,window.location.origin).contract.reserved : []
    const visible = workflowImages.filter(([id])=>!reserved.includes(id)).map(([,image])=>image)
    const raw = customPrompt ?? (recipe.editBranch || omit ? '' : buildStudioRecipePrompt(recipe, apiConfig, visible))
    const outgoing = styleCardPrompt(replaceHairLayer(raw, recipe, apiConfig), apiConfig.stylePreset, apiConfig.styleCardNote, customPrompt!==null)
    if (!outgoing.trim()) { toast.info(t('没有可复制的提示词。')); return }
    const { text, problems } = renderReferencePrompt(apiConfig, recipe, outgoing)
    if (problems.length) { toast.error(referenceRoleError(problems[0])); return }
    try { await navigator.clipboard.writeText(text); toast.success(t('已复制提示词')) }
    catch { toast.error(t('无法复制，请手动选中提示词后复制。')) }
  }

  return (
    <div className="sticky bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-30 mx-auto mt-4 w-full max-w-5xl [@media(max-height:30rem)]:static">
      <div className="flex flex-col gap-2 rounded-2xl border border-border/80 bg-card/95 p-2 shadow-lg backdrop-blur-md @3xl/main:flex-row @3xl/main:items-center @3xl/main:justify-between sm:px-3.5 sm:py-2.5">
        <div className={`grid min-w-0 max-w-full flex-1 gap-1.5 sm:gap-2 ${setting ? 'grid-cols-2' : 'grid-cols-3'}`}>
          {/* Slot 1: Portrait */}
          <div className="relative flex min-w-0 flex-col items-start gap-1.5 rounded-xl bg-muted/80 p-1.5 @md/main:flex-row @md/main:items-center sm:gap-2 sm:p-2">
            {recipe.portrait ? (
              <>
                <img
                  src={referenceImageUrl(recipe.portrait.缩略图)}
                  alt={portraitTitle(recipe.portrait)}
                  className="h-8 w-7 shrink-0 rounded-md object-cover sm:h-10 sm:w-8"
                />
                <div className="min-w-0 max-w-full flex-1">
                  <div className="truncate text-[11px] font-medium sm:text-xs">{setting ? t('角色设定卡') : portraitStyle(recipe.portrait)}</div>
                </div>
                <button
                  type="button"
                  aria-label={setting ? t('返回自由组合') : t('清除人像参考图')}
                  onClick={() => setting ? void chooseSetting(null).catch(err=>toast.error(t(err.message))) : setPortrait(null)}
                  className="absolute top-1 right-1 shrink-0 rounded-full p-0.5 text-muted-foreground hover:text-foreground @md/main:static"
                >
                  <XIcon className="size-3" />
                </button>
              </>
            ) : (
              <Link to="/portraits" className="flex min-w-0 max-w-full flex-1 items-center gap-1.5 text-muted-foreground hover:text-foreground">
                <div className="flex h-8 w-7 shrink-0 items-center justify-center rounded-md bg-background/80 sm:h-10 sm:w-8">
                  <UserRoundIcon className="size-3.5" />
                </div>
                <span className="truncate text-[11px] sm:text-xs">{t('人像')}</span>
              </Link>
            )}
          </div>

          {/* Slot 2: Costume */}
          {!setting && <div className="relative flex min-w-0 flex-col items-start gap-1.5 rounded-xl bg-muted/80 p-1.5 @md/main:flex-row @md/main:items-center sm:gap-2 sm:p-2">
            {recipe.costume ? (
              <>
                <img
                  src={referenceImageUrl(recipe.costume.缩略图)}
                  alt={costumeName(recipe.costume)}
                  className="h-8 w-7 shrink-0 rounded-md object-cover sm:h-10 sm:w-8"
                />
                <div className="min-w-0 max-w-full flex-1">
                  <div className="truncate text-[11px] font-medium sm:text-xs">{costumeName(recipe.costume)}</div>
                </div>
                <button
                  type="button"
                  aria-label={t('清除服装参考图')}
                  onClick={() => setCostume(null)}
                  className="absolute top-1 right-1 shrink-0 rounded-full p-0.5 text-muted-foreground hover:text-foreground @md/main:static"
                >
                  <XIcon className="size-3" />
                </button>
              </>
            ) : (
              <Link to="/costumes" className="flex min-w-0 max-w-full flex-1 items-center gap-1.5 text-muted-foreground hover:text-foreground">
                <div className="flex h-8 w-7 shrink-0 items-center justify-center rounded-md bg-background/80 sm:h-10 sm:w-8">
                  <ShirtIcon className="size-3.5" />
                </div>
                <span className="truncate text-[11px] sm:text-xs">{t('服装')}</span>
              </Link>
            )}
          </div>}

          {/* Slot 3: Pose */}
          <div className="relative flex min-w-0 flex-col items-start gap-1.5 rounded-xl bg-muted/80 p-1.5 @md/main:flex-row @md/main:items-center sm:gap-2 sm:p-2">
            {recipe.pose ? (
              <>
                <img
                  src={referenceImageUrl(poseThumbPath(recipe.pose))}
                  alt={poseName(recipe.pose)}
                  className="h-8 w-7 shrink-0 rounded-md object-cover sm:h-10 sm:w-8"
                />
                <div className="min-w-0 max-w-full flex-1">
                  <div className="truncate text-[11px] font-medium sm:text-xs" title={poseName(recipe.pose)}>{poseName(recipe.pose)}</div>
                  {recipe.pose.pose3dOutput && <span className="text-[10px] text-muted-foreground">{t(frozenLabel(recipe.pose))}</span>}
                  {recipe.pose.source !== 'upload' && (
                    <button
                      type="button"
                      onClick={toggleRecipePoseDepth}
                      className="mt-0.5 inline-flex items-center gap-1 rounded bg-background/80 px-1 py-0.5 text-[10px] leading-none text-muted-foreground hover:text-foreground"
                    >
                      <span className={!recipe.pose.useDepth ? 'font-semibold text-foreground' : ''}>{t('白模')}</span>
                      <span>/</span>
                      <span className={recipe.pose.useDepth ? 'font-semibold text-primary' : ''}>{t('深度')}</span>
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  aria-label={t('清除姿势参考图')}
                  onClick={() => setPose(null)}
                  className="absolute top-1 right-1 shrink-0 rounded-full p-0.5 text-muted-foreground hover:text-foreground @md/main:static"
                >
                  <XIcon className="size-3" />
                </button>
              </>
            ) : (
              <Link to="/poses" className="flex min-w-0 max-w-full flex-1 items-center gap-1.5 text-muted-foreground hover:text-foreground">
                <div className="flex h-8 w-7 shrink-0 items-center justify-center rounded-md bg-background/80 sm:h-10 sm:w-8">
                  <PersonStandingIcon className="size-3.5" />
                </div>
                <span className="truncate text-[11px] sm:text-xs">{t('姿势')}</span>
              </Link>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-1.5">
          <Button variant="outline" size="sm" className="h-8 px-2.5 text-xs" onClick={handleRandom}>
            <DicesIcon className="size-3.5" />
            {setting ? t('随机换姿势') : t('随机')}
          </Button>
          {count > 0 && (
            <>
              <Button variant="outline" size="sm" className="h-8 px-2.5 text-xs" aria-label={t('复制提示词')} onClick={handleCopyPrompt}>
                <CopyIcon className="size-3.5" />
                <span className="hidden md:inline">{t('复制词')}</span>
              </Button>
              <Button variant="ghost" size="icon" className="size-8" aria-label={t('清空参考图')} onClick={clearRecipe}>
                <Trash2Icon className="size-3.5" />
              </Button>
            </>
          )}
          <Button size="sm" className="h-8 px-3 text-xs" asChild>
            <Link to="/studio">
              {isGenerating ? (
                <>
                  <LoaderCircleIcon className="size-3.5 animate-spin" />
                  {t('生成中…')}
                </>
              ) : (
                <>
                  <SparklesIcon className="size-3.5" />
                  {t('合成 ({count})', { count })}
                </>
              )}
            </Link>
          </Button>
        </div>
      </div>
    </div>
  )
}
