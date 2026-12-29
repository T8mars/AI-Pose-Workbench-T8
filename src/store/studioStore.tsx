import { requestContinuation, supportsContinuation, type ContinueMode } from '@/lib/photoSurvey'
import { sameSurveySource, type SurveyOrigin } from '@/lib/surveyRetouch'
import { MIX_STASH, settingRecipe } from '@/lib/characterCatalog'
import { skippedPose } from '@/lib/poseSkips'
import { noLocks, photoSlots, type Locks, type PhotoSlot } from '@/lib/photoPlan'
import type { inspectWorkPack } from '@/lib/workPack'
import { appendCreativeCard, applyCreativeToNamed, captureCreativeCard, creativeCardVisible, CREATIVE_CARDS_KEY, currentCreativeCard, projectCreativeCard,
  readableCreativeCards, type CaptureCreativeCard } from '@/lib/creativeCards'
import { replaceHairLayer } from '@/lib/hairDesign'
import { styleCardPrompt } from '@/lib/stylePresets'
import { captureNamedDraft, NAMED_DRAFTS_KEY, prepareNamedDraft, reviewedDraft, type NamedDraft } from '@/lib/namedDrafts'
import { PIXAI_MODEL, PixAiRejectedError, PixAiTerminalError, resumePixAiTask, } from '@/services/pixai'
import { isSeedanceTaskId, resumeSeedanceTask, SeedanceRejectedError, SeedanceTerminalError } from '@/services/seedance'
import { resumeRunningHubTask, RunningHubRejectedError, RunningHubTerminalError } from '@/services/runningHub'
import { isRunningHubProvider, isRunningHubTaskId, RUNNINGHUB_APPS, RUNNINGHUB_MODEL_NAME } from '@/lib/runningHubEndpoints'
import { DEFAULT_SEEDANCE_MODEL } from '@/services/seedanceModels'
import { isSeedanceOrigin, SEEDANCE_BASE_URL } from '@/lib/seedanceEndpoints'
import { DEFAULT_API_CONFIG, mergeStoredConfig, shouldEnableProxyByDefault } from './studioConfig'
import { migrateActiveTask, taskHistoryId, TASK_STORAGE_KEY as TASK_KEY, type ActiveTask } from '@/lib/generationTask'
import { createContext, type ReactNode, useContext, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import { toast } from '@/lib/notifications'
import { isNsfwCostume, isNsfwPose } from '@/api/gallery'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { useComfyConnection, type ComfyConnectionState } from './useComfyConnection'
import { useSeedanceBatch } from './useSeedanceBatch'
import { useFanCostumes } from '@/store/useFanCostumes'
import { useCustomReferences } from './useCustomReferences'
import { changedFixedSlot } from '@/lib/directorReview'
import { useReferenceEdits } from './useReferenceEdits'
import { useReferenceShortcuts } from './useReferenceShortcuts'
import { shortcutKey, type ReferenceShortcut } from '@/lib/referenceShortcuts'
import { moveExtraReference } from '@/lib/requestReferences'
import { COMFY_STASH_KEY, comfyProfileReady, makeComfyProfilePermit, profileGraphIssue, switchWorkflowReferences, type ComfyProfilePermit, type WorkflowProfile, type WorkflowStash } from '@/lib/comfyWorkflowProfiles'
import { limitNewSubmissions, runtimeSample, watchRuntime } from '@/lib/runtimeHealth'
import { displayHistory, durableHistoryMedia, HISTORY_KEY, readStoredHistory, storeHistoryImage } from '@/lib/historyMedia'
import { createDraftWriter, idbRead, idbReadMany, idbUpdate, idbUpdateMany, idbWrite, idbWriteMany } from '@/lib/idbStorage'
import { DRAFT_OPTIONS_KEY, DRAFT_PROMPT_KEY, DRAFT_UNDO_KEY, editorOptions, historyDraft, validateDraftImages, withEditorOptions, type DraftOptions, type StudioDraft } from '@/lib/studioDraft'
import { parseParameterWorkflow, workflowIdentity } from '@/lib/comfyWorkflowParameters'
import { effectiveOutputPrivacy, isMarked, outputIsPrivate, privateLocalIssue, PRIVACY_MARKS_KEY, recipeIsPrivate, safeModeOnStart, startupLocked, STARTUP_LOCK_KEY, UNLOCK_SESSION_KEY, type PrivacyKind, type PrivacyMarks } from '@/lib/manualPrivacy'
import { readPrivacyMarks,useManualPrivacy } from '@/store/useManualPrivacy'
import { localLoraRecipeIssue } from '@/lib/comfyLocalLora'
import { finalizeInpaint, prepareMaskedGuide, type MaskedEditInput } from '@/lib/localInpaintBrowser'
import { verifyContactMaskOrigin, type ContactMaskSource } from '@/lib/contactMaskHandoff'
import { editBranchIssue, makeEditBranch, makeMaskedEditBranch, type EditBranchChoices } from '@/lib/editBranch'
import { recipeHasRestrictedReference } from '@/lib/generationPrivacy'
import { durableImage, snapshotGeneration } from '@/lib/generationSnapshot'
import { beginSubmission, listenForDesktopRestart, reserveSingleGeneration } from '@/lib/restartSafety'
import { confirmedTrialDiff, trialEnvironmentIssue, trialSettings, type TrialChoice } from '@/lib/comfyTrial'
import { recipeBackup } from '@/lib/recipeImages'
import { addHistoryRecord, HistoryEntryChanged, removeHistoryRecord, retainHistoryRecord } from '@/lib/historyRetention'
import { randomSlot, type RandomScope, type ReferencePools, type ReferenceSlot } from '@/lib/randomRecipe'
import {
  buildStudioRecipePrompt,
  generateCharacterImage, prepareComfyTrial, submitComfyTrialSide,
  resumeComfyTask,
  ComfyTaskError,
  ComfySubmissionRejectedError,
  type GenerationProgress,
  PROVIDER_META,
  stitchRecipeCanvas,
} from '@/services/aiGenerator'
import type {
  ApiConfig,
  ComfyUiParams, ComfyTrialTrace,
  CostumeItem,
  DoubaoParams,
  ExtraReferenceImage,
  GeminiParams,
  GenerationHistoryItem,
  GptParams,
  ImageProviderId,
  PortraitItem,
  PoseItem,
  PixAiParams,
  ProviderEndpointConfig,
  QwenParams,
  RecipeState,
  SeedanceParams,
} from '@/types/gallery'
import { costumeName, portraitStyle, poseName, t, term, tn } from '@/i18n'
import { angleNodeKind } from '@/lib/characterAngles'
import { commitCleanup, readProjectWork, type CleanupPreview } from '@/lib/projectStorage'

const CFG_KEY = 'pose_atlas_api_config_v3'
const RECIPE_KEY = 'pose_atlas_recipe_v3'

const SAFE_MODE_KEY = 'pose_atlas_safe_mode_v1'

function clearedOnTaskError(error: unknown) {
  return error instanceof PixAiRejectedError || error instanceof PixAiTerminalError ||
    error instanceof SeedanceRejectedError || error instanceof SeedanceTerminalError ||
    error instanceof RunningHubRejectedError || error instanceof RunningHubTerminalError ||
    error instanceof ComfySubmissionRejectedError || (error instanceof ComfyTaskError && error.reason === 'failed')
}

interface StudioContextValue {
  comfyConnection: ComfyConnectionState
  checkComfyConnection: (manual?: boolean) => Promise<void>
  setComfyConnectionVisible: (visible: boolean) => void
  hydrated: boolean
  storageError: boolean
  draftLocked: boolean
  shortcuts: ReturnType<typeof useReferenceShortcuts>
  seedanceBatch: ReturnType<typeof useSeedanceBatch>
  customFaces: ReturnType<typeof useCustomReferences<'portrait'>>
  fanCostumes: ReturnType<typeof useFanCostumes>
  customCostumes: ReturnType<typeof useCustomReferences<'costume'>>
  customPoses: ReturnType<typeof useCustomReferences<'pose'>>
  activeTask: ActiveTask | null
  resumeGeneration: () => Promise<void>
  stopTracking: () => Promise<void>
  abandonTask: () => Promise<void>
  recoverProviderTask: (taskId: string) => Promise<void>
  recipe: RecipeState
  apiConfig: ApiConfig
  history: GenerationHistoryItem[]
  safeMode: boolean
  privacyReady:boolean
  privacyMarks:PrivacyMarks
  setPrivacyMark:(kind:PrivacyKind,id:string,value:boolean)=>Promise<void>
  setDraftPrivate:(value:boolean)=>Promise<void>
  lockOnStartup:boolean
  setLockOnStartup:(value:boolean)=>void
  toggleSafeMode: () => void
  requestUnlockNsfw: (onUnlocked?: () => void) => void
  poseDepthMode: boolean
  setPoseDepthMode: (val: boolean) => void
  toggleRecipePoseDepth: () => void
  // 全局持久化的合成台状态（切换页面不丢失、不断开请求）
  customPrompt: string | null
  setCustomPrompt: (val: string | null) => void
  activateWorkflowProfile: (profile: WorkflowProfile) => Promise<void>
  rememberComfyProfileAudit: (config: ApiConfig, passed: boolean) => void
  comfyProfileCanSubmit: boolean
  startEditBranch: (parentId: string, choices: EditBranchChoices) => Promise<void>
  startMaskedEditBranch: (parentId: string, input: MaskedEditInput, prompt?: string, guide?: File, sourceBinding?:ContactMaskSource|SurveyOrigin) => Promise<void>
  maskedGuideReady: boolean
  reattachMaskedGuide: (file: File) => Promise<void>
  restoreHistoryDraft: (item: GenerationHistoryItem, mode?:ContinueMode) => Promise<void>
  captureCurrentDraft: () => Promise<StudioDraft>
  restoreNamedDraft: (row: NamedDraft) => Promise<void>
  undoHistoryDraft: () => Promise<void>
  canUndoHistoryDraft: boolean
  previewUrl: string
  setPreviewUrl: (url: string) => void
  isGenerating: boolean
  isTrackingSingleTask: boolean
  generatingModel: string
  generationProgress: GenerationProgress | null
  generationError: string
  startGeneration: (overridePrompt?: string) => Promise<void>
  saveCreativeCard: (input:CaptureCreativeCard) => Promise<void>
  omitCharacterAngles: () => void
  applyCreativeCard: (id:string,revision:number,target?:{id:string;revision:number}) => Promise<void>
  removeCreativeCard: (id:string,revision:number) => Promise<void>
  startComfyTrial: (choice:TrialChoice,prompt:string) => Promise<void>
  adoptComfyTrial: (historyId:string) => Promise<void>
  trialStatus: {id:string; phase:'preparing'|'A'|'B'|'complete'|'interrupted' } | null
  refreshStitchPreview: () => Promise<void>
  chooseSetting: (item: PortraitItem | null) => Promise<void>
  setPortrait: (item: PortraitItem | null) => false | void
  setCostume: (item: CostumeItem | null) => false | void
  setPose: (item: PoseItem | null) => false | void
  togglePortrait: (item: PortraitItem) => void
  toggleCostume: (item: CostumeItem) => void
  togglePose: (item: PoseItem) => void
  addExtraImage: (item: { name: string; url: string; id?: string }) => void
  removeExtraImage: (id: string) => void
  moveExtraImage: (id: string, direction: -1 | 1) => void
  updateExtraPurpose: (id:string, purpose:ExtraReferenceImage['purpose'])=>void
  updateExtraImageName: (id: string, name: string) => void
  setWorkflowImage: (nodeId: string, image: ExtraReferenceImage | null, identity: string) => void
  clearRecipe: () => void
  referenceEdits: ReturnType<typeof useReferenceEdits>
  photoLocks: Locks
  setPhotoLocks: (locks:Locks)=>void
  applyPhoto: (row:RecipeState,prompt:string,manualHair?:boolean)=>Promise<void>
  randomizeRecipe: (pools: { portraits?: PortraitItem[]; costumes?: CostumeItem[]; poses?: PoseItem[] }) => void
  randomizeSlot: (slot: ReferenceSlot, scope: RandomScope, pools: ReferencePools, expectedId?: string | null) => void
  updateApiConfig: (patch: Partial<ApiConfig>) => void
  updateProviderConfig: (provider: ImageProviderId, patch: Partial<ProviderEndpointConfig>) => void
  updatePixAiParams: (patch: Partial<PixAiParams>) => void
  updateSeedanceParams: (model: string, patch: SeedanceParams) => void
  updateGptParams: (patch: Partial<GptParams>) => void
  updateGeminiParams: (patch: Partial<GeminiParams>) => void
  updateQwenParams: (patch: Partial<QwenParams>) => void
  updateDoubaoParams: (patch: Partial<DoubaoParams>) => void
  updateComfyUiParams: (patch: Partial<ComfyUiParams>) => void
  addHistory: (item: Omit<GenerationHistoryItem, 'id' | 'createdAt'>) => void
  importWork: (item: Awaited<ReturnType<typeof inspectWorkPack>>) => Promise<void>
  retainHistoryItem: (item: GenerationHistoryItem, retained: boolean) => Promise<void>
  removeHistoryItem: (item: GenerationHistoryItem) => void
  cleanTemporaryHistory: (preview:CleanupPreview,ids:string[])=>Promise<void>
  restoreProjectDraft: (projectId:string,assetId:string)=>Promise<void>
}

const StudioContext = createContext<StudioContextValue | null>(null)

export function StudioProvider({ children }: { children: ReactNode }) {
  const [recipe, setRecipe] = useState<RecipeState>(() => {
    try {
      const raw = localStorage.getItem(RECIPE_KEY)
      if (!raw) return { portrait: null, costume: null, pose: null, extraImages: [] }
      const parsed = JSON.parse(raw)
      return {
        portrait: parsed.portrait ?? null,
        costume: parsed.costume ?? null,
        pose: parsed.pose ?? null,
        extraImages: Array.isArray(parsed.extraImages) ? parsed.extraImages : [],
      }
    } catch {
      return { portrait: null, costume: null, pose: null, extraImages: [] }
    }
  })

  const [apiConfig, setApiConfig] = useState<ApiConfig>(() => {
    try {
      const raw = localStorage.getItem(CFG_KEY)
      return raw ? mergeStoredConfig(JSON.parse(raw)) : DEFAULT_API_CONFIG
    } catch {
      return DEFAULT_API_CONFIG
    }
  })

  const [history, setHistory] = useState<GenerationHistoryItem[]>(() => {
    try {
      const raw = localStorage.getItem(HISTORY_KEY)
      return raw ? JSON.parse(raw) : []
    } catch {
      return []
    }
  })

  const [comfyConnectionVisible, setComfyConnectionVisible] = useState(false)
  const { comfyConnection, checkComfyConnection } = useComfyConnection(apiConfig.providers.comfyui.baseUrl, apiConfig.providers.comfyui.apiKey, comfyConnectionVisible && apiConfig.activeProvider === 'comfyui')

  const manualPrivacy=useManualPrivacy()
  const [lockOnStartup,setLockOnStartupState]=useState(()=>{try{return startupLocked(localStorage.getItem(STARTUP_LOCK_KEY))}catch{return true}})
  const [safeMode,setSafeMode]=useState(()=>{try{return safeModeOnStart({
    startup:localStorage.getItem(STARTUP_LOCK_KEY),session:sessionStorage.getItem(UNLOCK_SESSION_KEY),legacy:localStorage.getItem(SAFE_MODE_KEY)
  })}catch{return true}})
  const [ageGateOpen, setAgeGateOpen] = useState(false)
  const pendingUnlockCbRef = useRef<(() => void) | null>(null)
  const [poseDepthMode, setPoseDepthModeState] = useState<boolean>(() => Boolean(recipe.pose?.useDepth))
  const [photoLocks, setLocks] = useState<Locks>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('t8_photo_locks_v1') || '{}')
      return {portrait:saved.portrait===true,costume:saved.costume===true,pose:saved.pose===true}
    } catch {return noLocks}
  })
  const lockRef=useRef(photoLocks)
  const setPhotoLocks=(locks:Locks)=>{
    lockRef.current=locks
    setLocks(locks)
    try {localStorage.setItem('t8_photo_locks_v1',JSON.stringify(locks))} catch {toast.error('固定设置仅在本次使用中有效')}
  }
  const [idbHydrated, setIdbHydrated] = useState(false)
  const [storageError, setStorageError] = useState(false)
  const draftLocked=safeMode && (recipeHasRestrictedReference(recipe) || recipeIsPrivate(recipe,manualPrivacy.marks))

  // The libraries mount before history migration finishes. Do not acknowledge
  // changes which the subsequent draft read would silently overwrite.
  function canChangeRecipe(){
    if(!idbHydrated || !manualPrivacy.ready || restoringDraft.current){
      toast.info(t('本地草稿正在读取或保存，请稍后重试。'))
      return false
    }
    if(draftLocked){
      toast.info(t('这份草稿含私密内容，请先解锁当前会话。'))
      return false
    }
    return true
  }
  function canReplace(k:PhotoSlot){
    if(!canChangeRecipe())return false
    if (recipe.portrait?.settingCard && k !== 'pose') {
      toast.info(t('请先返回自由组合，再选人像或服装。'))
      return false
    }
    if(lockRef.current[k] && recipe[k]) {
      toast.info(t('请先在合成台解除固定，再更换该参考。'))
      return false
    }
    return true
  }
  const referenceEdits=useReferenceEdits({
    recipe, depth:poseDepthMode, safe:safeMode, locks:lockRef, canReplace, canChange:canChangeRecipe,
    replace:(patch,depth)=>{
      setPoseDepthModeState(depth)
      setRecipe(current=>({...current,...patch}))
    },
  })
  const randomContext = useRef({ recipe, safeMode, poseDepthMode })
  useEffect(() => { randomContext.current = { recipe, safeMode, poseDepthMode } }, [recipe, safeMode, poseDepthMode])

  // 提升到根部 Provider 的生成状态，路由切换不会卸载或中断
  const [customPrompt, setCustomPrompt] = useState<string | null>(null)
  const [undoDraft, setUndoDraft] = useState<StudioDraft | null>(null)
  const [comfyProfilePermit,setComfyProfilePermit] = useState<ComfyProfilePermit>()
  const comfyProfileCanSubmit = comfyProfileReady(apiConfig,comfyProfilePermit)
  const rememberComfyProfileAudit = (checked: ApiConfig, passed: boolean) => {
    setComfyProfilePermit(passed ? makeComfyProfilePermit(checked) : undefined)
  }
  const draftWrites = useRef<Promise<void>>(Promise.resolve())
  const saveRevision = useRef(0)
  const draftWriter = useRef<ReturnType<typeof createDraftWriter> | null>(null)
  useEffect(() => {
    const writer = createDraftWriter()
    draftWriter.current = writer
    return () => { draftWriter.current = null; writer.close() }
  }, [])
  const restoringDraft = useRef(false)
  const [previewUrl, setPreviewUrl] = useState(() => history.find(item => !item.importedWork)?.imageUrl || '')
  const [isGenerating, setIsGenerating] = useState(false)
  const [trialStatus,setTrialStatus] = useState<StudioContextValue['trialStatus']>(null)
  const [generatingModel, setGeneratingModel] = useState('')
  const [generationProgress, setGenerationProgress] = useState<GenerationProgress | null>(null)
  const [generationError, setGenerationError] = useState('')
  const isGeneratingRef = useRef(false)
  const [activeTask, setActiveTask] = useState<ActiveTask | null>(null)
  const activeTaskRef = useRef<ActiveTask | null>(null)
  const trackingRef = useRef<AbortController | null>(null)
  const historyRef = useRef(history)
  const legacyHistory = useRef(history)
  function showHistory(rows: GenerationHistoryItem[]) {
    const view = displayHistory(rows)
    legacyHistory.current = []
    historyRef.current = view
    setHistory(view)
    setPreviewUrl(prev => prev.startsWith('blob:') && !view.some(row => row.imageUrl === prev) ? '' : prev)
    return view
  }
  useEffect(() => () => { displayHistory([]) }, [])
  const historyWrites = useRef<Promise<void>>(Promise.resolve())
  const historyChannel = useRef<BroadcastChannel | null>(null)

  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return
    const bus = new BroadcastChannel(HISTORY_KEY)
    historyChannel.current = bus
    let mounted = true
    bus.onmessage = () => {
      void idbRead<GenerationHistoryItem[]>(HISTORY_KEY).then((saved) => {
        if (mounted && Array.isArray(saved)) showHistory(saved)
      }).catch(() => {})
    }
    return () => { mounted = false; bus.close(); historyChannel.current = null }
  }, [])

  // Share the initial read even when a StrictMode mount is replayed.
  const unsavedEditor = useEffectEvent(() => ({ recipe, options:editorOptions(apiConfig) }))
  const initialRead = useRef<ReturnType<typeof readStoredHistory> | null>(null)
  const skipInitialSave = useRef(false)
  // 从 IndexedDB 异步恢复大容量历史记录与含附图的配方
  useEffect(() => {
    let active = true
    const startingHistory = historyRef.current
    initialRead.current ??= readStoredHistory()
    void initialRead.current.then(async savedHistory => {
      if (!active) return
      const blank = await window.workbenchHealth?.takeFresh().catch(()=>false)
      if (!active) return
      initialRead.current = null
      // Read one coherent snapshot *after* migration and the recovery prompt.
      // Another window may have saved a newer recipe or receipt in the meantime.
      const state = await idbReadMany([RECIPE_KEY,TASK_KEY,DRAFT_PROMPT_KEY,DRAFT_OPTIONS_KEY,DRAFT_UNDO_KEY]) as [
        RecipeState | undefined, ActiveTask | null | undefined, string | null | undefined,
        DraftOptions | undefined, StudioDraft | null | undefined,
      ]
      if (!active) return
      let [savedRecipe,,savedPrompt,savedOptions,savedUndo] = state
      const savedTask = state[1]
      if (blank) {
        // A fresh workspace never erases receipts, the queue, or the last usable draft.
        const fallback = unsavedEditor()
        const previous = { recipe:savedRecipe??fallback.recipe, prompt:savedPrompt??null, options:savedOptions??fallback.options }
        const empty = { portrait:null, costume:null, pose:null, extraImages:[] }
        const cleanOptions = {...previous.options, hair:undefined, styleCardNote:undefined}
        try {
          await writeDraft({recipe:empty,prompt:null,options:cleanOptions},previous)
          savedRecipe=empty; savedPrompt=null; savedOptions=cleanOptions; savedUndo=previous
          setPhotoLocks(noLocks)
        } catch { toast.error(t('存储空间不足，已保留原来的草稿。')) }
      }
      if (!active) return
      if (typeof savedPrompt === 'string') setCustomPrompt(savedPrompt)
      if (savedOptions) setApiConfig(current => withEditorOptions(current, savedOptions))
      if (savedUndo?.recipe && savedUndo.options && (savedUndo.prompt === null || typeof savedUndo.prompt === 'string')) setUndoDraft(savedUndo)
      if (savedRecipe) {
        if (savedRecipe.pose?.useDepth !== undefined) {
          setPoseDepthModeState(Boolean(savedRecipe.pose.useDepth))
        }
        setRecipe({
          portrait: savedRecipe.portrait ?? null,
          characterAngles:savedRecipe.characterAngles,
          costume: savedRecipe.costume ?? null,
          pose: savedRecipe.pose ?? null,
          editBranch: savedRecipe.editBranch,
          privateLocal: savedRecipe.privateLocal===true ? true : undefined,
          workflowImages: savedRecipe.workflowImages ?? {},
          workflowImagesIdentity: savedRecipe.workflowImagesIdentity,
          extraImages: Array.isArray(savedRecipe.extraImages) ? savedRecipe.extraImages : [],
        })
      }
      if (Array.isArray(savedHistory) && historyRef.current === startingHistory) {
        const entries = showHistory(savedHistory)
        setPreviewUrl(() => entries.find(item => !item.importedWork)?.imageUrl || '')
      }
      const restoredTask = savedTask ? migrateActiveTask(savedTask) : null
      activeTaskRef.current = restoredTask
      setActiveTask(restoredTask)
      // Hydrating an existing editor is not itself a user edit.
      skipInitialSave.current = !!savedRecipe
      setIdbHydrated(true)
    }).catch(() => {
      if (!active) return
      initialRead.current = null
      setStorageError(true)
      toast.error(t('无法读取浏览器存储，已暂停生成以保护待确认任务；请恢复存储后刷新'))
    })
    return () => {
      active = false
    }
  }, [])

  function writeDraft(draft: StudioDraft, previous?: StudioDraft | null, auto = false) {
    const persist = draftWriter.current?.write ?? idbWriteMany
    const revision = ++saveRevision.current
    const write = draftWrites.current.catch(() => {}).then(() => {
      // Coalesce only superseded background writes. Explicit saves and undo remain ordered.
      if (auto && revision !== saveRevision.current) return
      return persist([
        [RECIPE_KEY, draft.recipe], [DRAFT_PROMPT_KEY, draft.prompt], [DRAFT_OPTIONS_KEY, draft.options],
        ...(previous === undefined ? [] : [[DRAFT_UNDO_KEY, previous] as const]),
        // Keep the original mix even across reloads and changing the setting several times.
        ...(previous && !previous.recipe.portrait?.settingCard && draft.recipe.portrait?.settingCard
          ? [[MIX_STASH, previous] as const] : []),
      ])
    })
    draftWrites.current = write
    return write
  }

  const saveEditor = useEffectEvent(() => {
    if (restoringDraft.current) return
    void writeDraft({ recipe, prompt: customPrompt, options: editorOptions(apiConfig) }, undefined, true)
      .catch(() => toast.error(t('配方保存失败，请检查浏览器存储空间')))
  })
  useEffect(() => {
    if (!idbHydrated) return
    let high = false
    return watchRuntime(() => {
      const pressure = runtimeSample()?.pressure
      const next = pressure === 'warning' || pressure === 'critical'
      if (next && !high) saveEditor()
      high = next
    })
  }, [idbHydrated])
  // Queue the write before a selected thumbnail is painted and a new page can open.
  useLayoutEffect(() => {
    if (!idbHydrated) return
    if (skipInitialSave.current) { skipInitialSave.current = false; return }
    saveEditor()
  }, [recipe, customPrompt, apiConfig, idbHydrated])

  useEffect(() => {
    if (!idbHydrated) return
    try { localStorage.setItem(RECIPE_KEY, JSON.stringify(recipeBackup(recipe))) } catch {}
  }, [recipe, idbHydrated])

  // Session-only by design. Persistent recipes, snapshots, work packs and backups
  // see only guideRequired=true, not the file bytes, name or a URL to the file.
  const [maskedGuide, setMaskedGuide] = useState<{ referenceId: string; provider: MaskedEditInput['cloudProvider']; file: Blob }>()
  const currentMask = recipe.editBranch?.target === 'mask' ? recipe.editBranch : undefined
  const activeMaskedGuide = currentMask?.guideRequired && maskedGuide?.referenceId === currentMask.referenceId &&
    maskedGuide.provider === currentMask.cloudProvider ? maskedGuide.file : undefined
  useEffect(() => {
    if (maskedGuide && !activeMaskedGuide) setMaskedGuide(current => current === maskedGuide ? undefined : current)
  }, [maskedGuide, activeMaskedGuide])

  const editorRef = useRef({ recipe, customPrompt, apiConfig, safeMode })
  useEffect(() => { editorRef.current = { recipe, customPrompt, apiConfig, safeMode } }, [recipe, customPrompt, apiConfig, safeMode])

  const applyDraft = async (make: (current: typeof editorRef.current) => StudioDraft, undo = false,
    validate: (draft:StudioDraft)=>Promise<void> = draft=>validateDraftImages(draft.recipe,undefined,recipeIsPrivate(draft.recipe,manualPrivacy.marks)), mode?:ContinueMode) => {
    if (!idbHydrated || restoringDraft.current) throw new Error('本地草稿正在读取或保存，请稍后重试。')
    restoringDraft.current = true
    try {
      const initial = editorRef.current
      const draft = make(initial)
      const candidate = { ...draft, recipe: await durableHistoryMedia(draft.recipe) }
      if (!undo) await validate(candidate)
      if (editorRef.current !== initial) throw new Error('当前草稿已更改，请先检查后再恢复。')
      const previous = undo ? null : { recipe: initial.recipe, prompt: initial.customPrompt, options: editorOptions(initial.apiConfig, true) }
      if(mode&&!supportsContinuation(candidate.recipe,mode))throw Error(t('当前配方不支持这种续创方式。'))
      await writeDraft(candidate, previous)
      if(mode)requestContinuation(candidate.recipe,mode)
      setUndoDraft(previous)
      referenceEdits.clear()
      setRecipe(candidate.recipe)
      setCustomPrompt(candidate.prompt)
      setPoseDepthModeState(Boolean(candidate.recipe.pose?.useDepth))
      setApiConfig(current => withEditorOptions(undo && candidate.previousComfyProfile ? { ...current, comfyuiParams:candidate.previousComfyProfile } : current, candidate.options))
      if (undo && candidate.previousComfyProfile) setComfyProfilePermit(undefined)
    } finally { restoringDraft.current = false }
  }
  const activateWorkflowProfile = async (profile: WorkflowProfile) => {
    if (!idbHydrated || restoringDraft.current || isGeneratingRef.current || activeTaskRef.current) {
      throw new Error(t('请先处理当前任务或草稿，再切换工作流配置。'))
    }
    if (profile.localOnly && editorRef.current.safeMode) throw new Error(t('请在确认成年并解锁后使用本机 18+ 配置。'))
    const issue = profileGraphIssue(profile.params)
    if (issue) throw new Error(issue)
    const initial = editorRef.current
    const previous: StudioDraft = { recipe:initial.recipe, prompt:initial.customPrompt,
      options:editorOptions(initial.apiConfig,true), previousComfyProfile:structuredClone(initial.apiConfig.comfyuiParams) }
    const nextComfy: ComfyUiParams = { ...profile.params, profileId:profile.id, profileLocalOnly:profile.localOnly }
    const next: ApiConfig = { ...initial.apiConfig, activeProvider:'comfyui', comfyuiParams:nextComfy }
    restoringDraft.current = true
    try {
      await draftWrites.current.catch(() => {})
      const switched = await idbUpdateMany([COMFY_STASH_KEY, RECIPE_KEY, DRAFT_PROMPT_KEY, DRAFT_OPTIONS_KEY, DRAFT_UNDO_KEY], ([stash]) => {
        if (editorRef.current !== initial) throw new Error(t('当前草稿已更改，请先检查后再恢复。'))
        const result = switchWorkflowReferences(initial.recipe,initial.apiConfig.comfyuiParams,nextComfy,Array.isArray(stash) ? stash as WorkflowStash[] : [])
        return { result: result.recipe, writes: [
          [COMFY_STASH_KEY, result.stashed], [RECIPE_KEY, result.recipe], [DRAFT_PROMPT_KEY, initial.customPrompt],
          [DRAFT_OPTIONS_KEY, editorOptions(next,true)], [DRAFT_UNDO_KEY,previous],
        ] }
      })
      setComfyProfilePermit(undefined)
      setUndoDraft(previous)
      referenceEdits.clear()
      setRecipe(switched)
      setApiConfig(current => ({ ...current, activeProvider:'comfyui', comfyuiParams:nextComfy }))
    } finally { restoringDraft.current = false }
  }

  async function chooseSetting(card:PortraitItem | null) {
    if (!manualPrivacy.ready || !idbHydrated || restoringDraft.current || isGeneratingRef.current || activeTaskRef.current)
      throw new Error(t('请先处理当前任务或草稿。'))
    const initial = editorRef.current
    if (initial.recipe.editBranch) throw new Error(t('请先退出编辑分支。'))
    const saved = !card && initial.recipe.portrait?.settingCard ? await idbRead<StudioDraft>(MIX_STASH) : undefined
    const marks = await readPrivacyMarks()
    await applyDraft(current => {
      if (current!==initial) throw new Error(t('草稿已改变，请重新选择。'))
      const options=editorOptions(current.apiConfig,true)
      if (!card) {
        if (!current.recipe.portrait?.settingCard) throw new Error(t('已经是自由组合。'))
        if (saved && current.safeMode && (recipeHasRestrictedReference(saved.recipe) || recipeIsPrivate(saved.recipe,marks)))
          throw new Error(t('请先解锁，再恢复原配方。'))
        return saved ?? {recipe:{portrait:null,costume:null,pose:current.recipe.pose,extraImages:[]},prompt:null,options}
      }
      const next=settingRecipe(card,current.recipe)
      if (current.safeMode && (recipeHasRestrictedReference(next) || recipeIsPrivate(next,marks)))
        throw new Error(t('此设定或姿势需要先解锁。'))
      return {recipe:next,prompt:null,options:{...options,hair:undefined,styleCardNote:undefined,sendStitchedSheet:false}}
    },false,async () => {
      // The selected sheet was decoded locally. Restoring a mix must also work
      // offline without fetching the URLs in the original mix just to switch.
    })
  }

  const captureCurrentDraft = () => {
    const current = editorRef.current
    return captureNamedDraft(current.recipe, current.customPrompt, current.apiConfig)
  }
  const saveCreativeCard=async (input:CaptureCreativeCard)=>{
    if (!idbHydrated || !manualPrivacy.ready) throw new Error(t('正在读取本机创作卡。'))
    const current=editorRef.current
    const marks=await readPrivacyMarks()
    if (editorRef.current!==current) throw new Error(t('当前草稿已更改，请先检查后再恢复。'))
    const selected = input.kind==='style' ? null : current.recipe[input.kind]
    const captured = await captureCreativeCard(input,current.recipe,current.apiConfig,marks,{id:'creative-'+crypto.randomUUID(),at:Date.now()})
    await idbUpdateMany([CREATIVE_CARDS_KEY,PRIVACY_MARKS_KEY],([stored,storedMarks])=>{
      const fresh=(storedMarks || {}) as PrivacyMarks
      if (editorRef.current!==current) throw new Error(t('当前草稿已更改，请先检查后再恢复。'))
      const card=recipeIsPrivate(current.recipe,fresh)?{...captured,privateLocal:true as const}:captured
      if (current.safeMode && (recipeIsPrivate(current.recipe,fresh) || Boolean(selected && recipeHasRestrictedReference(current.recipe)) || selected?.source==='fan')) {
        throw new Error(t('此创作卡需要解锁当前会话。'))
      }
      return {writes:[[CREATIVE_CARDS_KEY,appendCreativeCard(stored,card)]],result:undefined}
    })
  }

  const applyCreativeCard=async (id:string,revision:number,target?:{id:string;revision:number})=>{
    if (!idbHydrated || !manualPrivacy.ready || restoringDraft.current || isGeneratingRef.current) throw new Error(t('本地草稿正在读取或保存，请稍后重试。'))
    const selected={id,revision}
    const state=editorRef.current
    const card=currentCreativeCard(await idbRead(CREATIVE_CARDS_KEY),selected)
    const marks=await readPrivacyMarks()
    if (!creativeCardVisible(card,marks,state.safeMode)) throw new Error(t('此创作卡需要解锁当前会话。'))
    // Test only the replacement image. Other slots in the destination may be
    // untouched remote references; applying a card must not read them.
    if (card.kind!=='style') {
      const only:RecipeState={portrait:null,costume:null,pose:null,[card.kind]:card.ref}
      await validateDraftImages(only,undefined,true)
    }
    if (editorRef.current!==state || isGeneratingRef.current) throw new Error(t('当前草稿已更改，请先检查后再恢复。'))
    if (target) {
      await idbUpdateMany([CREATIVE_CARDS_KEY,NAMED_DRAFTS_KEY,PRIVACY_MARKS_KEY],([cards,drafts,rawMarks])=>{
        const latest=currentCreativeCard(cards,selected)
        const applied=applyCreativeToNamed(drafts as NamedDraft[]|undefined,target,latest,(rawMarks || {}) as PrivacyMarks,editorRef.current.safeMode,Date.now())
        return {writes:[[NAMED_DRAFTS_KEY,applied]],result:undefined}
      })
      return
    }
    const latest=currentCreativeCard(await idbRead(CREATIVE_CARDS_KEY),selected)
    const fresh=await readPrivacyMarks()
    if (editorRef.current!==state || isGeneratingRef.current) throw new Error(t('当前草稿已更改，请先检查后再恢复。'))
    await applyDraft(current=>projectCreativeCard({recipe:current.recipe,prompt:current.customPrompt,options:editorOptions(current.apiConfig,true)},latest,fresh,current.safeMode),false,async()=>{})
  }

  const removeCreativeCard=async (id:string,revision:number)=>{
    await idbUpdateMany([CREATIVE_CARDS_KEY,PRIVACY_MARKS_KEY],([rows,rawMarks])=>{
      const card=currentCreativeCard(rows,{id,revision})
      if (!creativeCardVisible(card,(rawMarks || {}) as PrivacyMarks,editorRef.current.safeMode)) throw new Error(t('此创作卡需要解锁当前会话。'))
      return { writes:[[CREATIVE_CARDS_KEY,readableCreativeCards(rows).filter(row=>row.id!==id)]], result:undefined }
    })
  }

  const setDraftPrivate = async (value:boolean) => {
    if (!idbHydrated || !manualPrivacy.ready || restoringDraft.current) throw new Error(t('无法保存此隐私标签。'))
    restoringDraft.current=true
    try {
      const current=editorRef.current
      const next:RecipeState={...current.recipe,privateLocal:value ? true : undefined}
      await writeDraft({ recipe:next,prompt:current.customPrompt,options:editorOptions(current.apiConfig,true) })
      setRecipe(next)
    } finally { restoringDraft.current=false }
  }
  const restoreNamedDraft = async (row: NamedDraft) => {
    const marks=await readPrivacyMarks()
    reviewedDraft(await idbRead<NamedDraft[]>(NAMED_DRAFTS_KEY),row)
    const flagged=isMarked(marks,'draft',row.id) || recipeIsPrivate(row.draft.recipe,marks)
    if (flagged && editorRef.current.safeMode) throw new Error(t('这份草稿含私密内容，请先解锁当前会话。'))
    return applyDraft(current=>prepareNamedDraft(flagged ? {...row,draft:{...row.draft,recipe:{...row.draft.recipe,privateLocal:true}}} : row,current.apiConfig,current.safeMode))
  }
  const restoreHistoryDraft = async (item: GenerationHistoryItem, mode?:ContinueMode) => {
    const effective=effectiveOutputPrivacy(item,await readPrivacyMarks())
    if (effective.privateLocal && editorRef.current.safeMode) throw new Error(t('这份草稿含私密内容，请先解锁当前会话。'))
    return applyDraft(current=>{
      const draft=historyDraft(effective,current.apiConfig,current.safeMode)
      return effective.privateLocal ? {...draft,recipe:{...draft.recipe,privateLocal:true}} : draft
    },false,undefined,mode)
  }
  const restoreProjectDraft = async (projectId:string,assetId:string) => {
    if(isGeneratingRef.current || activeTaskRef.current)throw new Error(t('请先处理当前待确认任务。'))
    const artifact=await readProjectWork(projectId,assetId,editorRef.current.safeMode)
    if(!artifact.draft)throw new Error(t('此选片没有完整可恢复的配方。'))
    return applyDraft(current=>{
      if(current.safeMode&&artifact.output.privateLocal)throw new Error(t('这份草稿含私密内容，请先解锁当前会话。'))
      const draft=artifact.draft!
      if(draft.options.activeProvider==='comfyui' && draft.options.parameters?.comfyui?.workflowId!==workflowIdentity(current.apiConfig.comfyuiParams.workflowJson)){
        throw new Error(t('请先加载原 ComfyUI 工作流；项目不会替换当前连接。'))
      }
      return draft
    },false,draft=>validateDraftImages(draft.recipe,undefined,true))
  }
  const startEditBranch = async (parentId:string,choices:EditBranchChoices) => {
    const marks=await readPrivacyMarks()
    return applyDraft(current=>{
      const parent=historyRef.current.find(item=>item.id===parentId)
      if (!parent) throw new Error(t('原成片已不在历史记录中。'))
      return makeEditBranch(effectiveOutputPrivacy(parent,marks),current.apiConfig,choices,current.safeMode,crypto.randomUUID())
    })
  }
  const startMaskedEditBranch = async (parentId:string,input:MaskedEditInput,prompt?:string,guide?:File,sourceBinding?:ContactMaskSource|SurveyOrigin) => {
    const marks=await readPrivacyMarks()
    const referenceId = crypto.randomUUID()
    const preparedGuide = guide ? await prepareMaskedGuide(guide) : undefined
    await applyDraft(current=>{
      const parent=historyRef.current.find(item=>item.id===parentId)
      if (!parent) throw new Error(t('原成片已不在历史记录中。'))
      if(sourceBinding && 'surveyItem' in sourceBinding) {
        if(!sameSurveySource(sourceBinding,parent)) throw new Error(t('原成片已更改，请重新框选。'))
      } else if(sourceBinding){
        const review=historyRef.current.find(item=>item.id===sourceBinding.itemId)
        if(!review||outputIsPrivate(effectiveOutputPrivacy(review,marks))||!verifyContactMaskOrigin(sourceBinding,review,parent,input))
          throw new Error(t('无法继续：原图或蒙版校验未通过。'))
      }
      return makeMaskedEditBranch(effectiveOutputPrivacy(parent,marks),current.apiConfig,input,current.safeMode,referenceId,prompt,Boolean(preparedGuide))
    })
    setMaskedGuide(preparedGuide ? { referenceId, provider: input.cloudProvider, file: preparedGuide } : undefined)
  }
  const reattachMaskedGuide = async (file:File) => {
    const now=editorRef.current
    const branch=now.recipe.editBranch
    if (branch?.target !== 'mask' || !branch.guideRequired || !branch.cloudProvider ||
        now.apiConfig.activeProvider !== branch.cloudProvider) throw new Error(t('当前草稿不接收引导图。'))
    const png=await prepareMaskedGuide(file)
    if (editorRef.current.recipe.editBranch !== branch || editorRef.current.apiConfig.activeProvider !== branch.cloudProvider) throw new Error(t('当前草稿不接收引导图。'))
    setMaskedGuide({referenceId:branch.referenceId,provider:branch.cloudProvider,file:png})
  }
  const undoHistoryDraft = async () => {
    if (!undoDraft) return
    if (safeMode && (recipeHasRestrictedReference(undoDraft.recipe) || recipeIsPrivate(undoDraft.recipe,await readPrivacyMarks()))) throw new Error('安全模式下不能撤销到包含敏感素材的草稿。')
    await applyDraft(() => undoDraft, true)
  }

  useEffect(() => {
    try {
      localStorage.setItem(CFG_KEY, JSON.stringify(apiConfig))
    } catch {}
  }, [apiConfig])

  useEffect(() => {
    try {
      if (safeMode) sessionStorage.removeItem(UNLOCK_SESSION_KEY)
      else sessionStorage.setItem(UNLOCK_SESSION_KEY,'unlocked')
      if (!lockOnStartup) localStorage.setItem(SAFE_MODE_KEY,String(safeMode))
    } catch {}
  },[safeMode,lockOnStartup])
  const setLockOnStartup=(value:boolean)=>{
    try { localStorage.setItem(STARTUP_LOCK_KEY,String(value));setLockOnStartupState(value) }
    catch { toast.error(t('无法保存此隐私标签。')) }
  }

  const requestUnlockNsfw = (onUnlocked?: () => void) => {
    if (!safeMode) {
      onUnlocked?.()
      return
    }
    pendingUnlockCbRef.current = onUnlocked || null
    setAgeGateOpen(true)
  }

  const confirmUnlockNsfw = () => {
    setSafeMode(false)
    setAgeGateOpen(false)
    toast.success(t('已解锁 18+ 完整图库模式'))
    const cb = pendingUnlockCbRef.current
    pendingUnlockCbRef.current = null
    cb?.()
  }

  const toggleSafeMode = () => {
    if (safeMode) {
      requestUnlockNsfw()
    } else {
      setSafeMode(true)
      toast.success(t('已开启安全模式（已隐藏 18+ 敏感分类）'))
    }
  }

  const setPortrait = (portrait: PortraitItem | null) => referenceEdits.apply(recipe,{portrait}) ? undefined : false
  const omitCharacterAngles=()=>{referenceEdits.apply(recipe,{characterAngles:undefined})}
  const setCostume = (costume: CostumeItem | null) => referenceEdits.apply(recipe,{costume}) ? undefined : false
  const setPose = (pose: PoseItem | null) => referenceEdits.apply(recipe,{pose}) ? undefined : false

  const setPoseDepthMode = (val: boolean) => {
    const pose=recipe.pose && recipe.pose.source!=='upload' ? {...recipe.pose,useDepth:val} : recipe.pose
    if(!referenceEdits.apply(recipe,{pose},undefined,val))return false
  }

  const toggleRecipePoseDepth = () => {
    const next = !(recipe.pose?.useDepth ?? poseDepthMode)
    if(setPoseDepthMode(next)===false)return
    toast.success(next ? t('已切换姿势图为：深度图 (Depth)') : t('已切换姿势图为：素体白模'))
  }

  const togglePortrait = (item: PortraitItem) => {
    const remove = recipe.portrait?.id === item.id
    if(setPortrait(remove ? null : item)===false)return
    toast.success(remove ? t('已移除人像') : t('已选人像：{name}', { name: portraitStyle(item) }))
  }
  const toggleCostume = (item: CostumeItem) => {
    const remove = recipe.costume?.id === item.id && (recipe.costume.selectedView || 'front') === (item.selectedView || 'front')
    if(setCostume(remove ? null : item)===false)return
    toast.success(remove ? t('已移除服装') : t('已选服装：{name}', { name: costumeName(item) }))
  }
  const togglePose = (item: PoseItem) => {
    const useDepth = item.source === 'upload' ? false : (item.useDepth ?? poseDepthMode)
    const remove = recipe.pose?.id === item.id && Boolean(recipe.pose?.useDepth) === useDepth
    if(setPose(remove ? null : { ...item, useDepth })===false)return
    const description = item.角度
      ? t('已选姿势：{name}（{angle}）', { name: poseName(item), angle: `${term(item.角度)}${useDepth ? t(' · 深度图') : ''}` })
      : t('已选姿势：{name}', { name: poseName(item) })
    toast.success(remove ? t('已移除姿势') : description)
  }

  const addExtraImage = (item: { name: string; url: string; id?: string }) => {
    if (recipe.portrait?.settingCard) {toast.info(t('角色设定仅使用设定卡与姿势。'));return}
    const newImg: ExtraReferenceImage = {
      id: item.id || crypto.randomUUID(),
      name: item.name || '附加参考',
      url: item.url,
    }
    setRecipe((r) => ({
      ...r,
      extraImages: [...(r.extraImages || []), newImg],
    }))
    toast.success(t('已添加附加参考图'))
  }

  const moveExtraImage = (id: string, direction: -1 | 1) => {
    setRecipe(current => moveExtraReference(current, id, direction))
  }

  const removeExtraImage = (id: string) => {
    setRecipe((r) => ({
      ...r,
      extraImages: (r.extraImages || []).filter((x) => x.id !== id),
      editBranch: (r.editBranch?.target === 'extra' || r.editBranch?.target === 'mask') && r.editBranch.referenceId === id ? undefined : r.editBranch,
    }))
  }

  const updateExtraPurpose=(id:string,purpose:ExtraReferenceImage['purpose'])=>{
    setRecipe(r=>{
      if(r.editBranch||!r.extraImages||r.extraImages.filter(x=>x.id===id&&!x.role).length!==1)return r
      return {...r,extraImages:r.extraImages.map(x=>x.id===id?{...x,purpose}:x)}
    })
  }

  const updateExtraImageName = (id: string, name: string) => {
    setRecipe((r) => ({
      ...r,
      extraImages: (r.extraImages || []).map((x) => (x.id === id ? { ...x, name } : x)),
    }))
  }

  const setWorkflowImage = (nodeId: string, image: ExtraReferenceImage | null, identity: string) => {
    if (identity !== workflowIdentity(apiConfig.comfyuiParams.workflowJson)) return
    const node=parseParameterWorkflow(apiConfig.comfyuiParams.workflowJson)?.[nodeId]
    if (node && angleNodeKind(node)) return
    setRecipe((r) => {
      const workflowImages = r.workflowImagesIdentity === identity ? { ...r.workflowImages } : {}
      if (image) workflowImages[nodeId] = image
      else delete workflowImages[nodeId]
      return { ...r, workflowImages, workflowImagesIdentity: identity,
        editBranch: r.editBranch?.target === 'workflow' && r.editBranch.nodeId === nodeId && image?.id !== r.editBranch.referenceId ? undefined : r.editBranch }
    })
  }

  const activeComfyParams = apiConfig.comfyuiParams
  useEffect(() => {
    if (!idbHydrated) return
    const cp = activeComfyParams
    const identity = workflowIdentity(cp.workflowJson)
    const workflow = parseParameterWorkflow(cp.workflowJson)
    const mapped = [cp.portraitNodeId, cp.costumeNodeId, cp.poseNodeId, cp.stitchedNodeId]
    const ids = new Set(Object.entries(workflow || {}).filter(([id, node]) => !mapped.includes(id) && !angleNodeKind(node) && typeof node.inputs.image === 'string').map(([id]) => id))
    // IndexedDB 恢复与工作流变更同步时清理失效映射。
    // oxlint-disable-next-line react/set-state-in-effect
    setRecipe((r) => {
      const entries = Object.entries(r.workflowImages || {})
      const kept = r.workflowImagesIdentity === identity ? entries.filter(([id]) => ids.has(id)) : []
      if (entries.length === kept.length && r.workflowImagesIdentity === identity) return r
      return { ...r, workflowImages: Object.fromEntries(kept), workflowImagesIdentity: identity }
    })
  }, [activeComfyParams, idbHydrated])

  const clearRecipe = () => {
    if(draftLocked){
      if(!window.confirm(t('从空白配方开始？解锁后可撤销恢复原草稿。')))return
      void applyDraft(current=>({
        recipe:{portrait:null,costume:null,pose:null,extraImages:[]},
        options:{...editorOptions(current.apiConfig),hair:undefined,styleCardNote:undefined},prompt:null,
      })).then(()=>setPhotoLocks(noLocks)).catch(()=>toast.error(t('存储空间不足，已保留原来的草稿。')))
      return
    }
    if(!canChangeRecipe())return
    if(photoSlots.some(k=>lockRef.current[k]&&recipe[k])&&!window.confirm('包含已固定的参考，确认清空并解锁吗？'))return
    setPhotoLocks(noLocks)
    referenceEdits.clear()
    setRecipe({ portrait: null, costume: null, pose: null, extraImages: [] })
    toast.success(t('已清空配方'))
  }

  const randomizeRecipe = (pools: { portraits?: PortraitItem[]; costumes?: CostumeItem[]; poses?: PoseItem[] }) => {
    if(!canChangeRecipe())return
    if (recipe.portrait?.settingCard) {
      randomizeSlot('pose','all',pools)
      return
    }
    if(photoSlots.every(k=>lockRef.current[k])){toast.info('三项参考均已固定');return}
    const canUse = (item: PortraitItem|CostumeItem|PoseItem) => !safeMode || !isMarked(manualPrivacy.marks,'asset',item.id)
    const posePool=(pools.poses||[]).filter(p=>canUse(p)&&!skippedPose(p)&&(!safeMode||!isNsfwPose(p)))
    const upstreamCostumes=(pools.costumes||[]).filter(c=>canUse(c)&&!c.source&&c.一级分类!=='二次元'&&(!safeMode||!isNsfwCostume(c)))
    const costumePool = upstreamCostumes.length ? upstreamCostumes
      : (pools.costumes || []).filter(c=>canUse(c)&&c.source==='system'&&!isNsfwCostume(c))
    function draw<T extends {id:string}>(pool:T[],current:T|null,slot:PhotoSlot) {
      if(lockRef.current[slot])return current
      const choices=pool.filter(item=>item.id!==current?.id)
      return choices.length?choices[Math.floor(Math.random()*choices.length)]:current
    }
    const portrait=draw((pools.portraits||[]).filter(canUse),recipe.portrait,'portrait')
    const costume=draw(costumePool,recipe.costume,'costume')
    const nextPose=draw(posePool,recipe.pose,'pose')
    if (portrait===recipe.portrait && costume===recipe.costume && nextPose===recipe.pose) {
      toast.info(t('没有其他可用素材'));return
    }
    const pose=nextPose===recipe.pose||!nextPose?recipe.pose:{...nextPose,useDepth:nextPose.source!=='upload'&&poseDepthMode}
    if(!referenceEdits.apply(recipe,{portrait,costume,pose}))return
    toast.success(safeMode ? t('已随机抽取一套角色配方（安全模式）') : t('已随机抽取一套角色配方'))
  }

  const randomizeSlot = (slot: ReferenceSlot, scope: RandomScope, pools: ReferencePools, expectedId?: string | null) => {
    if(!canChangeRecipe())return
    if (recipe.portrait?.settingCard && slot!=='pose') return
    if(lockRef.current[slot]){toast.info("请先解锁此参考");return}
    const current = randomContext.current
    if (expectedId !== undefined && (current.recipe[slot]?.id ?? null) !== expectedId) {
      toast.info(t('参考已更改，本次换样已取消'))
      return
    }
    const visible=(item:{id:string})=>!current.safeMode||!isMarked(manualPrivacy.marks,'asset',item.id)
    const next = randomSlot(current.recipe, slot, scope, {
      ...pools,
      portraits: (pools.portraits || []).filter(visible),
      costumes: (pools.costumes || []).filter(item=>visible(item)&&(!current.safeMode||!isNsfwCostume(item))),
      poses: (pools.poses || []).filter(item=>visible(item)&&!skippedPose(item)&&(!current.safeMode||!isNsfwPose(item))),
    }, current.poseDepthMode)
    if (!next) {
      toast.info(scope === 'similar' ? t('没有其他同类素材，可切到“全部”再试') : t('没有其他可用素材'))
      return
    }
    if(!referenceEdits.apply(current.recipe,{[slot]:next[slot]}))return
    toast.success(t('已更换{slot}，其他参考保持不变', { slot: t({ portrait: '人像', costume: '服装', pose: '姿势' }[slot]) }))
  }

  const updateApiConfig = (patch: Partial<ApiConfig>) => {
    setApiConfig((prev) => {
      const next = { ...prev, ...patch }
      if (patch.activeProvider && patch.useProxy === undefined) {
        next.useProxy = shouldEnableProxyByDefault(patch.activeProvider)
      }
      return next
    })
  }

  const updateProviderConfig = (provider: ImageProviderId, patch: Partial<ProviderEndpointConfig>) => {
    setApiConfig((prev) => ({
      ...prev,
      providers: {
        ...prev.providers,
        [provider]: {
          ...prev.providers[provider],
          ...patch,
        },
      },
      ...(provider === 'pixai' && patch.model ? { pixaiParams: { ...prev.pixaiParams, mode: 'default' as const } } : {}),
    }))
  }

  const updatePixAiParams = (patch: Partial<PixAiParams>) => {
    setApiConfig((prev) => ({ ...prev, pixaiParams: { ...prev.pixaiParams, ...patch } }))
  }

  const updateSeedanceParams = (model: string, patch: SeedanceParams) => {
    setApiConfig((prev) => ({ ...prev, seedanceParams: { ...prev.seedanceParams, [model]: { ...prev.seedanceParams[model], ...patch } } }))
  }

  const updateGptParams = (patch: Partial<GptParams>) => {
    setApiConfig((prev) => ({ ...prev, gptParams: { ...prev.gptParams, ...patch } }))
  }

  const updateGeminiParams = (patch: Partial<GeminiParams>) => {
    setApiConfig((prev) => ({ ...prev, geminiParams: { ...prev.geminiParams, ...patch } }))
  }

  const updateQwenParams = (patch: Partial<QwenParams>) => {
    setApiConfig((prev) => ({ ...prev, qwenParams: { ...prev.qwenParams, ...patch } }))
  }

  const updateDoubaoParams = (patch: Partial<DoubaoParams>) => {
    setApiConfig((prev) => ({ ...prev, doubaoParams: { ...prev.doubaoParams, ...patch } }))
  }

  const updateComfyUiParams = (patch: Partial<ComfyUiParams>) => {
    setApiConfig((prev) => ({ ...prev, comfyuiParams: { ...prev.comfyuiParams, ...patch } }))
  }

  const persistHistory = (update: (current: GenerationHistoryItem[]) => GenerationHistoryItem[]) => {
    const write = historyWrites.current.catch(() => {}).then(async () => {
      let stale: HistoryEntryChanged | undefined
      const next = await idbUpdate<GenerationHistoryItem[]>(HISTORY_KEY, saved => {
        const current = saved ?? legacyHistory.current
        try { return update(current) }
        catch (error) {
          if (!(error instanceof HistoryEntryChanged)) throw error
          // Refresh this tab from the same transaction without a put or rebroadcast.
          stale = error
          return current
        }
      })
      showHistory(next)
      if (stale) throw stale
      historyChannel.current?.postMessage(null)
    })
    historyWrites.current = write
    return write
  }
  const appendHistory = async (item: GenerationHistoryItem, signal?: AbortSignal) => {
    const stored = await storeHistoryImage(item)
    return persistHistory(current => {
      signal?.throwIfAborted()
      return addHistoryRecord(current, stored)
    })
  }
  const addHistory = (item: Omit<GenerationHistoryItem, 'id' | 'createdAt'>) => {
    void appendHistory({ ...item, id: crypto.randomUUID(), createdAt: Date.now() }).catch(() => toast.error(t('历史记录保存失败')))
  }
  const importWork = async (item: Awaited<ReturnType<typeof inspectWorkPack>>) => {
    if (!idbHydrated) throw new Error('正在读取历史记录…')
    const stored = await storeHistoryImage({ ...item, createdAt: Date.now(), recipeSummary: t('本地资料包作品') })
    await persistHistory(current => {
      if (editorRef.current.safeMode && item.importedWork.restricted) {
        throw new Error('安全模式下不能导入或导出标记为敏感的资料包。')
      }
      if (current.some(row => row.id === item.id)) throw new Error('这份资料包已在历史中。')
      return addHistoryRecord(current, stored)
    })
  }
  const retainHistoryItem = (item: GenerationHistoryItem, retained: boolean) =>
    persistHistory(current => retainHistoryRecord(current, item.id, retained, item.createdAt))
  const removeHistoryItem = (item: GenerationHistoryItem) => {
    void persistHistory(current => removeHistoryRecord(current, item))
      .then(() => toast.success(t('已删除该条记录')))
      .catch(error => toast.error(t(error instanceof HistoryEntryChanged ? error.message : '删除失败')))
  }
  const cleanTemporaryHistory=(preview:CleanupPreview,ids:string[])=>{
    const work=historyWrites.current.catch(()=>{}).then(async()=>{
      await draftWrites.current.catch(()=>{})
      const next=await commitCleanup(preview,ids,editorRef.current.safeMode)
      showHistory(next)
      historyChannel.current?.postMessage(null)
    })
    historyWrites.current=work
    return work
  }
  const legacyProvider = activeTask?.task?.provider ?? activeTask?.provider
  const seedanceBatch = useSeedanceBatch(apiConfig, idbHydrated &&
    ((!activeTask && !isGenerating) || isRunningHubProvider(legacyProvider)),
    (item) => appendHistory(item),
    { safeMode, legacyProvider: isRunningHubProvider(legacyProvider) ? legacyProvider : undefined })
  const libraryAccess = { safeMode, ready: manualPrivacy.ready, marks: manualPrivacy.marks, syncStored: manualPrivacy.syncStored }
  const customFaces = useCustomReferences('portrait', libraryAccess)
  const customCostumes = useCustomReferences('costume', libraryAccess)
  const fanCostumes = useFanCostumes()
  const customPoses = useCustomReferences('pose', libraryAccess)
  const shortcuts = useReferenceShortcuts()
  const lastSelection = useRef<Partial<Record<ReferenceSlot, string>> | null>(null)
  const logRecentSelection = useEffectEvent(() => {
    const selections = {} as Partial<Record<ReferenceSlot, ReferenceShortcut>>
    for (const slot of ['portrait', 'costume', 'pose'] as const) {
      const item = recipe[slot]
      if (!item) continue
      selections[slot] = { id: item.id, source: item.source === 'upload' ? 'custom' : item.source === 'fan' ? 'fan' : 'builtin' }
    }
    const previous = lastSelection.current
    lastSelection.current = Object.fromEntries(Object.entries(selections).map(([slot, entry]) => [slot, shortcutKey(entry)]))
    // Restoring the current recipe when the app launches is not a new selection.
    if (previous === null) return
    for (const slot of ['portrait', 'costume', 'pose'] as const) {
      const selected = selections[slot]
      if (!selected || shortcutKey(selected) === previous[slot]) continue
      // Visibility changes, delayed hydration and switching safe mode are not user selections.
      if (selected.source === 'custom') {
        const items = { portrait: customFaces.items, costume: customCostumes.items, pose: customPoses.items }[slot]
        if (!items.some(item => item.id === selected.id)) continue
      }
      void shortcuts.update(slot, 'recent', selected).catch(() => {})
    }
  })
  useEffect(() => {
    if (idbHydrated) logRecentSelection()
  }, [idbHydrated, recipe.portrait, recipe.costume, recipe.pose])


  const refreshStitchPreview = async () => {
    try {
      const url = await stitchRecipeCanvas(recipe)
      setPreviewUrl(url)
      toast.success(t('已合成参考拼图'))
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t('拼图失败'))
    }
  }

  const saveActive = async (value: ActiveTask | null) => {
    await idbWrite(TASK_KEY, value)
    activeTaskRef.current = value
    setActiveTask(value)
  }
  const completeGeneration = async (result: {imageUrl: string; sourceImageUrl?: string; modelUsed: string; providerUsed: ImageProviderId}, record: ActiveTask, signal: AbortSignal) => {
    signal.throwIfAborted()
    const sourceRecipe = record.snapshot?.recipe
    const imageUrl = sourceRecipe?.editBranch?.target === 'mask' ? await finalizeInpaint(sourceRecipe, result.imageUrl) : await durableImage(result.imageUrl)
    signal.throwIfAborted()
    const id = taskHistoryId(record.task)
    await appendHistory({ id, createdAt: Date.now(), imageUrl, sourceImageUrl: sourceRecipe?.editBranch?.target === 'mask' ? undefined : result.sourceImageUrl, provider: result.providerUsed, model: result.modelUsed, prompt: record.prompt, recipeSummary: record.summary, snapshot: record.snapshot }, signal)
    signal.throwIfAborted()
    setPreviewUrl(historyRef.current.find(entry=>entry.id===id)?.imageUrl || '')
    await saveActive(null)
    toast.success(t('角色图已完成并保存'))
  }
  const resumeGeneration = async () => {
    const record = activeTaskRef.current
    if (!record?.task || isGeneratingRef.current) return
    isGeneratingRef.current = true
    setIsGenerating(true)
    setGenerationError('')
    const controller = new AbortController()
    trackingRef.current = controller
    try {
      await saveActive({ ...record, paused: false })
      const task = record.task
      const providerConnection = apiConfig.providers[task.provider ?? 'comfyui']
      const currentKey = 'localOnly' in task && task.localOnly && providerConnection.baseUrl.trim().replace(/\/+$/, '') !== task.baseUrl ? '' : providerConnection.apiKey
      const tracking = { apiKey: currentKey, onProgress: setGenerationProgress, signal: controller.signal }
      const result = task.provider === 'seedance'
        ? await resumeSeedanceTask({ ...tracking, task })
        : task.provider === 'pixai'
          ? await resumePixAiTask({ ...tracking, task })
          : 'promptId' in task
            ? await resumeComfyTask({ ...tracking, task, timeoutSec: apiConfig.comfyuiParams.timeoutSec })
            : await resumeRunningHubTask({ ...tracking, task })
      controller.signal.throwIfAborted()
      await completeGeneration(result, record, controller.signal)
    } catch (e) {
      if (clearedOnTaskError(e)) { try { await saveActive(null) } catch { toast.error(t('任务记录清除失败')) } }
      if (!controller.signal.aborted) setGenerationError(e instanceof Error ? e.message : t('无法确认任务状态，记录已保留'))
    }
    finally { isGeneratingRef.current = false; setIsGenerating(false) }
  }
  const stopTracking = async () => {
    trackingRef.current?.abort()
    const record = activeTaskRef.current
    if (!record) return
    try { await saveActive({ ...record, paused: true }); setGenerationError(t('已暂停本地跟踪，任务记录已保留；服务器任务继续执行')) }
    catch { toast.error(t('暂停状态保存失败，原任务记录仍保留')) }
  }
  const abandonTask = async () => {
    if (isGeneratingRef.current) return
    if (!window.confirm(t('放弃本地恢复记录？这不会取消服务器任务，重新生成可能再次扣除额度。'))) return
    try { await saveActive(null); setGenerationError(t('已放弃本地记录；服务器任务可能仍在执行')) }
    catch { toast.error(t('任务记录清除失败')) }
  }
  const recoverProviderTask = async (taskId: string) => {
    const record = activeTaskRef.current
    if (!record || record.task || isGeneratingRef.current) return
    const provider = record.provider
    if (provider !== 'pixai' && provider !== 'seedance' && !isRunningHubProvider(provider)) return
    const id = taskId.trim()
    if (!(isRunningHubProvider(provider) ? isRunningHubTaskId(id) : isSeedanceTaskId(id))) { toast.error(t('任务编号格式无效')); return }
    const model = record.snapshot?.models[provider]?.model
    try {
      const task = provider === 'seedance'
        ? { provider, taskId: id, baseUrl: record.baseUrl && isSeedanceOrigin(record.baseUrl) ? record.baseUrl : SEEDANCE_BASE_URL, model: model || DEFAULT_SEEDANCE_MODEL.value, submittedAt: Date.now() } as const
        : isRunningHubProvider(provider)
          ? { provider, taskId: id, baseUrl: RUNNINGHUB_APPS[provider].origin, model: RUNNINGHUB_MODEL_NAME, submittedAt: Date.now() } as const
          : { provider, taskId: id, baseUrl: record.baseUrl || PROVIDER_META.pixai.defaultBaseUrl, model: model || PIXAI_MODEL, submittedAt: Date.now(), useProxy: true } as const
      await saveActive({ ...record, unknown: false, task })
      await resumeGeneration()
    } catch { toast.error(t('恢复记录保存失败')) }
  }
  const resumeOnActivation = useEffectEvent(() => { void resumeGeneration() })
  // 刷新、重新激活与恢复联网只查询已有任务，不重新提交。
  useEffect(() => {
    if (!idbHydrated) return
    const resume = () => {
      if (document.visibilityState === 'visible' && activeTaskRef.current?.task && !activeTaskRef.current.paused && !isGeneratingRef.current) resumeOnActivation()
    }
    resume()
    window.addEventListener('online', resume)
    document.addEventListener('visibilitychange', resume)
    return () => { window.removeEventListener('online', resume); document.removeEventListener('visibilitychange', resume) }
  }, [idbHydrated, apiConfig.providers.comfyui.apiKey, apiConfig.providers.pixai.apiKey, apiConfig.providers.seedance.apiKey, apiConfig.providers['runninghub-cn'].apiKey, apiConfig.providers['runninghub-global'].apiKey])
  useEffect(() => () => trackingRef.current?.abort(), [])
  useEffect(listenForDesktopRestart, [])
  const startGeneration = async (overridePrompt?: string) => {
    if (limitNewSubmissions()) { toast.error(t('内存压力过高，请稍后再生成。已提交的任务不受影响。')); return }
    if (!idbHydrated || !manualPrivacy.ready || isGeneratingRef.current || seedanceBatch.busy) return
    if (activeTaskRef.current) { toast.error(t('存在待确认任务，请先恢复或明确放弃记录')); return }
    const configSnapshot = apiConfig
    let diskMarks:PrivacyMarks
    try { diskMarks=await readPrivacyMarks() } catch { toast.error(t('无法核验本地隐私标签；没有提交。'));return }
    if (isGeneratingRef.current || activeTaskRef.current || editorRef.current.recipe!==recipe || editorRef.current.apiConfig!==configSnapshot) return
    if (skippedPose(recipe.pose)) { toast.error(t('此视角已跳过，请换一个或在动作姿势库中恢复。')); return }
    const isPrivate=recipeIsPrivate(recipe,diskMarks)
    const privacyFault=isPrivate ? privateLocalIssue(configSnapshot,recipe,window.location.origin,editorRef.current.safeMode) : undefined
    if (privacyFault) { toast.error(privacyFault);return }
    const captured:RecipeState=isPrivate ? {...recipe,privateLocal:true} : recipe
    const recipeSnapshot = (['pixai', 'seedance'].includes(apiConfig.activeProvider) || isRunningHubProvider(apiConfig.activeProvider)) ? { ...captured, workflowImages: {}, workflowImagesIdentity: undefined } : captured
    const textOnly = configSnapshot.activeProvider === 'comfyui' && configSnapshot.comfyuiParams.inputMode === 't2i'
    const rawPrompt = customPrompt ?? (textOnly || recipeSnapshot.editBranch ? '' : buildStudioRecipePrompt(recipeSnapshot, configSnapshot, configSnapshot.activeProvider === 'comfyui' && recipeSnapshot.workflowImagesIdentity === workflowIdentity(configSnapshot.comfyuiParams.workflowJson) ? Object.values(recipeSnapshot.workflowImages || {}) : []))
    const finalPrompt = overridePrompt ?? styleCardPrompt(replaceHairLayer(rawPrompt,recipeSnapshot,configSnapshot),configSnapshot.stylePreset,configSnapshot.styleCardNote,customPrompt!==null)
    if (recipeSnapshot.editBranch?.target !== 'mask' && !comfyProfileReady(configSnapshot, comfyProfilePermit)) {
      toast.error(t('当前工作流配置尚未通过本次检查；未提交。'))
      return
    }
    const protectsLora = configSnapshot.activeProvider === 'comfyui' && configSnapshot.comfyuiParams.profileLocalOnly === true && recipeSnapshot.editBranch?.target !== 'mask'
    if (protectsLora) {
      const issue = safeMode ? t('请在确认成年并解锁后使用本机 18+ 配置。') : localLoraRecipeIssue(configSnapshot,recipeSnapshot,window.location.origin)
      if (issue) { toast.error(issue); return }
    }
    const branchError = safeMode && recipeHasRestrictedReference(recipeSnapshot) ? t('当前安全模式限制了队列中的参考图；没有提交。') : editBranchIssue(recipeSnapshot, configSnapshot, finalPrompt)
    if (branchError) { toast.error(branchError); return }
    if (currentMask?.guideRequired && !activeMaskedGuide) { toast.error(t('引导图未随草稿保存，请重新选择后再生成。')); return }
    let record: ActiveTask = { provider: configSnapshot.activeProvider, baseUrl: configSnapshot.providers[configSnapshot.activeProvider].baseUrl, prompt: finalPrompt, summary: [recipeSnapshot.portrait?.发型名称, recipeSnapshot.costume?.服装名称, recipeSnapshot.pose?.姿势名称].filter(Boolean).join(' + ') || '自定义合成' }
    isGeneratingRef.current = true
    setIsGenerating(true)
    setGeneratingModel(PROVIDER_META[configSnapshot.activeProvider].models.find((model) => model.value === configSnapshot.providers[configSnapshot.activeProvider].model)?.label || PROVIDER_META[configSnapshot.activeProvider].shortName)
    setGenerationError('')
    setGenerationProgress(null)
    let releaseSubmission: (() => void) | undefined
    let releaseSingle: (() => void) | undefined
    const controller = new AbortController()
    trackingRef.current = controller
    try {
      releaseSingle = await reserveSingleGeneration()
      if (!releaseSingle || await idbRead<ActiveTask>(TASK_KEY)) { toast.error(t('已有生成任务或未确认回执，请先处理。')); return }
      releaseSubmission = await beginSubmission()
      if (!releaseSubmission) { toast.error(t('正在安全重启，暂不提交新任务。')); return }
      record.snapshot = await snapshotGeneration(recipeSnapshot, configSnapshot, finalPrompt, {privateLocal:isPrivate})
      controller.signal.throwIfAborted()
      if (limitNewSubmissions()) throw new Error(t('内存压力过高，请稍后再生成。已提交的任务不受影响。'))
      if (['comfyui', 'pixai', 'seedance'].includes(configSnapshot.activeProvider) || isRunningHubProvider(configSnapshot.activeProvider)) await idbWrite(TASK_KEY, null)
      const result = await generateCharacterImage({ recipe: recipeSnapshot, prompt: finalPrompt, config: configSnapshot, onProgress: setGenerationProgress, signal: controller.signal, maskedGuide: activeMaskedGuide,
        beforeMaskedUpload: async () => {
          controller.signal.throwIfAborted()
          if (recipeIsPrivate(recipeSnapshot, await readPrivacyMarks())) throw new Error(t('私密标签已变更，本次拒绝上传。'))
          if (editorRef.current.safeMode && recipeHasRestrictedReference(recipeSnapshot)) throw new Error(t('安全模式已开启，本次拒绝上传。'))
        },
        onSubmitting: async (prepared) => {
          controller.signal.throwIfAborted()
          if (!isPrivate && recipeIsPrivate(recipeSnapshot,await readPrivacyMarks())) throw new Error(t('私密标签已变更，本次没有提交。'))
          if (isPrivate && editorRef.current.safeMode) throw new Error(t('这份草稿含私密内容，请先解锁当前会话。'))
          if (recipeSnapshot.editBranch?.target === 'mask' && editorRef.current.safeMode && recipeHasRestrictedReference(recipeSnapshot)) throw new Error(t('安全模式已开启，本次拒绝提交。'))
          if (protectsLora && editorRef.current.safeMode) throw new Error(t('请在确认成年并解锁后使用本机 18+ 配置。'))
          if (limitNewSubmissions()) throw new Error(t('内存压力过高，请稍后再生成。已提交的任务不受影响。'))
          if (record.snapshot && prepared) {
            if ('provider' in prepared && prepared.provider === 'seedance') record.snapshot.submittedSeedancePayload = prepared.payload
            else if ('provider' in prepared) record.snapshot.submittedPixAiPayload = prepared.payload
            else record.snapshot.submittedWorkflowJson = JSON.stringify(prepared.workflow)
          }
          await saveActive({ ...record, unknown: true })
          controller.signal.throwIfAborted()
        },
        onSubmitted: async (task) => {
          record = { ...record, task, unknown: false, paused: controller.signal.aborted || ('needsReview' in task && !!task.needsReview) }
          activeTaskRef.current = record
          setActiveTask(record)
          await saveActive(record)
          releaseSubmission?.()
        },
      })
      controller.signal.throwIfAborted()
      await completeGeneration(result, record, controller.signal)
    } catch (e) {
      if (controller.signal.aborted) return
      if (clearedOnTaskError(e)) {
        try { await saveActive(null) } catch { toast.error(t('任务失败记录未能清除，请放弃记录后重试')) }
      }
      const msg = e instanceof Error ? e.message : t('调用失败')
      setGenerationError(msg)
      toast.error(msg.split('\n')[0])
    } finally { releaseSubmission?.(); releaseSingle?.(); isGeneratingRef.current = false; setIsGenerating(false) }
  }

  const startComfyTrial = async (choice:TrialChoice,prompt:string) => {
    if (limitNewSubmissions()) { toast.error(t('内存压力过高，请稍后再生成。已提交的任务不受影响。')); return }
    if (!idbHydrated || !manualPrivacy.ready || isGeneratingRef.current || seedanceBatch.busy) return
    const current=editorRef.current
    const config=current.apiConfig
    const issue=trialEnvironmentIssue(config,current.recipe,window.location.origin)
    if (issue) { toast.error(issue);return }
    if (activeTaskRef.current) { toast.error(t('已有生成任务或未确认回执，请先处理。'));return }
    if (!comfyProfileReady(config,comfyProfilePermit)) { toast.error(t('当前工作流配置尚未通过本次检查；未提交。'));return }
    if (!prompt.trim()) { toast.error(t('请填写试验提示词。'));return }
    const id=crypto.randomUUID()
    const controller=new AbortController()
    trackingRef.current=controller
    isGeneratingRef.current=true
    setIsGenerating(true)
    setGeneratingModel(t('ComfyUI 单变量 A/B'))
    setTrialStatus({id,phase:'preparing'})
    setGenerationError('')
    setGenerationProgress(null)
    let releaseSingle: (()=>void) | undefined
    let releaseRestart: (()=>void) | undefined
    let succeeded=false
    try {
      releaseSingle=await reserveSingleGeneration()
      if (!releaseSingle || await idbRead<ActiveTask>(TASK_KEY)) throw new Error(t('已有生成任务或未确认回执，请先处理。'))
      releaseRestart=await beginSubmission()
      if (!releaseRestart) throw new Error(t('正在安全重启，暂不提交新任务。'))
      controller.signal.throwIfAborted()
      if (current!==editorRef.current) throw new Error(t('开始前工作台已变更，请重新确认 A/B。'))
      const trialConfig=structuredClone(config)
      const diskMarks=await readPrivacyMarks()
      const startPrivate=recipeIsPrivate(current.recipe,diskMarks)
      const captured=structuredClone(startPrivate?{...current.recipe,privateLocal:true as const}:current.recipe)
      const verifyPrivacy=async ()=>{
        const fresh=await readPrivacyMarks()
        controller.signal.throwIfAborted()
        if (!startPrivate && recipeIsPrivate(captured,fresh)) throw new Error(t('私密标签已变更，本次没有提交。'))
        if (editorRef.current.safeMode && (recipeHasRestrictedReference(captured) || trialConfig.comfyuiParams.profileLocalOnly)) {
          throw new Error(t('这份草稿含私密内容，请先解锁当前会话。'))
        }
        if (startPrivate) {
          const fault=privateLocalIssue(trialConfig,captured,window.location.origin,editorRef.current.safeMode)
          if (fault) throw new Error(fault)
        }
      }
      await verifyPrivacy()
      // Freeze browser-local input rasters once. Credentials remain in the current
      // connection, outside both trial snapshots and the eventual history records.
      const snapshot=await snapshotGeneration(captured,trialConfig,prompt,{privateLocal:true})
      controller.signal.throwIfAborted()
      const pair=await prepareComfyTrial({recipe:snapshot.recipe,prompt,config:trialConfig,choice,signal:controller.signal,onProgress:setGenerationProgress})
      for (const side of ['A','B'] as const) {
        await verifyPrivacy()
        setTrialStatus({id,phase:side})
        const trace:ComfyTrialTrace={id,side,workflowId:workflowIdentity(trialConfig.comfyuiParams.workflowJson),choice,seeds:pair.seeds}
        let record:ActiveTask={
          provider:'comfyui',baseUrl:pair.baseUrl,prompt,summary:t('单变量试验 {side}',{side}),
          snapshot:{...snapshot,settings:{...snapshot.settings,comfyuiParams:trialSettings(trialConfig.comfyuiParams,trace)},comfyTrial:trace},
        }
        const result=await submitComfyTrialSide(pair,side,{
          apiKey:trialConfig.providers.comfyui.apiKey,signal:controller.signal,onProgress:setGenerationProgress,
          onSubmitting:async prepared=>{
            await verifyPrivacy()
            record={...record,unknown:true,snapshot:{...record.snapshot!,submittedWorkflowJson:JSON.stringify(prepared!.workflow)}}
            await saveActive(record)
            controller.signal.throwIfAborted()
          },
          onSubmitted:async task=>{
            record={...record,task,unknown:false,paused:controller.signal.aborted}
            activeTaskRef.current=record
            setActiveTask(record)
            await saveActive(record)
          },
        })
        // Wait for A to finish and be durably saved before B can even begin.
        await completeGeneration(result,record,controller.signal)
      }
      succeeded=true
      setTrialStatus({id,phase:'complete'})
    } catch (error) {
      if (!controller.signal.aborted) {
        if (clearedOnTaskError(error)) { try { await saveActive(null) } catch { /* recoverable display stays active */ } }
        const message=error instanceof Error?error.message:t('A/B 试验已中止。')
        setGenerationError(message)
        toast.error(message.split('\n')[0])
      }
    } finally {
      if (!succeeded) setTrialStatus({id,phase:'interrupted'})
      releaseRestart?.()
      releaseSingle?.()
      isGeneratingRef.current=false
      setIsGenerating(false)
    }
  }

  const adoptComfyTrial=async (historyId:string)=>{
    if (isGeneratingRef.current || activeTaskRef.current) throw new Error(t('已有生成任务或未确认回执，请先处理。'))
    const marked=await readPrivacyMarks()
    const rows=historyRef.current
    const record=rows.find(row=>row.id===historyId)
    const trial=record?.snapshot?.comfyTrial
    const other=trial && rows.find(row=>row.snapshot?.comfyTrial?.id===trial.id && row.snapshot.comfyTrial.side!==trial.side)
    if (!record || !trial || !other || !(trial.side==='A'?confirmedTrialDiff(record,other):confirmedTrialDiff(other,record))) {
      throw new Error(t('两组试验的实际提交尚未完整核实，不能采用。'))
    }
    const now=editorRef.current
    if (now.safeMode && ([record,other].some(row=>recipeIsPrivate(row.snapshot?.recipe,marked) || outputIsPrivate(row,marked)))) {
      throw new Error(t('这份草稿含私密内容，请先解锁当前会话。'))
    }
    const tested=record.snapshot!.settings.comfyuiParams
    const cp=now.apiConfig.comfyuiParams
    const bindingKeys=['portraitNodeId','costumeNodeId','poseNodeId','stitchedNodeId','promptNodeId','inputMode','profileId','profileLocalOnly'] as const
    if (now.apiConfig.activeProvider!=='comfyui' || workflowIdentity(cp.workflowJson)!==trial.workflowId || bindingKeys.some(key=>cp[key]!==tested[key])) {
      throw new Error(t('当前工作流与试验不同，不能采用此配置。'))
    }
    updateComfyUiParams({randomizeSeed:false,parameterOverrides:structuredClone(tested.parameterOverrides)})
    setComfyProfilePermit(undefined)
    toast.success(t('已采用试验 {side} 的参数与 Seed；未替换配方。',{side:trial.side}))
  }

  return (
    <StudioContext.Provider
      value={{
        comfyConnection, checkComfyConnection, setComfyConnectionVisible,
        hydrated: idbHydrated, storageError:storageError || manualPrivacy.error, draftLocked, shortcuts,
        seedanceBatch, customFaces, customCostumes, fanCostumes, customPoses,
        activeTask, resumeGeneration, stopTracking, abandonTask, recoverProviderTask,
        recipe,
        apiConfig,
        history:history.map(item=>effectiveOutputPrivacy(item,manualPrivacy.marks)),
        safeMode, privacyReady:manualPrivacy.ready, privacyMarks:manualPrivacy.marks, setPrivacyMark:manualPrivacy.mark,
        setDraftPrivate, lockOnStartup, setLockOnStartup,
        toggleSafeMode,
        requestUnlockNsfw,
        poseDepthMode,
        setPoseDepthMode,
        toggleRecipePoseDepth,
        customPrompt,
        setCustomPrompt,
        chooseSetting, activateWorkflowProfile, rememberComfyProfileAudit, comfyProfileCanSubmit,
        startEditBranch, startMaskedEditBranch, maskedGuideReady: Boolean(activeMaskedGuide), reattachMaskedGuide, restoreHistoryDraft, captureCurrentDraft, restoreNamedDraft, undoHistoryDraft, canUndoHistoryDraft: Boolean(undoDraft),
        previewUrl,
        setPreviewUrl,
        isGenerating: isGenerating || seedanceBatch.busy,
        isTrackingSingleTask: isGenerating,
        generatingModel,
        generationProgress,
        generationError,
        startGeneration, startComfyTrial, adoptComfyTrial, trialStatus, saveCreativeCard, applyCreativeCard, removeCreativeCard,omitCharacterAngles,
        refreshStitchPreview,
        setPortrait,
        setCostume,
        setPose,
        togglePortrait,
        toggleCostume,
        togglePose,
        addExtraImage,
        removeExtraImage,
        moveExtraImage,
        updateExtraImageName,updateExtraPurpose,
        setWorkflowImage,
        clearRecipe,
        photoLocks, setPhotoLocks, referenceEdits,
        applyPhoto: (next,prompt,manualHair) => applyDraft(current => {
          if(changedFixedSlot(current.recipe,next,lockRef.current))throw Error(t('请先在合成台解除固定，再更换该参考。'))
          if(current.safeMode && (recipeHasRestrictedReference(next)||recipeIsPrivate(next,manualPrivacy.marks))) throw Error('请先检查素材的隐私设置')
          return {recipe:next,prompt,options:{...editorOptions(current.apiConfig,true),...(manualHair?{hair:undefined}:{}),styleCardNote:undefined}}
        }),
        randomizeRecipe,
        randomizeSlot,
        updateApiConfig,
        updateProviderConfig,
        updatePixAiParams,
        updateSeedanceParams,
        updateGptParams,
        updateGeminiParams,
        updateQwenParams,
        updateDoubaoParams,
        updateComfyUiParams,
        addHistory, importWork,
        retainHistoryItem, removeHistoryItem,
        cleanTemporaryHistory,restoreProjectDraft,
      }}
    >
      {children}

      <AlertDialog open={ageGateOpen} onOpenChange={setAgeGateOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('🔞 年龄确认与免责声明（NSFW 18+）')}</AlertDialogTitle>
            <AlertDialogDescription className="space-y-2 text-left leading-relaxed">
              <span className="block">
                {t('关闭「安全模式 (SFW)」后，图库将显示包含成人向艺术参考的敏感分类：')}
              </span>
              <span className="block rounded-lg bg-muted p-2.5 text-xs text-foreground">
                • {tn('{lib}：全身单人・性感系（399 张）、双人缠绵（275 张）', { lib: <strong>{t('动作姿势库')}</strong> })}
                <br />• {tn('{lib}：内衣・睡衣（199 套）、性感穿搭（140 套）', { lib: <strong>{t('服装穿搭库')}</strong> })}
              </span>
              <span className="block text-xs">
                <strong>{t('免责声明')}</strong>{t('：')}
                <br />1. {tn('{label}：未满 18 周岁的未成年人严禁关闭安全模式或浏览上述敏感分类。', { label: <strong>{t('年龄限制')}</strong> })}
                <br />2. {tn('{label}：原有图鉴素材来自 ギア（@giaaibusi）；二次元服装来自 たき AI · CharaDB，适用独立来源条件，禁止真人、未成年人用途及图片再分发，首次使用须确认。', { label: <strong>{t('来源说明')}</strong> })}
                <br />3. {tn('{label}：本工具与素材{rule}，使用者须自行承担一切法律责任。', { label: <strong>{t('合法使用')}</strong>, rule: <strong>{t('仅供 AI 绘画学习与合法艺术创作使用，严禁用于任何违法违规、色情传播或侵害他人肖像权（如未经授权的真人换脸）等用途')}</strong> })}
              </span>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel
              onClick={() => {
                pendingUnlockCbRef.current = null
              }}
            >
              {t('保持安全模式')}
            </AlertDialogCancel>
            <AlertDialogAction onClick={confirmUnlockNsfw}>
              {t('我已年满 18 岁并同意免责声明')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </StudioContext.Provider>
  )
}

// oxlint-disable-next-line react/only-export-components
export function useStudio() {
  const ctx = useContext(StudioContext)
  if (!ctx) throw new Error('useStudio must be used within StudioProvider')
  return ctx
}
