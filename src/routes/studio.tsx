import { purposeLabels } from '@/lib/requestReferences'
import { purposes, purposeIssue, purposeLines, purposeSupported, syncPurpose } from '@/lib/extraPurpose'
import { SerialPermit } from '@/components/studio/SerialPermit'
import { newSubmissionLimit } from '@/lib/seedanceBatch'
import { CharacterLibraryButton } from '@/components/studio/CharacterLibrary'
import { HairDesigner } from '@/components/studio/HairDesigner'
import { replaceHairLayer } from '@/lib/hairDesign'
import { DraftNotice } from '@/components/common/DraftNotice'
import { PoseIdentityGuard } from '@/components/studio/PoseIdentityGuard'
import { PhotoDirector, SlotLock } from '@/components/studio/PhotoDirector'
import { ComfyTrialPanel } from '@/components/studio/ComfyTrialPanel'
import { frozenLabel } from '@/lib/frozenPose'
import { Pose3DEntry } from '@/components/studio/Pose3DEditor'
import { graphContainsCredentials } from '@/lib/comfyWorkflowProfiles'
import { ComfyProfileShelf } from '@/components/studio/ComfyProfileShelf'
import { NamedDraftShelf } from '@/components/studio/NamedDraftShelf'
import { CreativeCardShelf } from '@/components/studio/CreativeCardShelf'
import { CharacterAnglePanel } from '@/components/studio/CharacterAnglePanel'
import { focusReferenceSlot } from '@/lib/focusReferenceSlot'
import { RunningHubPlanCheck } from '@/components/studio/RunningHubPlanCheck'
import { RunningHubAngleEdit } from '@/components/studio/RunningHubAngleEdit'
import { characterAnglePlan } from '@/lib/characterAngles'
import { styleCardPrompt } from '@/lib/stylePresets'
import { PIXAI_FLASH_MODEL } from '@/services/pixai'
import { isRunningHubProvider, RUNNINGHUB_MASK_MODEL_NAME } from '@/lib/runningHubEndpoints'
import { seedanceReferences } from '@/services/seedance'
import { seedanceModel } from '@/services/seedanceModels'
import { generationPreflight } from '@/lib/generationPreflight'
import { independentReferences, type ReferenceAnchor } from '@/lib/requestReferences'
import { channelReferencePlan, projectReferenceRoles, insertReferenceToken } from '@/lib/referenceRoles'
import { ReferenceGeometry, ReferenceRoleEditor } from '@/components/studio/ReferenceRoleEditor'
import type { ReferenceKind } from '@/lib/recipeImages'
import { ReferenceNumberWarning, RequestReferenceList } from '@/components/studio/RequestReferenceList'
import { SeedanceParameters } from '@/components/studio/SeedanceParameters'
import { SeedanceBatchResults, type BatchLocator } from '@/components/studio/SeedanceBatchResults'
import { QuickPoseAngle } from '@/components/studio/QuickPoseAngle'
import { Redo2Icon, Undo2Icon } from 'lucide-react'
import { ReferenceGalleryPicker } from '@/components/studio/ReferenceGalleryPicker'
import { hasLook, originalLook, checkLook } from '@/lib/reusePose'
import { sameSlot } from '@/lib/referenceTrail'
import { StudioActions } from '@/components/studio/StudioActions'
import { submissionIntent, submissionGate } from '@/lib/submitIntent'
import { batchHasPending, isBatchProvider } from '@/lib/seedanceBatch'
import { RepairRelay } from '@/components/studio/RepairRelay'
import { LocalInpaintButton } from '@/components/studio/LocalInpaintButton'
import { INPAINT_TEMPLATES_ENABLED } from '@/lib/localInpaintTemplates'
import { EditBranchButton } from '@/components/studio/EditBranchButton'
import { GalleryPublishButton } from '@/components/common/GalleryPublishButton'
import { ReferenceComparisonDialog } from '@/components/common/ReferenceComparisonDialog'
import { ImageViewer } from '@/components/common/ImageViewer'
import { useQueryClient } from '@tanstack/react-query'
import { createFileRoute, Link } from '@tanstack/react-router'
import {
  ChevronDownIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  ChevronUpIcon,
  CodeXmlIcon,
  CopyIcon,
  DicesIcon,
  DownloadIcon,
  FileUpIcon,
  ImagePlusIcon,
  HistoryIcon,
  KeyRoundIcon,
  LayoutGridIcon,
  LinkIcon,
  LoaderCircleIcon,
  PersonStandingIcon,
  ScanSearchIcon,
  SearchIcon,
  RotateCcwIcon,
  ShirtIcon,
  SlidersHorizontalIcon,
  SparklesIcon,
  UserRoundIcon,
  XIcon,
} from 'lucide-react'
import { type ChangeEvent, type DragEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { toast } from '@/lib/notifications'
import { costumesQuery, isNsfwCostume, isNsfwPose, portraitsQuery, posesQuery } from '@/api/gallery'
import { Field, Section } from '@/components/common/FormSection'
import { ComfyConnectionStatus } from '@/components/studio/ComfyConnectionStatus'
import { WorkflowParameters } from '@/components/studio/WorkflowParameters'
import { applyWorkflowOverrides, validateReferenceCombinations, workflowIdentity } from '@/lib/comfyWorkflowParameters'
import { PageHeader } from '@/components/common/PageHeader'
import { ProjectResources } from '@/components/common/ProjectResources'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import {
  autoDetectComfyMappings,
  buildStudioRecipePrompt,
  type ComfyCheckResult,
  type ComfyPresetId,
  checkComfyWorkflow,
  COMFYUI_WORKFLOW_TEMPLATES,
  detectComfyUi,
  fileToDataUrl,
  fetchComfyObjectInfo,
  parseComfyWorkflowNodes,
  PROVIDER_META,
  PROVIDER_ORDER,
  stitchRecipeCanvas,
  STYLE_PRESETS,
} from '@/services/aiGenerator'
import { poseImagePath, poseThumbPath, referenceImageUrl, uploadedReferences } from '@/lib/recipeImages'
import { useStudio } from '@/store/studioStore'
import { getGptInputFidelity } from '@/lib/gptImageCapabilities'
import { planSerialRecipes, REFERENCE_SLOTS, SERIAL_ROUNDS, SerialPoolTooSmall, type RandomScope, type ReferenceSlot } from '@/lib/randomRecipe'
import { selectCostumeView } from '@/lib/costumeSources'
import { ManualPrivacyTag } from '@/components/common/ManualPrivacyTag'
import { outputIsPrivate,recipeIsPrivate,isMarked } from '@/lib/manualPrivacy'
import { historyMediaStatus, recipeHasRestrictedReference } from '@/lib/generationPrivacy'
import { PoseSequenceEditor } from '@/components/studio/PoseSequenceEditor'
import { checkPoseList, skippedPose } from '@/lib/poseSkips'
import { planExplicitPoseSequence, PoseSequenceError, validPoseSequenceLength, type PoseSequenceRow } from '@/lib/poseSequence'
import type { PoseItem } from '@/types/gallery'
import type {
  ComfyUiParams,
  DoubaoParams,
  GeminiParams,
  GenerationHistoryItem,
  GptParams,
  ImagePassMode,
  ImageProviderId,
  QwenParams,
  PixAiParams,
} from '@/types/gallery'
import { costumeName, portraitStyle, portraitTitle, poseName, t, term } from '@/i18n'

export const Route = createFileRoute('/studio')({
  validateSearch: (search: Record<string, unknown>): { batch?: string; item?: string } => {
    const id = (value: unknown) => typeof value === 'string' && /^[\w-]{1,128}$/.test(value) ? value : undefined
    return { batch: id(search.batch), item: id(search.item) }
  },
  staticData: { title: 'AI 合成台' },
  component: StudioPage,
})

function StudioPage() {
  const { batch: targetBatch, item: targetItem } = Route.useSearch()
  const {
    hydrated, activeTask, resumeGeneration, comfyProfileCanSubmit, stopTracking, abandonTask, recoverProviderTask, seedanceBatch, customPoses, safeMode, poseDepthMode,
    recipe,privacyReady,privacyMarks,setDraftPrivate,draftLocked,chooseSetting,
    apiConfig,
    history,
    customPrompt,
    setCustomPrompt, canUndoHistoryDraft, undoHistoryDraft,
    previewUrl,
    isGenerating,
    isTrackingSingleTask,
    generatingModel,
    generationProgress,
    generationError,
    startGeneration, maskedGuideReady, reattachMaskedGuide,
    setPortrait,
    setCostume,
    setPose,
    toggleRecipePoseDepth,
    addExtraImage,
    removeExtraImage,
    moveExtraImage,
    updateExtraImageName,updateExtraPurpose,
    updateApiConfig,
    updateProviderConfig,
    updatePixAiParams,
    updateSeedanceParams,
    updateGptParams,
    updateGeminiParams,
    updateQwenParams,
    updateDoubaoParams,
    updateComfyUiParams,
    omitCharacterAngles,
    photoLocks, randomizeRecipe, referenceEdits,
    randomizeSlot,
  } = useStudio()
  const [comparisonResult, setComparisonResult] = useState<GenerationHistoryItem | null>(null)
  const [batchCount, setBatchCount] = useState<number>(1)
  const [openGallerySlot, setOpenGallerySlot] = useState<ReferenceSlot | null>(null)
  const countToken=useRef(crypto.randomUUID())
  const travel=async(redo:boolean)=>{
    const token=countToken.current
    const count=await referenceEdits.travel(redo,token)
    if(count!==undefined && countToken.current===token)setBatchCount(count)
  }
  useEffect(()=>{
    const shortcuts=(e:KeyboardEvent)=>{
      if(e.defaultPrevented || e.isComposing || e.altKey || e.repeat || !(e.ctrlKey||e.metaKey) ||
        e.key.toLowerCase()!=='z' || (e.target as HTMLElement)?.closest?.('input,select,textarea,[contenteditable],[role="textbox"]') ||
        document.querySelector('dialog[open],[role="dialog"],[role="alertdialog"],[role="listbox"],[role="menu"]'))return
      if(!hydrated||draftLocked||!(e.shiftKey?referenceEdits.canRedo:referenceEdits.canUndo))return
      e.preventDefault()
      void travel(e.shiftKey)
    }
    window.addEventListener('keydown',shortcuts)
    return ()=>window.removeEventListener('keydown',shortcuts)
  })
  const [serialCap,setSerialCap]=useState('')
  const [serialMode, setSerialMode] = useState(false)
  const [serialKind, setSerialKind] = useState<'random' | 'fixed'>('random')
  const [poseSequence, setPoseSequence] = useState<PoseSequenceRow[]>([])
  const [sequencePicker, setSequencePicker] = useState(false)
  const [reuse,setReuse]=useState<{item:GenerationHistoryItem;base:Awaited<ReturnType<typeof originalLook>>}>()
  const reuseTicket=useRef(0)
  useLayoutEffect(()=>()=>{reuseTicket.current++},[recipe,openGallerySlot,safeMode,apiConfig,serialMode,privacyMarks])
  const [serialRounds, setSerialRounds] = useState<number>(3)
  const [serialSlots, setSerialSlots] = useState<Record<ReferenceSlot, boolean>>({ portrait: false, costume: false, pose: true })
  const [serialPlanning, setSerialPlanning] = useState(false)
  const locateRef = useRef<BatchLocator>(null)
  const serialPlanningRef = useRef(false)
  const [claimSingle]=useState(()=>submissionGate())
  const slotLabels: Record<ReferenceSlot, string> = { portrait: '人像', costume: '服装', pose: '姿势' }
  const rawPreview = history.find((item) => item.imageUrl === previewUrl)
  const previewHidden = Boolean(safeMode && rawPreview && historyMediaStatus(rawPreview) === 'restricted')
  const displayPreviewUrl = previewHidden ? null : previewUrl
  const previewResult = previewHidden ? undefined : rawPreview
  const qc = useQueryClient()
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const comfyFileInputRef = useRef<HTMLInputElement | null>(null)
  const slotInputRef = useRef<HTMLInputElement | null>(null)
  const uploadSlotRef = useRef<'portrait' | 'costume' | 'pose'>('portrait')
  const [uploadingMain, setUploadingSlot] = useState<string | null>(null)
  const [uploadingExtras, setUploadingExtras] = useState(false)
  const uploadingSlot = uploadingExtras ? 'extra' : uploadingMain
  const [randomizingSlot, setRandomizingSlot] = useState<ReferenceSlot | 'all' | 'angle' | null>(null)
  const [randomScopes, setRandomScopes] = useState<Record<ReferenceSlot, RandomScope>>({ portrait: 'similar', costume: 'similar', pose: 'similar' })
  const costumeViews = recipe.costume?.views?.filter((view) => view.原图 && view.缩略图) || []
  const [showReferenceErrors, setShowReferenceErrors] = useState(false)
  const preflightPanel = useRef<HTMLDivElement>(null)
  const referenceErrorsRef = useRef<HTMLDivElement | null>(null)

  const activeProvider = apiConfig.activeProvider
  // Ignore late FileReader callbacks after switching recipes, channels or pages.
  const readContext = useRef<object | null>(null)
  useLayoutEffect(() => {
    readContext.current = {}
    return () => { readContext.current = null }
  }, [recipe, activeProvider, safeMode, privacyMarks])
  const maskedEdit = recipe.editBranch?.target === 'mask' ? recipe.editBranch : undefined
  const maskedGuideMissing = Boolean(maskedEdit?.guideRequired && !maskedGuideReady)
  const useBatch = !maskedEdit && isBatchProvider(activeProvider)
  const setting = recipe.portrait?.settingCard ? recipe.portrait : null
  const canSerial = !setting && !maskedEdit && isRunningHubProvider(activeProvider)
  const serial = canSerial && serialMode
  const fixedSerial = serial && serialKind === 'fixed'
  const previewRecipe = fixedSerial && poseSequence[0] ? { ...recipe, pose: poseSequence[0].pose } : recipe
  const effectiveRounds = fixedSerial ? poseSequence.length : serialRounds
  const maxNew=newSubmissionLimit(serialCap)
  const serialReady = !serial || (maxNew!==null && !activeTask && (fixedSerial
    ? !!recipe.portrait && !!recipe.costume && validPoseSequenceLength(poseSequence.length)
    : REFERENCE_SLOTS.some(slot => serialSlots[slot]) && REFERENCE_SLOTS.every(slot => !serialSlots[slot] || Boolean(recipe[slot]))))
  const legacyRunningHub = isRunningHubProvider(activeTask?.task?.provider ?? activeTask?.provider)
  const hasQueuedBatch = seedanceBatch.batches.some(batchHasPending)
  const showBatch = (!activeTask || legacyRunningHub) && (useBatch || hasQueuedBatch) && (seedanceBatch.batches.length > 0 || seedanceBatch.error)
  const savingBatch = useBatch && seedanceBatch.enqueueing
  const providerMeta = PROVIDER_META[activeProvider]
  const providerCfg = apiConfig.providers[activeProvider]
  const seedance = activeProvider === 'seedance' ? seedanceModel(providerCfg.model) : undefined
  const gptCfg = apiConfig.providers.gpt
  const gptModel = gptCfg.model === 'custom' ? gptCfg.customModel.trim() : gptCfg.model
  const supportsInputFidelity = Boolean(getGptInputFidelity(gptModel, 'high') || getGptInputFidelity(gptModel, 'low'))

  const anglePlan=characterAnglePlan(apiConfig,recipe,typeof window==='undefined'?'':window.location.origin)
  const activeWorkflowImages = activeProvider === 'comfyui' && recipe.workflowImagesIdentity === workflowIdentity(apiConfig.comfyuiParams.workflowJson)
    ? Object.entries(recipe.workflowImages || {}).filter(([id])=>!anglePlan.contract.reserved.includes(id)).map(([,image])=>image) : []
  const comfyTextOnly = activeProvider === 'comfyui' && apiConfig.comfyuiParams.inputMode === 't2i'
  const defaultPrompt = (recipe.editBranch || comfyTextOnly || (seedance?.minRefs === 0 && !seedanceReferences(recipe).length))
    ? ''
    : buildStudioRecipePrompt(recipe, apiConfig, activeWorkflowImages)
  const prompt = customPrompt ?? (fixedSerial && previewRecipe !== recipe ? buildStudioRecipePrompt(previewRecipe, apiConfig) : defaultPrompt)
  const withStyle = (text:string) => styleCardPrompt(text,apiConfig.stylePreset,apiConfig.styleCardNote,customPrompt!==null)
  const hairPrompt = replaceHairLayer(prompt, previewRecipe, apiConfig)
  const outgoingPrompt = withStyle(hairPrompt)
  const promptInput = useRef<HTMLTextAreaElement>(null)
  const pendingInsertion = useRef<{text:string;caret:number} | null>(null)
  // Apply the caret with the matching controlled value, before the user can
  // move it again. A delayed animation frame can steal a subsequent edit.
  useLayoutEffect(() => {
    const pending = pendingInsertion.current
    if (!pending) return
    pendingInsertion.current = null
    const input = promptInput.current
    if (!input || input.value !== pending.text) return
    input.focus()
    input.setSelectionRange(pending.caret, pending.caret)
  })
  function updateEditorText(text: string) {
    const anchor = validAnchor ?? currentReferenceAnchor
    setPromptAnchor(anchor ? { ...anchor, text } : undefined)
    setCustomPrompt(text)
  }
  function insertReferenceRole(role: ReferenceKind) {
    const input = promptInput.current
    const start = Math.min(input?.selectionStart ?? prompt.length, prompt.length)
    const end = Math.min(input?.selectionEnd ?? start, prompt.length)
    const insertion = insertReferenceToken(prompt, role, start, end)
    pendingInsertion.current = insertion
    updateEditorText(insertion.text)
  }
  const [promptAnchor, setPromptAnchor] = useState<(ReferenceAnchor & { text: string }) | undefined>()
  const [recoveryTaskId, setRecoveryTaskId] = useState('')
  const [showAdvanced, setShowAdvanced] = useState(false)
  const [extraUrlInput, setExtraUrlInput] = useState('')
  const [showUrlInput, setShowUrlInput] = useState(false)
  const [stitchModalUrl, setStitchModalUrl] = useState<string | null>(null)
  const [zoomImageUrl, setZoomImageUrl] = useState<string | null>(null)
  const [showComfyJsonModal, setShowComfyJsonModal] = useState(false)
  const [isDragging, setIsDragging] = useState(false)
  const [comfyCheck, setComfyCheck] = useState<(ComfyCheckResult & { info?: string }) | null>(null)
  const [checkingComfy, setCheckingComfy] = useState(false)

  const parsedComfyNodes = useMemo(
    () => parseComfyWorkflowNodes(apiConfig.comfyuiParams.workflowJson),
    [apiConfig.comfyuiParams.workflowJson]
  )

  const handleSelectComfyPreset = (preset: ComfyUiParams['workflowPreset']) => {
    setComfyCheck(null)
    if (preset === 'custom') {
      updateComfyUiParams({ workflowPreset: 'custom' })
      return
    }
    const tpl = COMFYUI_WORKFLOW_TEMPLATES[preset]
    updateComfyUiParams({
      workflowPreset: preset,
      profileId: undefined,
      profileLocalOnly: undefined,
      inputMode: 'i2i',
      workflowJson: JSON.stringify(tpl.workflow, null, 2),
      ...tpl.defaults,
    })
    toast.success(t('已切换为：{label}', { label: t(tpl.label) }))
  }

  // 自动识别 ComfyUI 地址 + 检测工作流所需节点/模型是否在本机存在
  const handleCheckComfy = async () => {
    setCheckingComfy(true)
    setComfyCheck(null)
    try {
      if (apiConfig.comfyuiParams.profileLocalOnly) {
        toast.error(t('请在本地工作流配置中检查此受保护配方。'));return
      }
      const cfg = apiConfig.providers.comfyui
      const found = await detectComfyUi(cfg.baseUrl, cfg.apiKey)
      if (!found) {
        setComfyCheck({
          ok: false,
          errors: [
            t('未找到可用的 ComfyUI 服务（已尝试：{url}、127.0.0.1:8000、127.0.0.1:8188）。请确认 ComfyUI 已启动，并检查跨域 (CORS) 设置。', { url: cfg.baseUrl || t('默认地址') }),
          ],
          warnings: [],
          fixes: [],
        })
        return
      }
      if (found.baseUrl !== cfg.baseUrl.trim().replace(/\/+$/, '')) {
        updateProviderConfig('comfyui', { baseUrl: found.baseUrl })
        toast.success(t('已自动识别 ComfyUI 地址：{url}', { url: found.baseUrl }))
      }
      const cp = apiConfig.comfyuiParams
      const result = await checkComfyWorkflow(found.baseUrl, cfg.apiKey, cp.workflowJson, [
        cp.portraitNodeId,
        cp.costumeNodeId,
        cp.poseNodeId,
        cp.stitchedNodeId,
      ])
      // 自动修复仅用于提交副本，保留导入的原始 API。
      setComfyCheck({ ...result, info: `${found.info}（${found.baseUrl}）` })
    } catch (e) {
      setComfyCheck({ ok: false, errors: [e instanceof Error ? e.message : t('检测失败')], warnings: [], fixes: [] })
    } finally {
      setCheckingComfy(false)
    }
  }

  const handleComfyFileUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const text = await file.text()
      const info = parseComfyWorkflowNodes(text)
      if (!info.valid) {
        toast.error(t(info.error || '工作流 JSON 无效'))
        return
      }
      const detected = autoDetectComfyMappings(text)
      setComfyCheck(null)
      updateComfyUiParams({
        workflowPreset: 'custom',
        profileId: undefined,
        profileLocalOnly: undefined,
        inputMode: 'i2i',
        workflowJson: text,
        ...detected,
      })
      setShowAdvanced(true)
      toast.success(
        t('已导入工作流：识别到 {images} 个图片节点、{prompts} 个提示词节点', { images: info.imageNodes.length, prompts: info.promptNodes.length })
      )
    } catch {
      toast.error(t('读取 JSON 文件失败'))
    }
  }

  const handleExportComfyJson = async (original = false) => {
    try {
      const cp = apiConfig.comfyuiParams
      if (cp.profileLocalOnly) { toast.error(t('本机 18+ 保护配方不作为普通工作流导出。')); return }
      const schemas = !original && cp.parameterOverrides?.workflowId === workflowIdentity(cp.workflowJson) ? await fetchComfyObjectInfo(providerCfg.baseUrl, providerCfg.apiKey, cp.workflowJson) : undefined
      const wf = JSON.parse(original ? cp.workflowJson : applyWorkflowOverrides(cp.workflowJson, cp.parameterOverrides, schemas))
      if (!original && cp.promptNodeId && cp.promptNodeId !== 'none' && wf[cp.promptNodeId]?.inputs) {
        const inputs = wf[cp.promptNodeId].inputs
        for (const field of ['prompt', 'text', 'string', 'positive']) {
          if (typeof inputs[field] === 'string') {
            inputs[field] = prompt
            break
          }
        }
      }
      if (graphContainsCredentials(wf)) {
        toast.error(t('工作流含疑似密钥或带签名的链接；请移除后再保存为配置。')); return
      }
      const blob = new Blob([original ? cp.workflowJson : JSON.stringify(wf, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `comfyui-workflow-${Date.now()}.api.json`
      a.click()
      URL.revokeObjectURL(url)
      toast.success(t('已导出 ComfyUI API 工作流 JSON'))
    } catch {
      toast.error(t('当前工作流 JSON 格式有误，无法导出'))
    }
  }

  const handleSlotUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    const slot = uploadSlotRef.current
    e.target.value = ''
    if (!file) return
    if (!file.type.startsWith('image/')) {
      toast.error(t('请选择图片文件'))
      return
    }
    const context = readContext.current
    setUploadingSlot(slot)
    try {
      const url = await fileToDataUrl(file)
      const image = new Image()
      image.src = url
      await image.decode()
      if (context !== readContext.current) {
        if (readContext.current) toast.error(t('配方或渠道已切换，请重新上传图片。'))
        return
      }
      const name = file.name.replace(/\.[^.]+$/, '') || '上传图片'
      const items = uploadedReferences(name, url, image.width, image.height, file.size)
      if (slot === 'portrait') setPortrait(items.portrait)
      if (slot === 'costume') setCostume(items.costume)
      if (slot === 'pose') setPose(items.pose)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('图片读取失败'))
    } finally {
      setUploadingSlot(null)
    }
  }

  const missingReferences = activeProvider === 'comfyui' && !maskedEdit ? [
    { label: '人像', node: apiConfig.comfyuiParams.portraitNodeId, image: recipe.portrait },
    { label: '服装', node: apiConfig.comfyuiParams.costumeNodeId, image: recipe.costume },
    { label: '姿势', node: apiConfig.comfyuiParams.poseNodeId, image: recipe.pose },
  ].filter((slot) => slot.node && slot.node !== 'none' && parsedComfyNodes.imageNodes.some((node) => node.id === slot.node && node.emptyValue === undefined) && !slot.image).map((slot) => slot.label) : activeProvider === 'pixai' ? [['人像', recipe.portrait], ['服装', recipe.costume], ['姿势', recipe.pose]].filter(([, image]) => !image).map(([label]) => String(label)) : []

  const blockedEdit = Boolean(safeMode && recipe.editBranch?.restricted)
  const extraImages = (recipe.extraImages || []).filter(image => !blockedEdit || image.id !== recipe.editBranch?.referenceId)
  const supportedPurpose=purposeSupported(apiConfig)
  const purposePreview=purposeLines(previewRecipe,apiConfig)
  const purposeMismatch=customPrompt!==null&&purposeIssue(previewRecipe,apiConfig,outgoingPrompt)
  const canOrderExtras = extraImages.length > 1 && !recipe.editBranch && !extraImages.some(image => image.role)
  const hasStitchRefs = Boolean(recipe.portrait || recipe.costume || recipe.pose || extraImages.length > 0)
  const hasAnyRef = hasStitchRefs || activeWorkflowImages.length > 0
  const cp = apiConfig.comfyuiParams
  const basePreflight = generationPreflight(apiConfig, previewRecipe, outgoingPrompt, serial ? 1 : batchCount, activeProvider === 'comfyui' ? {
    invalid: !parsedComfyNodes.valid,
    count: [recipe.portrait && cp.portraitNodeId, recipe.costume && cp.costumeNodeId, recipe.pose && cp.poseNodeId,
      hasStitchRefs && cp.stitchedNodeId].filter((id) => id && id !== 'none' && parsedComfyNodes.imageNodes.some((node) => node.id === id)).length +
      activeWorkflowImages.filter((image) => image.url).length + anglePlan.matched.length,
  } : undefined)
  const preflight = {...basePreflight,issue:anglePlan.contract.issue || basePreflight.issue}
  const preflightModel = maskedEdit ? RUNNINGHUB_MASK_MODEL_NAME : activeProvider === 'comfyui' ? t('由工作流决定')
    : t(providerMeta.models.find((entry) => entry.value === preflight.model)?.label ?? (preflight.model || '—'))
  const outboundRefs = channelReferencePlan(apiConfig,previewRecipe)
  const currentReferenceAnchor: ReferenceAnchor | undefined = activeProvider !== 'comfyui' ? { provider: activeProvider, refs: outboundRefs } : undefined
  const comfyProjection = activeProvider === 'comfyui' ? projectReferenceRoles(apiConfig,previewRecipe) : {}
  const geometryRefs = activeProvider === 'comfyui' && !maskedEdit && !comfyTextOnly
    ? independentReferences(previewRecipe).filter(ref => (cp.stitchedNodeId && cp.stitchedNodeId !== 'none') || (ref.kind !== 'extra' && comfyProjection[ref.kind]?.nodeId))
    : outboundRefs
  const validAnchor = customPrompt !== null && promptAnchor?.text === customPrompt ? promptAnchor : undefined
  const changingReference=uploadingSlot!==null || randomizingSlot!==null || referenceEdits.traveling
  const batchControlsDisabled = !hydrated || (!!activeTask && !(useBatch && legacyRunningHub)) || changingReference ||
    (useBatch ? !seedanceBatch.ready || savingBatch : isGenerating) || serialPlanning


  const processFiles = async (files: File[]) => {
    if (setting) { toast.info(t('角色设定仅使用设定卡与姿势。')); return }
    if (!files.length) return
    if (uploadingSlot !== null) { toast.error(t('图片处理中，请稍后再添加。')); return }
    if (activeProvider === 'pixai') { toast.error(t('PixAI 仅支持三张独立参考图，请使用各槽位的上传按钮')); return }
    const context = readContext.current
    const loaded: { name: string; url: string }[] = []
    setUploadingExtras(true)
    try {
      for (const file of files) {
        if (file.type && !file.type.startsWith('image/')) continue
        try {
          const url = await fileToDataUrl(file)
          const name = file.name.replace(/\.[^.]+$/, '').slice(0, 16)
          loaded.push({ name: name || '附加图', url })
        } catch { /* A bad image must not suppress later files. */ }
        if (context !== readContext.current) {
          if (readContext.current) toast.error(t('配方或渠道已切换，请重新上传图片。'))
          return
        }
      }
      loaded.forEach(addExtraImage)
      if (loaded.length < files.length) toast.error(t('已跳过 {n} 个非图片或无法读取的文件。', { n: files.length - loaded.length }))
    } finally {
      setUploadingExtras(false)
    }
  }

  // 支持在合成台直接 Cmd+V / Ctrl+V 粘贴剪贴板图片作为附加参考图
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null
      if (e.defaultPrevented || target?.isContentEditable || target?.closest?.('input, textarea, dialog[open], [role="dialog"], [role="alertdialog"]')) return
      const items = Array.from(e.clipboardData?.items || [])
      const files = items
        .filter((it) => it.type.startsWith('image/'))
        .map((it) => it.getAsFile())
        .filter(Boolean) as File[]
      if (files.length > 0) {
        e.preventDefault()
        void processFiles(files)
      }
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  })

  const handleRandom = async () => {
    if(changingReference)return
    const expected=readContext.current
    setRandomizingSlot('all')
    try{
      const [poses, costumes, portraits] = await Promise.all([
        qc.ensureQueryData(posesQuery),
        setting ? undefined : qc.ensureQueryData(costumesQuery),
        setting ? undefined : qc.ensureQueryData(portraitsQuery),
      ])
      if(expected && expected===readContext.current)randomizeRecipe({poses:poses.items,costumes,portraits})
    }catch{toast.error(t('素材库加载失败，请稍后重试'))}
    finally{setRandomizingSlot(null)}
  }

  const handleRandomSlot = async (slot: ReferenceSlot) => {
    if(changingReference)return
    const expected=readContext.current
    const expectedId = recipe[slot]?.id ?? null
    setRandomizingSlot(slot)
    try {
      const pools = slot === 'portrait' ? { portraits: await qc.ensureQueryData(portraitsQuery) }
        : slot === 'costume' ? { costumes: await qc.ensureQueryData(costumesQuery) }
        : { poses: (await qc.ensureQueryData(posesQuery)).items }
      if(expected && expected===readContext.current)randomizeSlot(slot, randomScopes[slot], pools, expectedId)
    } catch {
      toast.error(t('素材库加载失败，请稍后重试'))
    } finally {
      setRandomizingSlot(null)
    }
  }

  const randomControls = (slot: ReferenceSlot, label: string) => <div className={`flex max-w-full basis-full flex-wrap items-center gap-1.5 border-t pt-2 ${setting?'':'@min-[30rem]/section:basis-auto @min-[30rem]/section:border-none @min-[30rem]/section:pt-0'}`}>
    {!recipe[slot] && photoLocks[slot] && <SlotLock slot={slot} />}
    <Select value={randomScopes[slot]} onValueChange={(value) => setRandomScopes((current) => ({ ...current, [slot]: value as RandomScope }))}>
      <SelectTrigger aria-label={t('{label}换样范围', { label: t(label) })} className="min-h-10 w-20 px-2 text-xs"><SelectValue /></SelectTrigger>
      <SelectContent><SelectItem value="similar">{t('同类')}</SelectItem><SelectItem value="all">{t('全部')}</SelectItem></SelectContent>
    </Select>
    <Button type="button" variant="outline" className="min-h-10 px-2 text-xs" disabled={photoLocks[slot] || uploadingSlot !== null || randomizingSlot !== null} onClick={() => void handleRandomSlot(slot)} aria-label={t('{label}换一个', { label: t(label) })}>
      {randomizingSlot === slot ? <LoaderCircleIcon className="size-4 animate-spin motion-reduce:animate-none" /> : <DicesIcon className="size-4" />}{t('换一个')}
    </Button>
    <Button type="button" variant="outline" className="min-h-10 px-2 text-xs" disabled={changingReference}
      data-ref-open onClick={() => setOpenGallerySlot(slot)} aria-label={t('浏览{label}图库', { label: t(label) })}>
      <SearchIcon className="size-4" />{t('浏览图库')}
    </Button>
  </div>

  const handleUploadFiles = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || [])
    e.target.value = ''
    await processFiles(files)
  }

  const handleDropFiles = async (e: DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer.files.length) return
    e.preventDefault()
    setIsDragging(false)
    const files = Array.from(e.dataTransfer.files || [])
    await processFiles(files)
  }

  const handleAddUrl = () => {
    const trimmed = extraUrlInput.trim()
    if (!trimmed) return
    if (!/^https?:\/\//i.test(trimmed) && !trimmed.startsWith('data:image/')) {
      toast.error(t('请输入有效的 http(s):// 图片链接'))
      return
    }
    addExtraImage({ name: '外部参考图', url: trimmed })
    setExtraUrlInput('')
    setShowUrlInput(false)
  }

  const handleOpenStitchModal = async () => {
    try {
      const url = await stitchRecipeCanvas(recipe)
      setStitchModalUrl(url)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('拼图失败'))
    }
  }

  function addSequencePoses(poses:PoseItem[]) {
    if(poses.length)setPoseSequence(current=>[...current,...poses.map(pose=>({id:crypto.randomUUID(),pose}))])
  }

  const total=serial?effectiveRounds:useBatch?batchCount:1
  const allowed=serial?Math.min(total,maxNew??total):total
  function intent() {
    return submissionIntent(apiConfig,recipe,outgoingPrompt,total,false,serial?
      JSON.stringify([serialKind,allowed,fixedSerial?poseSequence.map(r=>r.id):[serialSlots,randomScopes]]):'',anglePlan.matched)
  }
  const startSerial = async () => {
    if (!serialReady || serialPlanningRef.current) return
    if (fixedSerial ? photoLocks.pose : REFERENCE_SLOTS.some(slot => serialSlots[slot] && photoLocks[slot])) {
      toast.error('循环换样与已固定的参考冲突，请解锁或取消勾选。');return
    }
    const sourceIntent=intent()
    serialPlanningRef.current = true
    setSerialPlanning(true)
    try {
      if (fixedSerial) {
        try { checkPoseList(poseSequence.map(row => row.pose)) }
        catch (error) { toast.error((error as Error).message); return }
        const needsBuiltin = poseSequence.some(row => row.pose.source !== 'upload')
        const builtin = needsBuiltin ? (await qc.ensureQueryData(posesQuery)).items : []
        const ordered = planExplicitPoseSequence(recipe, poseSequence, [...builtin, ...customPoses.items], safeMode)
        const rows = ordered.map(next => ({ recipe: next, prompt: withStyle(replaceHairLayer(customPrompt ?? buildStudioRecipePrompt(next, apiConfig), next, apiConfig)) }))
        for (const row of rows) {
          const issue = generationPreflight(apiConfig, row.recipe, row.prompt, 1).issue
          if (issue) { toast.error(t(issue)); return }
          const pose = row.recipe.pose
          const image = new Image()
          image.src = referenceImageUrl(poseImagePath(pose))
          try { await image.decode() }
          catch { throw new PoseSequenceError('missing', pose.姿势编号 || pose.id) }
        }
        await seedanceBatch.drive({ sourceIntent, serial: rows, fixedPoseSequence: true, maxNew:maxNew??undefined })
        return
      }
      const [poses, costumes, portraits] = await Promise.all([
        serialSlots.pose ? qc.ensureQueryData(posesQuery).then(data => data.items) : [],
        serialSlots.costume ? qc.ensureQueryData(costumesQuery) : [],
        serialSlots.portrait ? qc.ensureQueryData(portraitsQuery) : [],
      ])
      const scopes = Object.fromEntries(REFERENCE_SLOTS.filter(slot => serialSlots[slot]).map(slot => [slot, randomScopes[slot]]))
      const recipes = planSerialRecipes(recipe, serialRounds, scopes, {
        portraits: portraits.filter(item=>!isMarked(privacyMarks,'asset',item.id)),
        costumes: costumes.filter(item => !isMarked(privacyMarks,'asset',item.id) && (!safeMode || !isNsfwCostume(item))),
        poses: poses.filter(item => !skippedPose(item) && !isMarked(privacyMarks,'asset',item.id) && (!safeMode || !isNsfwPose(item))),
      }, recipe.pose?.useDepth ?? poseDepthMode)
      await seedanceBatch.drive({ sourceIntent, maxNew:maxNew??undefined, serial: recipes.map(next => ({
        recipe: next, prompt: withStyle(replaceHairLayer(customPrompt ?? buildStudioRecipePrompt(next, apiConfig), next, apiConfig)),
      })) })
    } catch (failure) {
      if (failure instanceof SerialPoolTooSmall) toast.error(t('{label}只有 {n} 个可替换项，请减少轮数或扩大换样范围。', { label: t(slotLabels[failure.slot]), n: failure.count }))
      else if (failure instanceof PoseSequenceError) {
        const label = failure.reason === 'missing' ? '姿势 {id} 已无法读取；没有提交。'
          : failure.reason === 'restricted' ? '当前安全模式限制了队列中的参考图；没有提交。'
          : failure.reason === 'duplicate' ? '存在重复的姿势和视图；请先移除重复项。' : '请先选好人像、服装，并加入至少 3 个姿势。'
        toast.error(t(label, { id: failure.item ?? '' }))
      } else toast.error(t('无法准备循环生成'))
    } finally {
      serialPlanningRef.current = false
      setSerialPlanning(false)
    }
  }

  const currentPrivate=recipeIsPrivate(recipe,privacyMarks)
  async function reuseLook(item:GenerationHistoryItem) {
    const base=item.snapshot?.recipe
    if(!base || !hasLook(item))return
    if(serial||setting||recipe.editBranch||comfyTextOnly){
      toast.info(t('请先返回单张自由组合，再沿用这组参考。'));return
    }
    if(outputIsPrivate(item,privacyMarks) || (safeMode&&recipeHasRestrictedReference(base))){
      toast.info(t('这组参考为私密或当前不可见，未更改草稿。'));return
    }
    const ticket=++reuseTicket.current
    try{
      const source=await originalLook(item)
      if(ticket!==reuseTicket.current)return
      if(photoLocks.pose || (photoLocks.portrait && !sameSlot(recipe,source,'portrait'))||
          (photoLocks.costume && !sameSlot(recipe,source,'costume'))){
        toast.info(t('请先在合成台解除固定，再更换该参考。'));return
      }
      setReuse({item,base:source})
      setOpenGallerySlot('pose')
    }catch{toast.error(t('素材已移除、变更或不可见，请重新选择。'))}
  }
  const handleGenerate = (hold = false) => {
    if(changingReference)return
    if (!maskedEdit && !comfyProfileCanSubmit) { toast.error(t('当前工作流配置尚未通过本次检查；未提交。')); return }
    if (safeMode && recipeHasRestrictedReference(recipe)) { toast.error(t('当前安全模式限制了队列中的参考图；没有提交。')); return }
    if (activeProvider === 'comfyui' && !maskedEdit) {
      const cp = apiConfig.comfyuiParams
      const workflowImages = recipe.workflowImagesIdentity === workflowIdentity(cp.workflowJson) ? recipe.workflowImages || {} : {}
      const selected = [recipe.portrait ? cp.portraitNodeId : '', recipe.costume ? cp.costumeNodeId : '', recipe.pose ? cp.poseNodeId : '',
        ...Object.keys(workflowImages).filter(id=>!anglePlan.contract.reserved.includes(id)), ...anglePlan.matched.map(slot=>slot.id)].filter((id) => id && id !== 'none')
      const combinationError = validateReferenceCombinations(cp.workflowJson, selected)
      if (combinationError) { toast.error(combinationError); setShowAdvanced(true); return }
    }
    if (missingReferences.length) {
      setShowReferenceErrors(true)
      requestAnimationFrame(() => referenceErrorsRef.current?.focus())
      return
    }
    const issue = hold ? generationPreflight(apiConfig, recipe, outgoingPrompt, batchCount, undefined, { requireKey: false }).issue : preflight.issue
    if (issue) { toast.error(t(issue)); return }
    if (maskedGuideMissing) { toast.error(t('引导图未随草稿保存，请重新选择后再生成。')); return }
    if (!useBatch) {
      const settle=claimSingle(intent())
      if(!settle){toast.info(t('已收到这次操作，没有重复提交。'));return}
      settle(true)
      void startGeneration(outgoingPrompt);return
    }
    if (serial && !hold) { void startSerial(); return }
    void seedanceBatch.drive({ create: { count: batchCount, recipe, prompt:outgoingPrompt, hold } })
  }

  const latest=seedanceBatch.batches.find(batch=>batch.id===seedanceBatch.lastCreated)
  const noKey=activeProvider!=='comfyui' && !providerCfg.apiKey.trim()
  const needsReview=missingReferences.length?t('待补参考图：{list}',{list:missingReferences.map(label=>t(label)).join(t('、'))}):
    !serialReady?t('请检查循环设置'):maskedGuideMissing?t('引导图未随草稿保存，请重新选择后再生成。'):
    useBatch && seedanceBatch.submissionPaused?t('已暂停提交，查看任务'):
    !maskedEdit&&!comfyProfileCanSubmit?t('当前工作流配置尚未通过本次检查；未提交。'):
    preflight.issue?t(preflight.issue):undefined
  const checkDraft=()=>{
    if(missingReferences.length){
      setShowReferenceErrors(true)
      requestAnimationFrame(()=>referenceErrorsRef.current?.focus())
      return
    }
    if(!noKey&&!hasAnyRef&&preflight.issue&&!comfyTextOnly&&!maskedEdit){
      setOpenGallerySlot('portrait')
      return
    }
    const target=!serialReady?document.getElementById('rh-serial-mode'):
      useBatch&&seedanceBatch.submissionPaused?document.getElementById('studio-batch-results'):preflightPanel.current
    target?.scrollIntoView({block:'center'})
    target?.focus({preventScroll:true})
    if(needsReview)toast.info(needsReview)
  }
  if (!privacyReady || !hydrated || draftLocked) return <DraftNotice />
  return (
    <>
      <StudioActions channel={t(providerMeta.shortName)} model={preflightModel} refs={preflight.references}
        batch={useBatch} serial={serial} total={total} allowed={allowed}
        issue={needsReview} noKey={noKey}
        label={useBatch&&hasQueuedBatch?t('追加生成 · {n} 张',{n:batchCount}):maskedEdit?t('生成局部修图'):t('生成角色图')}
        busy={savingBatch||serialPlanning?t('正在添加批次…'):!useBatch&&isGenerating?t('生成中…'):undefined}
        disabled={batchControlsDisabled || !serialReady || (!maskedEdit && !comfyProfileCanSubmit) || (!!maskedEdit && !!preflight.issue) || maskedGuideMissing || (useBatch && seedanceBatch.submissionPaused)}
        holdDisabled={batchControlsDisabled}
        check={checkDraft} intent={intent} change={n=>{countToken.current=crypto.randomUUID();setBatchCount(n)}} submit={handleGenerate}
        view={showBatch&&latest?.items.length?()=>{
          if(!locateRef.current?.(latest.id,latest.items[0].id))toast.info(t('当前批次已变更，请重新查看。'))
        }:!showBatch&&(displayPreviewUrl||isGenerating||generationError)?()=>document.getElementById('studio-result')?.scrollIntoView({block:'start'}):undefined}/>

      {recipe.editBranch && <div className="flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-sm" role="status">
        <span>{blockedEdit ? t('安全模式已隐藏此编辑分支的成片参考') : t('正在编辑成片分支；原成片不会改变。')}</span>
        {!blockedEdit && INPAINT_TEMPLATES_ENABLED && maskedEdit?.template && <span className="rounded bg-muted px-2 py-1 text-xs">
          {t(maskedEdit.template==='background'?'只换背景':'只改服装')} · {t('选区以外使用原图')}
          {maskedEdit.targetColor && /^#[0-9a-f]{6}$/i.test(maskedEdit.targetColor) && <code className="ml-2">{maskedEdit.targetColor}</code>}
        </span>}
        {!blockedEdit && history.some(item => item.id === recipe.editBranch?.parentId) && <Button asChild size="sm" variant="outline"><Link to="/history" search={{ focus: recipe.editBranch.parentId }}>{t('查看原成片')}</Link></Button>}
      </div>}
      {canUndoHistoryDraft && <div className="mb-3 flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm">
        <span>{recipe.editBranch ? t('可返回创建分支前的草稿') : t('已保留上一份草稿')}</span>
        <Button type="button" variant="outline" size="sm" onClick={() => {
          if (window.confirm(t('撤销将恢复之前的草稿。当前草稿的改动将被替换，是否继续？'))) void undoHistoryDraft()
            .then(() => toast.success(t('已撤销配方恢复')))
            .catch((error) => toast.error(t(error instanceof Error ? error.message : '配方保存失败，请检查浏览器存储空间')))
        }}>{recipe.editBranch ? t('返回上一个草稿') : t('撤销配方恢复')}</Button>
      </div>}
      <PageHeader
        title={t('AI 写真创作工作台')}
        actions={<>
          <Button type="button" variant={currentPrivate?'secondary':'ghost'} size="sm" className="text-xs"
            aria-label={recipe.privateLocal?t('移除草稿私密标记'):t('标为私密草稿')}
            title={t('当前草稿隐私')+' · '+(currentPrivate?t('私密 · 仅本机'):t('未标记'))} onClick={()=>{
          if (recipe.privateLocal && !window.confirm(t('移除本条手动私密标记？原素材上的私密标记仍然有效。'))) return
          void setDraftPrivate(!recipe.privateLocal).catch(()=>toast.error(t('无法保存此隐私标签。')))
          }}>{currentPrivate?t('私密 · 仅本机'):t('标为私密草稿')}</Button>
          <NamedDraftShelf />
          {!setting && <CreativeCardShelf />}
          {!setting && <RunningHubAngleEdit provider={isRunningHubProvider(activeProvider) ? activeProvider : undefined}
            keys={{ 'runninghub-cn': apiConfig.providers['runninghub-cn'].apiKey, 'runninghub-global': apiConfig.providers['runninghub-global'].apiKey }}
            privateDraft={currentPrivate} disabled={batchControlsDisabled || hasQueuedBatch} />}
          <Button variant="outline" size="sm" asChild><Link to="/history"><HistoryIcon />{t('历史记录')}</Link></Button>
          {activeProvider === 'comfyui' ? <ComfyConnectionStatus compact /> : !noKey&&<Button variant="outline" size="sm" asChild>
            <Link to="/settings">
              <KeyRoundIcon className="size-4" />
              {t('{name} 已配置', { name: providerMeta.shortName })}
            </Link>
          </Button>}
        </>}
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:gap-6">
        {/* 左栏：参考图、模型参数与 Prompt */}
        <div
          className="flex min-w-0 flex-col gap-4 lg:col-span-7"
          onDragOver={(e) => {
            if (!e.dataTransfer.types.includes('Files')) return
            e.preventDefault()
            setIsDragging(true)
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDropFiles}
        >
          {!maskedEdit && <PhotoDirector locate={showBatch?(batch,item)=>locateRef.current?.(batch,item)??false:undefined} key={setting?'card:'+setting.id:'mix'} disabled={batchControlsDisabled || !!activeTask} />}
          {/* 1. 参考图组合 */}
          <Section
            title={t(setting?'1. 角色设定 + 姿势':'1. 参考图组合')}
            className="@lg/section:grid-cols-1"
            actions={
              <div className="flex flex-wrap items-center gap-1.5">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={handleUploadFiles}
                />
                {(referenceEdits.canUndo||referenceEdits.canRedo)&&<div className="flex gap-0.5">
                  <Button type="button" size="sm" variant="ghost" aria-label={t('撤销换样')} title={t('撤销换样')+' (Ctrl+Z)'} className="h-8 px-1.5 text-xs"
                    disabled={!referenceEdits.canUndo||referenceEdits.traveling} onClick={()=>void travel(false)}><Undo2Icon/>{t('撤销')}</Button>
                  <Button type="button" size="icon-sm" variant="ghost" aria-label={t('重做换样')} title={t('重做换样')+' (Ctrl+Shift+Z)'}
                    disabled={!referenceEdits.canRedo||referenceEdits.traveling} onClick={()=>void travel(true)}><Redo2Icon/></Button>
                </div>}
                {!recipe.editBranch&&<CharacterLibraryButton disabled={batchControlsDisabled}/>}
                <ReferenceGalleryPicker disabled={changingReference}
                  openSlot={openGallerySlot} onOpenSlot={slot => {
                    setOpenGallerySlot(slot)
                    if (!slot) {setSequencePicker(false);setReuse(undefined)}
                  }}
                  reuse={reuse?{base:reuse.base,check:next=>checkLook(reuse.item,next,safeMode),
                    apply:(expected,next)=>{
                      if(!history.some(row=>row.id===reuse.item.id&&row.createdAt===reuse.item.createdAt) || serial || recipe.editBranch){
                        toast.info(t('参考已发生变化，请重新选择。'));return false
                      }
                      const ok=referenceEdits.apply(expected,{portrait:next.portrait,costume:next.costume,
                        pose:next.pose,characterAngles:next.characterAngles}, {before:batchCount,after:1,token:countToken.current})
                      if(!ok)return false
                      setBatchCount(1)
                      toast.success(t('已沿用人像和服装，只更新草稿，未提交。'))
                      return true
                    }}:undefined}
                  sequence={sequencePicker ? { rows:poseSequence, apply:addSequencePoses } : undefined} />
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 px-2.5 text-xs"
                  disabled={changingReference}
                  onClick={handleRandom}
                >
                  <DicesIcon className="size-3.5" />
                  {setting ? t('随机换姿势') : t('随机')}
                </Button>
                {!setting && hasAnyRef && hasStitchRefs && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-8 px-2.5 text-xs"
                    onClick={handleOpenStitchModal}
                  >
                    <LayoutGridIcon className="size-3.5" />
                    {t('参考拼图')}
                  </Button>
                )}
              </div>
            }
          >

            <input ref={slotInputRef} type="file" accept="image/*" className="hidden" onChange={handleSlotUpload} />
            {showReferenceErrors && missingReferences.length > 0 && (
              <div id="reference-errors" ref={referenceErrorsRef} role="alert" tabIndex={-1} className="rounded-lg border border-destructive/50 bg-destructive/5 p-3 text-sm text-destructive focus-visible:outline-2">
                {t('请先选择或上传：{list}。这些槽位已绑定工作流节点。', { list: missingReferences.map((label) => t(label)).join(t('、')) })}
              </div>
            )}
            {/* 3 个核心图库槽位：手机端单列舒展展示，平板/桌面端三列并排 */}
            <div className={setting?'grid min-w-0 grid-cols-1 gap-2 @min-[34rem]/section:grid-cols-2':'grid min-w-0 grid-cols-1 gap-2'}>
              {setting ? <div className="flex min-w-0 flex-col gap-2 rounded-xl bg-background p-2.5">
                <button type="button" className="cursor-zoom-in" onClick={()=>setZoomImageUrl(setting.原图)}>
                  <img className="mx-auto max-h-40 w-full rounded-lg object-contain" src={setting.缩略图} alt={setting.标题}/>
                </button>
                <p className="text-xs font-medium">{t('图 1 · 角色设定卡')} · {setting.标题}</p>
                <Button variant="outline" size="sm" onClick={()=>void chooseSetting(null).catch(err=>toast.error(t(err.message)))}>{t('返回自由组合')}</Button>
              </div> : <>
              {/* 人像槽 */}
              <div className={`relative flex min-w-0 flex-wrap items-start gap-2.5 rounded-xl bg-background p-2.5 ${showReferenceErrors && missingReferences.includes('人像') ? 'ring-1 ring-destructive' : ''}`}>
                {recipe.portrait ? (
                  <>
                    <button type="button" aria-label={t('放大人像参考图')} className="shrink-0 cursor-zoom-in overflow-hidden rounded-lg transition-opacity hover:opacity-80 focus-visible:outline-2 focus-visible:outline-ring" onClick={() => {
                      const item = recipe.portrait
                      if (item) setZoomImageUrl(referenceImageUrl(item.原图 || item.缩略图))
                    }}>
                      <img
                        src={referenceImageUrl(recipe.portrait.缩略图)}
                        alt={portraitTitle(recipe.portrait)}
                        className="h-12 w-10 shrink-0 rounded-lg object-cover"
                      />
                    </button>
                    <div className="flex min-h-12 min-w-0 flex-1 flex-col justify-between gap-1">
                      <div className="flex items-center justify-between gap-1">
                        <span className="shrink-0 text-[11px] text-muted-foreground">{t('人像')}</span><SlotLock slot="portrait" />
                        <button
                          type="button"
                          aria-label={t('清除人像参考图')}
                          onClick={() => setPortrait(null)}
                          className="-mr-0.5 -mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                        >
                          <XIcon className="size-3.5" />
                        </button>
                      </div>
                      <div className="line-clamp-2 text-xs font-medium leading-snug" title={portraitStyle(recipe.portrait)}>
                        {portraitStyle(recipe.portrait)}
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    <button type="button" data-ref-open
                      disabled={changingReference}
                      onClick={()=>setOpenGallerySlot('portrait')}
                      className="flex min-h-12 min-w-0 flex-1 items-center gap-2 rounded-lg text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                    >
                      <div className="flex h-10 w-8 shrink-0 items-center justify-center rounded-lg bg-muted">
                        <UserRoundIcon className="size-4" />
                      </div>
                      <span className="truncate text-xs">{t('+ 选人像')}</span>
                    </button>
                    <Button type="button" variant="ghost" size="sm" aria-label={t('上传人像参考图')} aria-describedby={showReferenceErrors && missingReferences.includes('人像') ? 'reference-errors' : undefined} aria-busy={uploadingSlot === 'portrait'} disabled={changingReference} className="h-12 shrink-0 border-l px-2 text-xs" onClick={() => { uploadSlotRef.current = 'portrait'; slotInputRef.current?.click() }}>
                      {uploadingSlot === 'portrait' ? <LoaderCircleIcon className="size-3.5 animate-spin motion-reduce:animate-none" /> : <ImagePlusIcon className="size-3.5" />}
                      {uploadingSlot === 'portrait' ? t('处理中') : t('上传')}
                    </Button>
                  </>
                )}
                {randomControls('portrait', '人像')}
              </div>

              {/* 服装槽 */}
              <div className={`relative flex min-w-0 flex-wrap items-start gap-2.5 rounded-xl bg-background p-2.5 ${showReferenceErrors && missingReferences.includes('服装') ? 'ring-1 ring-destructive' : ''}`}>
                {recipe.costume ? (
                  <>
                    <button type="button" aria-label={t('放大服装参考图')} className="shrink-0 cursor-zoom-in overflow-hidden rounded-lg transition-opacity hover:opacity-80 focus-visible:outline-2 focus-visible:outline-ring" onClick={() => {
                      const item = recipe.costume
                      if (item) setZoomImageUrl(referenceImageUrl(item.预览图 || item.原图 || item.缩略图))
                    }}>
                      <img
                        src={referenceImageUrl(recipe.costume.缩略图)}
                        alt={costumeName(recipe.costume)}
                        className="h-12 w-10 shrink-0 rounded-lg object-cover"
                      />
                    </button>
                    <div className="flex min-h-12 min-w-0 flex-1 flex-col justify-between gap-1">
                      <div className="flex items-center justify-between gap-1">
                        <span className="shrink-0 text-[11px] text-muted-foreground">{t('服装')}</span><SlotLock slot="costume" />
                        <button
                          type="button"
                          aria-label={t('清除服装参考图')}
                          onClick={() => setCostume(null)}
                          className="-mr-0.5 -mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                        >
                          <XIcon className="size-3.5" />
                        </button>
                      </div>
                      <div className="line-clamp-2 text-xs font-medium leading-snug" title={costumeName(recipe.costume)}>
                        {costumeName(recipe.costume)}
                      </div>
                      {costumeViews.length > 0 && <Select
                        value={costumeViews.find((view) => view.id === recipe.costume?.selectedView)?.id || costumeViews.find((view) => view.id === 'front')?.id || costumeViews[0].id}
                        disabled={changingReference}
                        onValueChange={(value) => {
                          if (recipe.costume && uploadingSlot === null && randomizingSlot === null) setCostume(selectCostumeView(recipe.costume, value))
                        }}
                      >
                        <SelectTrigger aria-label={t('已选服装视角')} className="h-8 w-full text-xs"><SelectValue /></SelectTrigger>
                        <SelectContent>{costumeViews.map((view) => <SelectItem key={view.id} value={view.id}>{term(view.label)}</SelectItem>)}</SelectContent>
                      </Select>}
                    </div>
                  </>
                ) : (
                  <>
                    <button type="button" data-ref-open
                      disabled={changingReference}
                      onClick={()=>setOpenGallerySlot('costume')}
                      className="flex min-h-12 min-w-0 flex-1 items-center gap-2 rounded-lg text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                    >
                      <div className="flex h-10 w-8 shrink-0 items-center justify-center rounded-lg bg-muted">
                        <ShirtIcon className="size-4" />
                      </div>
                      <span className="truncate text-xs">{t('+ 选服装')}</span>
                    </button>
                    <Button type="button" variant="ghost" size="sm" aria-label={t('上传服装参考图')} aria-describedby={showReferenceErrors && missingReferences.includes('服装') ? 'reference-errors' : undefined} aria-busy={uploadingSlot === 'costume'} disabled={changingReference} className="h-12 shrink-0 border-l px-2 text-xs" onClick={() => { uploadSlotRef.current = 'costume'; slotInputRef.current?.click() }}>
                      {uploadingSlot === 'costume' ? <LoaderCircleIcon className="size-3.5 animate-spin motion-reduce:animate-none" /> : <ImagePlusIcon className="size-3.5" />}
                      {uploadingSlot === 'costume' ? t('处理中') : t('上传')}
                    </Button>
                  </>
                )}
                {randomControls('costume', '服装')}
              </div>

              {/* end mix slots */}
              </>}
              {/* 姿势槽 */}
              <div className={`relative flex min-w-0 flex-wrap items-start gap-2.5 rounded-xl bg-background p-2.5 ${showReferenceErrors && missingReferences.includes('姿势') ? 'ring-1 ring-destructive' : ''}`}>
                {recipe.pose ? (
                  <>
                    <button type="button" aria-label={t('放大姿势参考图')} className="shrink-0 cursor-zoom-in overflow-hidden rounded-lg transition-opacity hover:opacity-80 focus-visible:outline-2 focus-visible:outline-ring" onClick={() => {
                      const item = recipe.pose
                      if (item) setZoomImageUrl(referenceImageUrl(poseImagePath(item)))
                    }}>
                      <img
                        src={referenceImageUrl(poseThumbPath(recipe.pose))}
                        alt={poseName(recipe.pose)}
                        className="h-12 w-10 shrink-0 rounded-lg object-cover"
                      />
                    </button>
                    <div className="flex min-h-12 min-w-0 flex-1 flex-col justify-between gap-1">
                      <div className="flex items-center justify-between gap-1">
                        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                          <span className="shrink-0 text-[11px] text-muted-foreground">{t('姿势')}</span><SlotLock slot="pose" />
                          {recipe.pose.pose3dOutput && <span className="text-[10px] text-muted-foreground">{t(frozenLabel(recipe.pose))}</span>}
                          {recipe.pose.source !== 'upload' && (
                            <div
                              role="group"
                              aria-label={t('切换素体白模或深度图')}
                              className="inline-flex shrink-0 items-center rounded-md border border-border/70 bg-muted/70 p-0.5 text-[10px] leading-none"
                            >
                              <button
                                type="button"
                                aria-pressed={!recipe.pose.useDepth}
                                onClick={() => {
                                  if (recipe.pose?.useDepth) toggleRecipePoseDepth()
                                }}
                                className={`rounded px-1.5 py-0.5 font-medium transition ${
                                  !recipe.pose.useDepth
                                    ? 'bg-background text-foreground shadow-xs'
                                    : 'text-muted-foreground hover:text-foreground'
                                }`}
                              >
                                {t('白模')}
                              </button>
                              <button
                                type="button"
                                aria-pressed={Boolean(recipe.pose.useDepth)}
                                onClick={() => {
                                  if (!recipe.pose?.useDepth) toggleRecipePoseDepth()
                                }}
                                className={`rounded px-1.5 py-0.5 font-medium transition ${
                                  recipe.pose.useDepth
                                    ? 'bg-primary text-primary-foreground shadow-xs'
                                    : 'text-muted-foreground hover:text-foreground'
                                }`}
                              >
                                {t('深度')}
                              </button>
                            </div>
                          )}
                        </div>
                        <button
                          type="button"
                          aria-label={t('清除姿势参考图')}
                          onClick={() => setPose(null)}
                          className="-mr-0.5 -mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                        >
                          <XIcon className="size-3.5" />
                        </button>
                      </div>
                      <div
                        className="line-clamp-2 text-xs font-medium leading-snug"
                        title={recipe.pose.角度 ? `${poseName(recipe.pose)} · ${term(recipe.pose.角度)}` : poseName(recipe.pose)}
                      >
                        {recipe.pose.角度 ? `${poseName(recipe.pose)} · ${term(recipe.pose.角度)}` : poseName(recipe.pose)}
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    <button type="button" data-ref-open
                      disabled={changingReference}
                      onClick={()=>setOpenGallerySlot('pose')}
                      className="flex min-h-12 min-w-0 flex-1 items-center gap-2 rounded-lg text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                    >
                      <div className="flex h-10 w-8 shrink-0 items-center justify-center rounded-lg bg-muted">
                        <PersonStandingIcon className="size-4" />
                      </div>
                      <span className="truncate text-xs">{t('+ 选姿势')}</span>
                    </button>
                    <Button type="button" variant="ghost" size="sm" aria-label={t('上传姿势参考图')} aria-describedby={showReferenceErrors && missingReferences.includes('姿势') ? 'reference-errors' : undefined} aria-busy={uploadingSlot === 'pose'} disabled={changingReference} className="h-12 shrink-0 border-l px-2 text-xs" onClick={() => { uploadSlotRef.current = 'pose'; slotInputRef.current?.click() }}>
                      {uploadingSlot === 'pose' ? <LoaderCircleIcon className="size-3.5 animate-spin motion-reduce:animate-none" /> : <ImagePlusIcon className="size-3.5" />}
                      {uploadingSlot === 'pose' ? t('处理中') : t('上传')}
                    </Button>
                  </>
                )}
                {randomControls('pose', '姿势')}
                <div className="flex w-full flex-wrap items-center gap-2">
                  <QuickPoseAngle disabled={changingReference} onChecking={reading=>setRandomizingSlot(reading?'angle':null)}/>
                  <Pose3DEntry /><PoseIdentityGuard />
                </div>
              </div>
            </div>

            {setting ? <p className="text-xs text-muted-foreground">{t('仅发送设定卡和姿势。切回自由组合可恢复原参考与提示词。')}</p> :
            <div className="space-y-2 pt-1">
              {extraImages.length > 0 && (
                <div className="grid min-w-0 grid-cols-1 gap-2 @min-[42rem]/section:grid-cols-3">
                  {extraImages.map((img, idx) => (
                    <div
                      key={img.id}
                      className="flex min-w-0 items-center gap-2 rounded-xl border border-border/60 bg-background p-1.5"
                    >
                      <img
                        src={img.url}
                        alt={img.name}
                        className="h-11 w-9 shrink-0 rounded-lg object-cover"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="text-[10px] text-muted-foreground">{t('附图 #')}{idx + 1}</div>
                        <ManualPrivacyTag kind="asset" id={img.id} />
                        <input
                          type="text"
                          aria-label={t('附图 {n} 备注', { n: idx + 1 })}
                          value={img.name}
                          onChange={(e) => updateExtraImageName(img.id, e.target.value)}
                          placeholder={t('备注(如:配饰/背景)')}
                          className="w-full truncate bg-transparent text-xs font-medium outline-none focus:underline"
                        />
                        {!recipe.editBranch&&!img.role&&<select aria-label={t('附图 {n} 用途',{n:idx+1})}
                          className="mt-1 h-7 w-full min-w-0 rounded-md border bg-background px-1 text-xs"
                          value={img.purpose??''} disabled={uploadingExtras||(!supportedPurpose&&!img.purpose)}
                          onChange={e=>updateExtraPurpose(img.id,purposes.find(p=>p===e.target.value))}>
                          <option value="">{t('综合参考')}</option>
                          {purposes.map(p=><option key={p} value={p} disabled={!supportedPurpose}>{t(purposeLabels[p])}</option>)}
                        </select>}
                      </div>
                      <div className="flex shrink-0 flex-col gap-0.5">
                        {canOrderExtras && <button type="button" aria-label={t('前移附图 {n}', { n: idx + 1 })}
                          disabled={idx === 0 || uploadingExtras} onClick={() => moveExtraImage(img.id, -1)}
                          className="grid size-6 place-items-center rounded text-muted-foreground hover:bg-muted disabled:opacity-30">
                          <ChevronUpIcon className="size-4" />
                        </button>}
                        <button type="button" aria-label={t('移除附图 {n}', { n: idx + 1 })}
                          onClick={() => removeExtraImage(img.id)}
                          className="grid size-6 place-items-center rounded text-muted-foreground hover:bg-muted hover:text-destructive">
                          <XIcon className="size-3.5" />
                        </button>
                        {canOrderExtras && <button type="button" aria-label={t('后移附图 {n}', { n: idx + 1 })}
                          disabled={idx === extraImages.length - 1 || uploadingExtras} onClick={() => moveExtraImage(img.id, 1)}
                          className="grid size-6 place-items-center rounded text-muted-foreground hover:bg-muted disabled:opacity-30">
                          <ChevronDownIcon className="size-4" />
                        </button>}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {!recipe.editBranch&&(extraImages.length>0||purposeMismatch)&&<div className="space-y-1 text-xs leading-relaxed text-muted-foreground">
                {extraImages.length>0&&<p>{supportedPurpose?t('用途只影响提示词，不是蒙版或模型权重。'):t('当前渠道不单独发送附图，指定用途不可用。')}</p>}
                {purposePreview.map((line,i)=>line&&<p key={i} className="text-foreground">{line}</p>)}
                {purposeMismatch&&<div role="alert" className="flex flex-wrap items-center gap-2 text-amber-800 dark:text-amber-300">
                  <span>{t(purposeMismatch)}</span>
                  {!purposeIssue(previewRecipe,apiConfig)&&<Button type="button" size="sm" variant="outline"
                    onClick={()=>updateEditorText(syncPurpose(customPrompt??'',previewRecipe,apiConfig))}>{t('同步用途句')}</Button>}
                </div>}
              </div>}
              {activeProvider === 'pixai' && <p className="text-xs text-muted-foreground">{t('PixAI 需要人像、服装、姿势各一张，按此顺序上传，不发送拼图。')}{extraImages.length > 0 ? t('请先移除上方附加图后生成。') : t('附加图已禁用，请使用各槽位的上传按钮。')}</p>}
              {/* 显式虚线上传/拖拽/粘贴提示区 */}
              {activeProvider !== 'pixai' && <>
              <div
                className={`flex cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border border-dashed px-3 py-2.5 text-center transition sm:flex-row sm:justify-between ${
                  isDragging
                    ? 'border-primary bg-primary/8 text-primary'
                    : 'border-border bg-background/60 text-muted-foreground hover:border-primary/50 hover:bg-background hover:text-foreground'
                }`}
              >
                <button type="button" aria-label={t('上传附加参考图')} aria-busy={uploadingExtras}
                  disabled={uploadingSlot !== null} onClick={() => fileInputRef.current?.click()}
                  className="flex flex-1 items-center gap-2 text-xs disabled:opacity-50">
                  <ImagePlusIcon className="size-4 shrink-0" />
                  <span>
                    {uploadingExtras ? t('读取图片中…') : isDragging
                      ? t('松开鼠标添加附加参考图')
                      : t('添加附加参考图：点击上传、拖拽图片至此，或直接按 Ctrl+V / ⌘V 粘贴')}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    setShowUrlInput((s) => !s)
                  }}
                  className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium text-primary hover:bg-primary/10"
                >
                  <LinkIcon className="size-3" />
                  {t('输入图片 URL')}
                </button>
              </div>

              {showUrlInput && (
                <div className="flex items-center gap-2">
                  <Input
                    value={extraUrlInput}
                    onChange={(e) => setExtraUrlInput(e.target.value)}
                    placeholder={t('粘贴 https://... 图片地址')}
                    className="bg-background text-xs"
                    onKeyDown={(e) => e.key === 'Enter' && handleAddUrl()}
                  />
                  <Button size="sm" onClick={handleAddUrl}>
                    {t('添加')}
                  </Button>
                </div>
              )}
              </>}
            </div>}
          </Section>

          {/* 2. 协议、模型与可折叠高级参数 */}
          <Section
            title={t('2. 模型与参数')}
            actions={
              <Button variant="ghost" size="sm" onClick={() => setShowAdvanced((v) => !v)}>
                <SlidersHorizontalIcon className="size-3.5" />
                {t('高级参数')}
                {showAdvanced ? (
                  <ChevronUpIcon className="size-3.5" />
                ) : (
                  <ChevronDownIcon className="size-3.5" />
                )}
              </Button>
            }
          >
            <Field label={t('接口协议')}>
              <Select
                value={activeProvider}
                disabled={Boolean(maskedEdit)}
                onValueChange={(v) => updateApiConfig({ activeProvider: v as ImageProviderId })}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {setting && !isBatchProvider(activeProvider) && (
                    <SelectItem value={activeProvider} disabled>{t(providerMeta.name)} · {t('请切换渠道')}</SelectItem>
                  )}
                  {PROVIDER_ORDER.filter(pid=>!setting||isBatchProvider(pid)).map((pid) => (
                    <SelectItem key={pid} value={pid}>
                      {t(PROVIDER_META[pid].name)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>

            {activeProvider === 'comfyui' && !maskedEdit && <div className="col-span-full"><ComfyProfileShelf /></div>}
            {activeProvider === 'comfyui' && !maskedEdit && (
              <Field label={t('工作流输入模式')}>
                <Select value={comfyTextOnly ? 't2i' : 'i2i'} onValueChange={(mode) => {
                  updateComfyUiParams({ inputMode: mode === 't2i' ? 't2i' : 'i2i' })
                  setComfyCheck(null)
                }}>
                  <SelectTrigger className="w-full" aria-label={t('工作流输入模式')}><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="i2i">{t('图生图（需要参考图）')}</SelectItem>
                    <SelectItem value="t2i">{t('纯文生图（不发送参考图）')}</SelectItem>
                  </SelectContent>
                </Select>
                {comfyTextOnly && <p className="text-xs text-muted-foreground">{t('先导入不含图片节点的 API 工作流，选好提示词节点，再输入自己的提示词。已有参考图不会被自动删除。')}</p>}
              </Field>
            )}

            {maskedEdit ? <Field label={t('局部修图模型')}><div className="text-sm">{RUNNINGHUB_MASK_MODEL_NAME}</div><p className="text-xs text-muted-foreground">{t('只调用所选地区的 AI 应用，不提交工作流。')}</p>
                {maskedEdit.guideRequired && <div className="space-y-2">
                  <p role="status" className={maskedGuideMissing ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}>{t(maskedGuideMissing?'引导图未随草稿保存，请重新选择后再生成。':'已加载引导图，点击生成才会上传。')}</p>
                  {maskedGuideMissing && <label className="text-sm">{t('重新选择引导图（生成时上传）')}<Input type="file" accept="image/png,image/jpeg,image/webp"
                    aria-label={t('重新选择引导图（生成时上传）')} disabled={isGenerating}
                    onChange={e=>{const f=e.target.files?.[0]; e.target.value=''; if(f) void reattachMaskedGuide(f).catch(error=>toast.error(error.message))}} /></label>}
                </div>}
              </Field> : activeProvider === 'comfyui' ? (
              <Field label={t('工作流模板 (API 格式)')}>
                <div className="space-y-2">
                  <Select
                    value={apiConfig.comfyuiParams.workflowPreset}
                    onValueChange={(v) =>
                      handleSelectComfyPreset(v as ComfyUiParams['workflowPreset'])
                    }
                  >
                    <SelectTrigger className="w-full text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(Object.keys(COMFYUI_WORKFLOW_TEMPLATES) as ComfyPresetId[]).map((key) => (
                        <SelectItem key={key} value={key} className="text-xs">
                          {t(COMFYUI_WORKFLOW_TEMPLATES[key].label)}
                        </SelectItem>
                      ))}
                      <SelectItem value="custom" className="text-xs">
                        {t('自定义工作流 (已导入 JSON)')}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                  <div className="flex flex-wrap gap-1.5">
                    <input
                      ref={comfyFileInputRef}
                      type="file"
                      accept=".json,application/json"
                      onChange={handleComfyFileUpload}
                      className="hidden"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 px-2 text-xs"
                      onClick={() => comfyFileInputRef.current?.click()}
                    >
                      <FileUpIcon className="size-3.5" />
                      {t('导入 .json')}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 px-2 text-xs"
                      onClick={() => setShowComfyJsonModal(true)}
                    >
                      <CodeXmlIcon className="size-3.5" />
                      {t('编辑 JSON')}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 px-2 text-xs"
                      onClick={() => void handleExportComfyJson()}
                    >
                      <DownloadIcon className="size-3.5" />
                      {t('导出 .json')}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 px-2 text-xs"
                      onClick={handleCheckComfy}
                      disabled={checkingComfy}
                    >
                      {checkingComfy ? (
                        <LoaderCircleIcon className="size-3.5 animate-spin" />
                      ) : (
                        <ScanSearchIcon className="size-3.5" />
                      )}
                      {t('检测本机模型')}
                    </Button>
                  </div>
                  {comfyCheck && (
                    <div
                      className={`space-y-1 rounded-xl border px-3 py-2 text-[11px] leading-relaxed ${
                        comfyCheck.ok
                          ? 'border-emerald-500/40 bg-emerald-500/8 text-emerald-700 dark:text-emerald-300'
                          : 'border-destructive/40 bg-destructive/10 text-destructive'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 font-semibold">
                        {comfyCheck.ok ? (
                          <CircleCheckIcon className="size-3.5" />
                        ) : (
                          <CircleAlertIcon className="size-3.5" />
                        )}
                        {comfyCheck.ok ? t('工作流与本机模型/节点匹配，可以生成') : t('检测未通过')}
                      </div>
                      {comfyCheck.info && <div className="opacity-80">{comfyCheck.info}</div>}
                      {comfyCheck.errors.map((m, i) => (
                        <div key={`e${i}`} className="whitespace-pre-wrap break-all">
                          • {m}
                        </div>
                      ))}
                      {comfyCheck.fixes.map((m, i) => (
                        <div key={`f${i}`} className="break-all">
                          ✓ {m}
                        </div>
                      ))}
                      {comfyCheck.warnings.map((m, i) => (
                        <div key={`w${i}`} className="break-all opacity-80">
                          ! {m}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </Field>
            ) : (
              <>
                <Field label={t('模型 ID')}>
                  <Select
                    value={providerCfg.model}
                    onValueChange={(v) => updateProviderConfig(activeProvider, { model: v })}
                  >
                    <SelectTrigger className="w-full font-mono text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {providerMeta.models.map((m) => (
                        <SelectItem key={m.value} value={m.value} className="font-mono text-xs">
                          {t(m.label)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>

                {providerCfg.model === 'custom' && (
                  <Field label={t('自定义模型 ID')}>
                    <Input
                      value={providerCfg.customModel}
                      onChange={(e) =>
                        updateProviderConfig(activeProvider, { customModel: e.target.value })
                      }
                      placeholder={t('输入模型 ID')}
                      className="bg-background font-mono text-xs"
                    />
                  </Field>
                )}
              </>
            )}

            {seedance && <SeedanceParameters modelId={providerCfg.model} settings={apiConfig.seedanceParams[providerCfg.model]}
              referenceCount={seedanceReferences(recipe).length}
              advanced={showAdvanced} onChange={(patch) => updateSeedanceParams(providerCfg.model, patch)} />}

            {activeProvider === 'pixai' && <>
              <Field label={t('输出比例')}>
                <Select value={apiConfig.pixaiParams.aspectRatio} onValueChange={(value) => updatePixAiParams({ aspectRatio: value as PixAiParams['aspectRatio'] })}>
                  <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>{['1:1', '2:3', '3:2', '3:4', '4:3', '3:5', '5:3', '9:16', '16:9', '1:3', '3:1'].map((value) => <SelectItem key={value} value={value}>{value}</SelectItem>)}</SelectContent>
                </Select>
              </Field>
              <Field label={t('分辨率')}>
                <Select value={apiConfig.pixaiParams.size} onValueChange={(value) => updatePixAiParams({ size: value as PixAiParams['size'] })}>
                  <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>{['1k', '1.5k'].map((value) => <SelectItem key={value} value={value}>{value}</SelectItem>)}</SelectContent>
                </Select>
              </Field>
              <Field label={t('生成模式')} hint={t('可用模式取决于模型和账号，不支持时会显示接口错误')}>
                <Select value={apiConfig.pixaiParams.mode} onValueChange={(value) => updatePixAiParams({ mode: value as PixAiParams['mode'] })}>
                  <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>{(providerCfg.model === PIXAI_FLASH_MODEL ? ['default'] : ['default', 'pro', 'ultra']).map((value) => <SelectItem key={value} value={value}>{value === 'default' ? t('模型默认') : value}</SelectItem>)}</SelectContent>
                </Select>
              </Field>
              {showAdvanced && <>
                {providerCfg.model !== PIXAI_FLASH_MODEL ? <Field label={t('负向提示词')}><Textarea value={apiConfig.pixaiParams.negativePrompt} onChange={(e) => updatePixAiParams({ negativePrompt: e.target.value })} /></Field> : <p className="text-xs text-muted-foreground">{t('Flash 不使用负向提示词。')}</p>}
                <Field label={t('Seed（留空为随机）')}><Input type="number" step="1" value={apiConfig.pixaiParams.seed ?? ''} onChange={(e) => updatePixAiParams({ seed: e.target.value === '' ? undefined : Number(e.target.value) })} /></Field>
              </>}
            </>}

            <Field label={t('画风预设')}>
              <Select
                value={apiConfig.stylePreset}
                onValueChange={(v) => updateApiConfig({ stylePreset: v })}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(STYLE_PRESETS).map(([key, info]) => (
                    <SelectItem key={key} value={key}>
                      {t(info.label)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>

            {!setting && <HairDesigner disabled={batchControlsDisabled} serial={serial} privateDraft={currentPrivate}
              referenceIssue={anglePlan.contract.issue || undefined} />}

            {activeProvider === 'comfyui' && (
              <>
                {!parsedComfyNodes.valid && (
                  <div className="col-span-full rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                    {parsedComfyNodes.error}
                  </div>
                )}

                <Field label={t('人像图节点 (LoadImage)')}>
                  <Select
                    value={apiConfig.comfyuiParams.portraitNodeId}
                    onValueChange={(v) => updateComfyUiParams({ portraitNodeId: v })}
                  >
                    <SelectTrigger className="w-full text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">{t('不绑定')}</SelectItem>
                      {parsedComfyNodes.imageNodes.filter(n=>n.role!=='portrait_angle').map((n) => (
                        <SelectItem key={n.id} value={n.id} className="text-xs">
                          #{n.id} {n.title}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>

                <Field label={t('服装图节点 (LoadImage)')}>
                  <Select
                    value={apiConfig.comfyuiParams.costumeNodeId}
                    onValueChange={(v) => updateComfyUiParams({ costumeNodeId: v })}
                  >
                    <SelectTrigger className="w-full text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">{t('不绑定')}</SelectItem>
                      {parsedComfyNodes.imageNodes.filter(n=>n.role!=='portrait_angle').map((n) => (
                        <SelectItem key={n.id} value={n.id} className="text-xs">
                          #{n.id} {n.title}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>

                <Field label={t('姿势图节点 (LoadImage)')}>
                  <Select
                    value={apiConfig.comfyuiParams.poseNodeId}
                    onValueChange={(v) => updateComfyUiParams({ poseNodeId: v })}
                  >
                    <SelectTrigger className="w-full text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">{t('不绑定')}</SelectItem>
                      {parsedComfyNodes.imageNodes.filter(n=>n.role!=='portrait_angle').map((n) => (
                        <SelectItem key={n.id} value={n.id} className="text-xs">
                          #{n.id} {n.title}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>

                <Field label={t('正向提示词节点 (Prompt)')}>
                  <Select
                    value={apiConfig.comfyuiParams.promptNodeId}
                    onValueChange={(v) => updateComfyUiParams({ promptNodeId: v })}
                  >
                    <SelectTrigger className="w-full text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">{t('保留工作流原提示词')}</SelectItem>
                      {parsedComfyNodes.promptNodes.map((n) => (
                        <SelectItem key={n.id} value={n.id} className="text-xs">
                          #{n.id} {n.title} ({n.field})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
              </>
            )}

            {activeProvider === 'comfyui' && !maskedEdit && showAdvanced && <WorkflowParameters onPreview={setZoomImageUrl} onUploadingChange={setUploadingSlot} />}

            {/* 展开的高级协议专属参数 */}
            {showAdvanced && (
              <>
                {activeProvider === 'gemini' && (
                  <>
                    <Field label={t('Gemini 协议模式')}>
                      <Select
                        value={apiConfig.geminiParams.endpointMode}
                        onValueChange={(v) =>
                          updateGeminiParams({ endpointMode: v as GeminiParams['endpointMode'] })
                        }
                      >
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="native">Native (:generateContent)</SelectItem>
                          <SelectItem value="openai_chat">OpenAI Chat (/v1/chat/completions)</SelectItem>
                        </SelectContent>
                      </Select>
                    </Field>
                    <Field label={t('宽高比 (aspectRatio)')}>
                      <Select
                        value={apiConfig.geminiParams.aspectRatio}
                        onValueChange={(v) =>
                          updateGeminiParams({ aspectRatio: v as GeminiParams['aspectRatio'] })
                        }
                      >
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="3:4">3:4</SelectItem>
                          <SelectItem value="9:16">9:16</SelectItem>
                          <SelectItem value="1:1">1:1</SelectItem>
                          <SelectItem value="4:3">4:3</SelectItem>
                          <SelectItem value="16:9">16:9</SelectItem>
                        </SelectContent>
                      </Select>
                    </Field>
                    <Field label={t('分辨率 (imageSize)')}>
                      <Select
                        value={apiConfig.geminiParams.imageSize}
                        onValueChange={(v) =>
                          updateGeminiParams({ imageSize: v as GeminiParams['imageSize'] })
                        }
                      >
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="1K">1K</SelectItem>
                          <SelectItem value="2K">2K</SelectItem>
                          <SelectItem value="4K">4K</SelectItem>
                        </SelectContent>
                      </Select>
                    </Field>
                  </>
                )}

                {activeProvider === 'gpt' && (
                  <>
                    <Field label={t('调用端点 (endpointMode)')}>
                      <Select
                        value={apiConfig.gptParams.endpointMode}
                        onValueChange={(v) =>
                          updateGptParams({ endpointMode: v as GptParams['endpointMode'] })
                        }
                      >
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="images_edits_json">/v1/images/edits (JSON)</SelectItem>
                          <SelectItem value="responses">/v1/responses</SelectItem>
                          <SelectItem value="chat">/v1/chat/completions</SelectItem>
                          <SelectItem value="images_edits">/v1/images/edits (Multipart)</SelectItem>
                        </SelectContent>
                      </Select>
                    </Field>
                    <Field label={t('输出尺寸 (size)')}>
                      <Select
                        value={apiConfig.gptParams.size}
                        onValueChange={(v) => updateGptParams({ size: v as GptParams['size'] })}
                      >
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="1024x1536">1024x1536</SelectItem>
                          <SelectItem value="1024x1024">1024x1024</SelectItem>
                          <SelectItem value="1536x1024">1536x1024</SelectItem>
                          <SelectItem value="auto">auto</SelectItem>
                        </SelectContent>
                      </Select>
                    </Field>
                    <Field label={t('渲染质量 (quality)')}>
                      <Select
                        value={apiConfig.gptParams.quality}
                        onValueChange={(v) => updateGptParams({ quality: v as GptParams['quality'] })}
                      >
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="high">high</SelectItem>
                          <SelectItem value="xhigh">xhigh</SelectItem>
                          <SelectItem value="max">max</SelectItem>
                          <SelectItem value="medium">medium</SelectItem>
                          <SelectItem value="low">low</SelectItem>
                          <SelectItem value="auto">auto</SelectItem>
                        </SelectContent>
                      </Select>
                    </Field>
                    <Field label={t('参考还原度 (input_fidelity)')} hint={supportsInputFidelity ? undefined : t('当前模型使用默认参考还原度，无需设置此参数。')}>
                      <Select
                        disabled={!supportsInputFidelity}
                        value={apiConfig.gptParams.inputFidelity}
                        onValueChange={(v) =>
                          updateGptParams({ inputFidelity: v as GptParams['inputFidelity'] })
                        }
                      >
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="high">high</SelectItem>
                          <SelectItem value="low">low</SelectItem>
                        </SelectContent>
                      </Select>
                    </Field>
                    <Field label={t('背景模式 (background)')}>
                      <Select
                        value={apiConfig.gptParams.background}
                        onValueChange={(v) =>
                          updateGptParams({ background: v as GptParams['background'] })
                        }
                      >
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="auto">auto</SelectItem>
                          <SelectItem value="transparent">transparent</SelectItem>
                          <SelectItem value="opaque">opaque</SelectItem>
                        </SelectContent>
                      </Select>
                    </Field>
                    <Field label={t('图片格式 (output_format)')}>
                      <Select
                        value={apiConfig.gptParams.outputFormat}
                        onValueChange={(v) =>
                          updateGptParams({ outputFormat: v as GptParams['outputFormat'] })
                        }
                      >
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="png">png</SelectItem>
                          <SelectItem value="webp">webp</SelectItem>
                          <SelectItem value="jpeg">jpeg</SelectItem>
                        </SelectContent>
                      </Select>
                    </Field>
                  </>
                )}

                {activeProvider === 'qwen' && (
                  <>
                    <Field label={t('输出尺寸 (size)')}>
                      <Select
                        value={apiConfig.qwenParams.size}
                        onValueChange={(v) => updateQwenParams({ size: v as QwenParams['size'] })}
                      >
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="1024*1536">1024*1536</SelectItem>
                          <SelectItem value="928*1664">928*1664</SelectItem>
                          <SelectItem value="1328*1328">1328*1328</SelectItem>
                          <SelectItem value="1664*928">1664*928</SelectItem>
                        </SelectContent>
                      </Select>
                    </Field>
                    <Field label={t('提示词扩写 (prompt_extend)')}>
                      <div className="flex h-9 items-center justify-between rounded-xl border bg-background px-3">
                        <span className="text-xs text-muted-foreground">
                          {apiConfig.qwenParams.promptExtend ? t('开启') : t('关闭')}
                        </span>
                        <Switch
                          checked={apiConfig.qwenParams.promptExtend}
                          onCheckedChange={(v) => updateQwenParams({ promptExtend: v })}
                        />
                      </div>
                    </Field>
                    <Field label={t('反向提示词 (negative_prompt)')}>
                      <Input
                        value={apiConfig.qwenParams.negativePrompt}
                        onChange={(e) => updateQwenParams({ negativePrompt: e.target.value })}
                        placeholder={t('低分辨率，多余手指，扭曲')}
                        className="bg-background text-xs"
                      />
                    </Field>
                  </>
                )}

                {activeProvider === 'doubao' && (
                  <>
                    <Field label={t('输出尺寸 (size)')}>
                      <Select
                        value={apiConfig.doubaoParams.size}
                        onValueChange={(v) =>
                          updateDoubaoParams({ size: v as DoubaoParams['size'] })
                        }
                      >
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="1728x2304">1728x2304</SelectItem>
                          <SelectItem value="2K">2K</SelectItem>
                          <SelectItem value="4K">4K</SelectItem>
                          <SelectItem value="1440x2560">1440x2560</SelectItem>
                          <SelectItem value="2048x2048">2048x2048</SelectItem>
                          <SelectItem value="2560x1440">2560x1440</SelectItem>
                        </SelectContent>
                      </Select>
                    </Field>
                    <Field label={t('组图模式 (sequential)')}>
                      <Select
                        value={apiConfig.doubaoParams.sequentialImageGeneration}
                        onValueChange={(v) =>
                          updateDoubaoParams({
                            sequentialImageGeneration:
                              v as DoubaoParams['sequentialImageGeneration'],
                          })
                        }
                      >
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="disabled">{t('disabled (单张)')}</SelectItem>
                          <SelectItem value="auto">{t('auto (组图)')}</SelectItem>
                        </SelectContent>
                      </Select>
                    </Field>
                    <Field label={t('返回格式 (response_format)')}>
                      <Select
                        value={apiConfig.doubaoParams.responseFormat}
                        onValueChange={(v) =>
                          updateDoubaoParams({
                            responseFormat: v as DoubaoParams['responseFormat'],
                          })
                        }
                      >
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="b64_json">b64_json</SelectItem>
                          <SelectItem value="url">url</SelectItem>
                        </SelectContent>
                      </Select>
                    </Field>
                  </>
                )}

                {activeProvider === 'comfyui' && (
                  <>
                    <Field label={t('三合一拼图节点 (可选)')}>
                      <Select
                        value={apiConfig.comfyuiParams.stitchedNodeId}
                        onValueChange={(v) => updateComfyUiParams({ stitchedNodeId: v })}
                      >
                        <SelectTrigger className="w-full text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">{t('不绑定')}</SelectItem>
                          {parsedComfyNodes.imageNodes.filter(n=>n.role!=='portrait_angle').map((n) => (
                            <SelectItem key={n.id} value={n.id} className="text-xs">
                              #{n.id} {n.title}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </Field>
                    <Field label={t('最长等待时间（秒）')}>
                      <Input
                        type="number"
                        min={60}
                        step={60}
                        value={apiConfig.comfyuiParams.timeoutSec}
                        onChange={(e) =>
                          updateComfyUiParams({ timeoutSec: Math.max(60, Number(e.target.value) || 600) })
                        }
                        className="bg-background text-xs"
                      />
                    </Field>
                    <Field label={t('随机种子 (seed)')}>
                      <div className="flex h-9 items-center justify-between rounded-xl border bg-background px-3">
                        <span className="text-xs text-muted-foreground">
                          {apiConfig.comfyuiParams.randomizeSeed ? t('每次随机种子') : t('固定工作流种子')}
                        </span>
                        <Switch
                          checked={apiConfig.comfyuiParams.randomizeSeed}
                          onCheckedChange={(v) => updateComfyUiParams({ randomizeSeed: v })}
                        />
                      </div>
                    </Field>
                  </>
                )}

                {activeProvider !== 'comfyui' && activeProvider !== 'pixai' && !isRunningHubProvider(activeProvider) && (
                  <>
                    {activeProvider !== 'seedance' && <Field label={t('图片传参方式')}>
                      <Select
                        value={apiConfig.imagePassMode}
                        onValueChange={(v) => updateApiConfig({ imagePassMode: v as ImagePassMode })}
                      >
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="url">URL</SelectItem>
                          <SelectItem value="base64">Base64</SelectItem>
                        </SelectContent>
                      </Select>
                    </Field>}

                    <Field label={t('附带合成拼图')}>
                      <div className="flex h-9 items-center justify-between rounded-xl border bg-background px-3">
                        <span className="text-xs text-muted-foreground">
                          {apiConfig.sendStitchedSheet ? t('同时发送拼图') : t('仅发单图序列')}
                        </span>
                        <Switch
                          disabled={!!setting} checked={apiConfig.sendStitchedSheet}
                          onCheckedChange={(v) => updateApiConfig({ sendStitchedSheet: v })}
                        />
                      </div>
                    </Field>
                  </>
                )}
              </>
            )}
          </Section>

          {/* 3. 提示词与生成按钮 */}
          <Section
            title={t('3. 提示词 (Prompt)')}
            className="@lg/section:grid-cols-1"
            actions={
              <div className="flex items-center gap-1.5">
                <Button variant="ghost" size="sm" onClick={() => { setPromptAnchor(undefined); setCustomPrompt(null) }}>
                  <RotateCcwIcon className="size-3.5" />
                  {t('重置')}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    void navigator.clipboard.writeText(outgoingPrompt).then(() => toast.success(t('已复制')))
                      .catch(() => toast.error(t('无法复制，请手动选中提示词后复制。')))
                  }}
                >
                  <CopyIcon className="size-3.5" />
                  {t('复制')}
                </Button>
              </div>
            }
          >
            {apiConfig.styleCardNote !== undefined && <div className="rounded-lg border p-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-1">
                <span>{t('已套用风格卡 · {style}',{style:t(STYLE_PRESETS[apiConfig.stylePreset]?.label || apiConfig.stylePreset)})}</span>
                <Button type="button" variant="ghost" size="sm" onClick={()=>updateApiConfig({styleCardNote:undefined})}>{t('移除风格卡层')}</Button>
              </div>
              {outgoingPrompt!==hairPrompt && <details><summary className="cursor-pointer">{t('预览风格补充')}</summary>
                <p className="whitespace-pre-wrap break-words">{outgoingPrompt.slice(hairPrompt.length).trim()}</p>
              </details>}
            </div>}
            {hairPrompt !== prompt && <details className="rounded-lg border bg-background p-2 text-xs">
              <summary className="cursor-pointer">{t('预览实际提示词（已应用发型）')}</summary>
              <p className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap break-words">{outgoingPrompt}</p>
            </details>}
            <ReferenceRoleEditor config={apiConfig} recipe={previewRecipe} prompt={outgoingPrompt} insert={insertReferenceRole} />
            <Textarea
              ref={promptInput}
              aria-label={t('提示词编辑器')}
              value={prompt}
              onChange={(e) => updateEditorText(e.target.value)}
              rows={5}
              className="bg-background font-mono text-xs leading-relaxed"
            />

            {canSerial && <div className="space-y-3 rounded-lg border bg-background px-3 py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="rh-serial-mode" className="text-sm font-medium">{t('循环生成（单并发）')}</label>
                <Switch id="rh-serial-mode" checked={serial} onCheckedChange={setSerialMode} disabled={serialPlanning} />
              </div>
              {serial && <>
                      <SerialPermit total={effectiveRounds} disabled={serialPlanning} value={serialCap} set={setSerialCap}/>
                <div className="flex flex-wrap gap-2" role="group" aria-label={t('换样方式')}>
                  <Button type="button" size="sm" variant={serialKind === 'random' ? 'default' : 'outline'}
                    onClick={() => setSerialKind('random')} aria-pressed={serialKind === 'random'} disabled={serialPlanning}>{t('随机换样')}</Button>
                  <Button type="button" size="sm" variant={fixedSerial ? 'default' : 'outline'}
                    onClick={() => setSerialKind('fixed')} aria-pressed={fixedSerial} disabled={serialPlanning}>{t('指定姿势')}</Button>
                </div>
                {fixedSerial ? <PoseSequenceEditor rows={poseSequence} onChange={setPoseSequence} safeMode={safeMode}
                  locked={serialPlanning || savingBatch} onPick={() => { setSequencePicker(true); setOpenGallerySlot('pose') }} />
                  : <>
                <p className="text-xs text-muted-foreground">{t('第 1 轮用当前配方；每张出图并保存后再提交下一张。换样沿用各槽的同类／全部设置。')}</p>
                {customPrompt !== null && <p className="text-xs text-muted-foreground">{t('自定义提示词原样保留，若写死了人物、服装或动作，请先检查。')}</p>}
                <Field label={t('循环轮数')}>
                  <Select value={String(serialRounds)} onValueChange={value => setSerialRounds(Number(value))}>
                    <SelectTrigger aria-label={t('循环轮数')} className="w-24"><SelectValue /></SelectTrigger>
                    <SelectContent>{SERIAL_ROUNDS.map(n => <SelectItem key={n} value={String(n)}>{n}</SelectItem>)}</SelectContent>
                  </Select>
                </Field>
                <div role="group" aria-label={t('每轮换样')} className="flex flex-wrap gap-3 text-xs">
                  {REFERENCE_SLOTS.map(slot => <label key={slot} className="inline-flex items-center gap-1.5">
                    <input type="checkbox" checked={serialSlots[slot]} disabled={!recipe[slot] && !serialSlots[slot]}
                      onChange={event => { const checked = event.target.checked; setSerialSlots(current => ({ ...current, [slot]: checked })) }} />
                    {t(slotLabels[slot])} · {t(randomScopes[slot] === 'similar' ? '同类' : '全部')}
                  </label>)}
                </div>
                </>}
                {!serialReady && !fixedSerial && <p className="text-xs text-destructive">{t('请先选好要换样的参考，并确认没有旧任务正在跟踪。')}</p>}
              </>}
            </div>}
            <div ref={preflightPanel} tabIndex={-1} role="region" aria-label={t('生成前检查')} className="space-y-1 rounded-lg border bg-background px-3 py-2 text-xs">
              <p className="break-words font-medium">{t('生成前检查')} · {t(providerMeta.name)} · {preflightModel}</p>
              <p className="text-muted-foreground">{serial ? t('共 {n} 轮，每次只提交 1 个任务', { n: effectiveRounds })
                : t('本次提交 {tasks} 个任务 · 每个任务 {refs} 张参考图 · 输出 {size}', {
                  tasks: preflight.submissions, refs: preflight.references, size: t(preflight.size),
                })}</p>
              {preflight.issue && <p className="text-destructive">{t(preflight.issue)}</p>}
              {missingReferences.length > 0 && <p className="text-destructive">{t('待补参考图：{list}', { list: missingReferences.map((label) => t(label)).join(t('、')) })}</p>}
              {isRunningHubProvider(activeProvider) && !maskedGuideMissing && (!maskedEdit || !preflight.issue) &&
                <RunningHubPlanCheck provider={activeProvider} apiKey={providerCfg.apiKey} model={preflightModel}
                  rows={[{refs:outboundRefs}]} inputs={[maskedEdit,maskedGuideReady]}
                  angleSlots={maskedEdit ? ['编辑底图','编辑底图',maskedEdit.guideRequired?'引导图':'编辑底图','编辑底图','PNG 遮罩'] : undefined}
                  locate={maskedEdit ? undefined : (_,slot)=>{focusReferenceSlot(preflightPanel.current,slot)}} />}
              {!maskedEdit && currentReferenceAnchor && <RequestReferenceList refs={currentReferenceAnchor.refs}
                runningHub={isRunningHubProvider(activeProvider)} stitched={apiConfig.sendStitchedSheet} />}
              <ReferenceGeometry refs={geometryRefs} config={apiConfig} recipe={previewRecipe} output={preflight.size} />
            </div>
            <CharacterAnglePanel plan={anglePlan} disabled={batchControlsDisabled} onRemove={omitCharacterAngles} />
            <ComfyTrialPanel prompt={outgoingPrompt} disabled={batchControlsDisabled || !!preflight.issue || missingReferences.length > 0} />
            {currentReferenceAnchor && customPrompt !== null && <ReferenceNumberWarning prompt={customPrompt}
              current={currentReferenceAnchor} anchor={validAnchor}
              acknowledge={() => setPromptAnchor({ ...currentReferenceAnchor, text: customPrompt })} />}

          </Section>
        </div>

        {/* 右栏：专注展示 AI 生成结果与生成状态 */}
        <div id="studio-result" className="min-w-0 space-y-4 lg:col-span-5">
          {showBatch ? <div id="studio-batch-results" tabIndex={-1}><SeedanceBatchResults reuse={reuseLook} locateRef={locateRef} state={seedanceBatch} history={history} zoom={setZoomImageUrl} compare={setComparisonResult}  targetBatch={targetBatch} targetItem={targetItem} /></div> : <Section
            title={t('生成结果')}
            className="@lg/section:grid-cols-1"
            actions={
              displayPreviewUrl && !isGenerating ? (
                <Button variant="outline" size="sm" asChild>
                  <a href={displayPreviewUrl} download="image.png">
                    <DownloadIcon className="size-3.5" />
                    {t('下载图片')}
                  </a>
                </Button>
              ) : null
            }
          >
            {previewResult && !isGenerating && <div className="flex flex-wrap items-center gap-2">
              <Button className="min-h-11" variant="outline" onClick={() => setComparisonResult(previewResult)}>{t('对比参考')}</Button>
              <GalleryPublishButton item={previewResult} />
              <ManualPrivacyTag kind="result" id={previewResult.id} inherited={outputIsPrivate(previewResult,privacyMarks) && !isMarked(privacyMarks,'result',previewResult.id)} />
              {hasLook(previewResult)&&<Button type="button" variant="outline" data-ref-open onClick={()=>void reuseLook(previewResult)}>{t('用这组只换姿势')}</Button>}
              <EditBranchButton item={previewResult} />
              <RepairRelay item={previewResult} />
                    <LocalInpaintButton item={previewResult} />
            </div>}
            <div className="relative flex min-h-[340px] items-center justify-center overflow-hidden rounded-2xl bg-background p-4 sm:min-h-[460px]">
              {isGenerating ? (
                <div className="flex flex-col items-center gap-3 text-center">
                  <div className="flex size-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                    <LoaderCircleIcon className="size-6 animate-spin" />
                  </div>
                  <div className="space-y-1">
                    <div className="text-sm font-semibold">{t('正在生成角色图…')}</div>
                    {generatingModel && (
                      <Badge variant="secondary" className="font-mono text-[11px]">
                        {generatingModel}
                      </Badge>
                    )}
                    {generationProgress && (
                      <div className="w-56 max-w-full space-y-1.5 pt-1">
                        <div className="text-xs text-foreground/80">{t(generationProgress.message)}</div>
                        {generationProgress.connection && <p className="text-xs text-muted-foreground">{t('连接：')}{t({connecting: 'WebSocket 连接中', connected: 'WebSocket 已连接', reconnecting: 'WebSocket 重连中，HTTP 保底跟踪', degraded: 'WebSocket 暂不可用，HTTP 保底跟踪'}[generationProgress.connection])}</p>}
                        {generationProgress.percent !== undefined && (
                          <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                            <div
                              className="h-full rounded-full bg-primary transition-all"
                              style={{ width: `${generationProgress.percent}%` }}
                            />
                          </div>
                        )}
                      </div>
                    )}
                    <p className="pt-1 text-xs text-muted-foreground">
                      {t('切换页面不会中断当前任务')}
                    </p>
                  </div>
                </div>
              ) : generationError ? (
                <div className="flex max-w-md flex-col items-center gap-2 text-center">
                  <CircleAlertIcon className="size-7 text-destructive" />
                  <div className="text-sm font-semibold text-destructive">{t('生成失败')}</div>
                  <p className="whitespace-pre-wrap break-all text-left text-xs leading-relaxed text-muted-foreground">
                    {t(generationError)}
                  </p>
                  {displayPreviewUrl && (
                    <Button variant="ghost" size="sm" onClick={() => setZoomImageUrl(displayPreviewUrl)}>
                      {t('查看上一张结果')}
                    </Button>
                  )}
                </div>
              ) : previewHidden ? (
                <p>{t('此轮素材在安全模式下隐藏。')}</p>
              ) : displayPreviewUrl ? (
                <button type="button" aria-label={t('放大生成结果')} onClick={() => setZoomImageUrl(displayPreviewUrl)} className="cursor-zoom-in rounded-xl focus-visible:outline-2 focus-visible:outline-ring"><img src={displayPreviewUrl} alt={t('生成结果')} className="max-h-[480px] w-auto rounded-xl object-contain transition hover:opacity-95" /></button>
              ) : (
                <div className="flex flex-col items-center gap-2 text-center text-muted-foreground">
                  <SparklesIcon className="size-7 opacity-35" />
                  <span className="text-xs">{t('点击「生成角色图」后在此处展示生成结果')}</span>
                </div>
              )}
            </div>
          </Section>}
          {activeTask && <div id="studio-legacy-task"><Section title={t('待确认任务')} className="@lg/section:grid-cols-1">
            {activeTask.task && 'needsReview' in activeTask.task && activeTask.task.needsReview && activeTask.paused &&
              <p role="alert" className="text-xs">{t('需核对：平台同时返回了错误和任务编号。请只查询原任务，不要重复提交。')}</p>}
            <p className="break-all text-xs">{activeTask.task && 'needsReview' in activeTask.task && activeTask.task.needsReview && activeTask.paused
              ? t('原任务编号') + '：' + activeTask.task.taskId : activeTask.task ? t('任务 {id}：刷新后查询原任务，不重复提交。', { id: 'promptId' in activeTask.task ? activeTask.task.promptId : activeTask.task.taskId }) : t('提交结果未知或提交前被中断，请核对后端队列；不会自动重试提交。')}</p>
            {!activeTask.task && (activeTask.provider === 'pixai' || activeTask.provider === 'seedance' || isRunningHubProvider(activeTask.provider)) && <div className="flex flex-wrap gap-2">
              <Input aria-label={t('已确认的任务编号')} placeholder={t('已确认的任务编号')} value={recoveryTaskId} onChange={(e) => setRecoveryTaskId(e.target.value)} />
              <Button disabled={isTrackingSingleTask || !recoveryTaskId.trim()} onClick={() => void recoverProviderTask(recoveryTaskId)}>{t('按编号恢复（只查询）')}</Button>
            </div>}
            {showBatch && isTrackingSingleTask && generationProgress && <p className="text-xs text-muted-foreground">{t(generationProgress.message)}</p>}
            <div className="flex flex-wrap gap-2">
              <Button disabled={isTrackingSingleTask || !activeTask.task} onClick={() => void resumeGeneration()}>{t(activeTask.task && 'needsReview' in activeTask.task && activeTask.task.needsReview ? '仅查询原任务' : '恢复跟踪')}</Button>
              <Button variant="outline" disabled={!isTrackingSingleTask} onClick={() => void stopTracking()}>{t('暂停跟踪（保留记录）')}</Button>
              <Button variant="outline" disabled={isTrackingSingleTask} onClick={() => void abandonTask()}>{t('放弃记录（不取消服务器任务）')}</Button>
            </div>
          </Section></div>}
        </div>
      </div>

      <ProjectResources showGuideLink />

      <ReferenceComparisonDialog result={comparisonResult} open={comparisonResult !== null} onOpenChange={(open) => !open && setComparisonResult(null)} />
      {/* 生成结果全屏放大灯箱 */}
      <ImageViewer imageUrl={zoomImageUrl || ''} open={Boolean(zoomImageUrl) && !(safeMode && history.some(row => row.imageUrl === zoomImageUrl && historyMediaStatus(row) === 'restricted'))} onOpenChange={(open) => !open && setZoomImageUrl(null)} />

      {/* 参考拼图独立弹窗（不占用主画布） */}
      <Dialog open={Boolean(stitchModalUrl)} onOpenChange={(o) => !o && setStitchModalUrl(null)}>
        <DialogContent className="max-h-[90dvh] w-[95vw] max-w-3xl overflow-y-auto p-4 sm:max-w-3xl">
          <DialogHeader className="flex flex-row flex-wrap items-center justify-between gap-3 pr-8">
            <DialogTitle className="text-base">{t('参考图拼合卡片')}</DialogTitle>
            {stitchModalUrl && (
              <Button size="sm" variant="outline" asChild>
                <a href={stitchModalUrl} download="reference-sheet.jpg">
                  <DownloadIcon className="size-3.5" />
                  {t('下载拼图')}
                </a>
              </Button>
            )}
          </DialogHeader>
          {stitchModalUrl && (
            <div className="mt-2 flex items-center justify-center overflow-hidden rounded-xl bg-muted p-2">
              <img
                src={stitchModalUrl}
                alt={t('参考拼图')}
                className="max-h-[70dvh] w-auto rounded-lg object-contain"
              />
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* ComfyUI API 工作流 JSON 编辑器弹窗 */}
      <Dialog open={showComfyJsonModal} onOpenChange={setShowComfyJsonModal}>
        <DialogContent className="max-h-[90dvh] w-[95vw] max-w-3xl overflow-y-auto p-4 sm:max-w-3xl">
          <DialogHeader className="flex flex-row flex-wrap items-center justify-between gap-3 pr-8">
            <DialogTitle className="text-base">{t('ComfyUI API 工作流 JSON')}</DialogTitle>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                const info = parseComfyWorkflowNodes(apiConfig.comfyuiParams.workflowJson)
                if (!info.valid) {
                  toast.error(t(info.error || '工作流 JSON 无效'))
                  return
                }
                const detected = autoDetectComfyMappings(apiConfig.comfyuiParams.workflowJson)
                updateComfyUiParams(detected)
                toast.success(
                  t('已自动重新识别节点：{images} 个图片节点、{prompts} 个提示词节点', { images: info.imageNodes.length, prompts: info.promptNodes.length })
                )
              }}
            >
              {t('自动识别节点')}
            </Button>
          </DialogHeader>
          <p className="text-xs text-muted-foreground">
            {t('请在 ComfyUI 设置中开启「启用开发模式选项」，点击菜单中的「导出 (API)」获取 JSON 并粘贴于下方。')}
          </p>
          <Button type="button" size="sm" variant="outline" onClick={() => void handleExportComfyJson(true)}>{t('导出原始 API')}</Button>
          <Textarea
            value={apiConfig.comfyuiParams.workflowJson}
            onChange={(e) =>
              updateComfyUiParams({
                workflowPreset: 'custom',
                inputMode: 'i2i',
                workflowJson: e.target.value,
              })
            }
            rows={18}
            className="font-mono text-xs leading-relaxed"
          />
        </DialogContent>
      </Dialog>
    </>
  )
}
