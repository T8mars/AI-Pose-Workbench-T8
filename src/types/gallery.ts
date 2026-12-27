import type { RunningHubProvider } from '@/lib/runningHubEndpoints'

interface CatalogEntry {
  /** ISO date when the asset was added to the built-in catalog (not the artwork's creation date). */
  catalogAddedOn?: string
}

export interface PoseItem extends CatalogEntry {
  pose3dSceneId?: string
  pose3dFrame?: {width:number;height:number}
  pose3dOutput?: 'model' | 'depth' | 'skeleton'
  source?: 'upload'
  /** 是否使用灰阶深度图（Depth Map）代替素体白模 */
  useDepth?: boolean
  id: string
  体系: string
  姿势编号: string
  分类: string
  姿势名称: string
  角度: string
  缩略图: string
  原图: string
  检索: string
}

export interface PoseGroup {
  key: string
  system: string
  number: string
  name: string
  category: string
  items: PoseItem[]
  angles: Record<string, PoseItem>
  order: PoseItem[]
}

export interface CostumeView {
  id: string
  label: string
  缩略图: string
  预览图: string
  原图: string
}

export interface CostumeItem extends CatalogEntry {
  source?: 'upload' | 'charadb' | 'gia-anime' | 'shisei' | 'system' | 'fan'
  views?: CostumeView[]
  selectedView?: string
  一级分类?: '现实' | '二次元'
  来源?: string
  来源地址?: string
  日文名称?: string
  敏感?: boolean
  id: string
  分类: string
  服装名称: string
  标签: string[]
  关键词: string
  缩略图: string
  预览图: string
  原图: string
  检索: string
}

export interface PortraitItem extends CatalogEntry {
  /** A full character sheet occupies the first input, not an extra after the pose. */
  settingCard?: { origin: 'upstream' | 'local'; restricted: boolean }
  source?: 'upload' | 'local'
  id: string
  分区: string
  发长: string
  发型名称: string
  标题: string
  宽: number
  高: number
  字节数: number
  精选: boolean
  热门: boolean
  缩略图: string
  原图: string
  检索: string
}

export type ReferencePurpose='scene'|'lighting'|'accessory'
export interface ExtraReferenceImage {
  purpose?: ReferencePurpose
  role?: 'character_sheet'
  id: string
  name: string
  url: string
}

export type CharacterAngleKind = 'front' | 'side' | 'half'
export type CharacterAngleView = { kind: CharacterAngleKind; png: string; enabled?: false }
export type CharacterAngles = { portraitId: string; views: CharacterAngleView[] }

// Local linkage only. Never append this stamp to instructions or upload parameters.
export type SurveyStamp={parent:string; index:number; point:string}

export type EditBranchReference = { parentId: string; referenceId: string; restricted: boolean; privateLocal?: true } &
  ({ target: 'extra' } | { target: 'workflow'; nodeId: string; workflowId: string } |
    ({ target: 'mask'; surveyStamp?:SurveyStamp; maskPng: string; width: number; height: number; template?: 'background' | 'garment'; targetColor?: string } &
      ({ cloudProvider: RunningHubProvider; guideRequired?: true; localBase?: never; checkpoint?: never; seed?: never; denoise?: never } |
       { cloudProvider?: never; guideRequired?: never; localBase: string; checkpoint: string; seed: number; denoise: number })))

export interface RecipeState {
  privateLocal?: true
  editBranch?: EditBranchReference
  portrait: PortraitItem | null
  characterAngles?: CharacterAngles
  costume: CostumeItem | null
  pose: PoseItem | null
  workflowImages?: Record<string, ExtraReferenceImage>
  workflowImagesIdentity?: string
  extraImages?: ExtraReferenceImage[]
}

export type ImageProviderId = RunningHubProvider | 'seedance' | 'gemini' | 'gpt' | 'qwen' | 'doubao' | 'comfyui' | 'pixai'

export interface ProviderEndpointConfig {
  baseUrl: string
  apiKey: string
  model: string
  customModel: string
}

export type ImagePassMode = 'url' | 'base64'

export type WorkflowScalar = string | number | boolean

export interface WorkflowParameterOverrides {
  workflowId: string
  values: Record<string, Record<string, WorkflowScalar>>
}

export interface ComfyUiParams {
  profileId?: string
  profileLocalOnly?: true
  /** Missing on legacy configs: keep existing image-to-image behavior. */
  inputMode?: 'i2i' | 't2i'
  parameterOverrides?: WorkflowParameterOverrides
  workflowPreset: 'qwen2509_3img' | 'qwen2509_2img' | 'qwen21_3img' | 'qwen21_2img' | 'custom'
  workflowJson: string
  promptNodeId: string
  portraitNodeId: string
  costumeNodeId: string
  poseNodeId: string
  stitchedNodeId: string
  randomizeSeed: boolean
  /** 单次生成最长等待秒数 */
  timeoutSec: number
  /** 配置结构版本，用于迁移旧版默认值 */
  configVersion?: number
}

export interface GptParams {
  endpointMode: 'images_edits_json' | 'images_edits' | 'responses' | 'chat'
  size: 'auto' | '1024x1536' | '1024x1024' | '1536x1024'
  quality: 'auto' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'
  inputFidelity: 'high' | 'low'
  background: 'auto' | 'opaque' | 'transparent'
  outputFormat: 'png' | 'jpeg' | 'webp'
  moderation: 'auto' | 'low'
}

export interface GeminiParams {
  endpointMode: 'native' | 'openai_chat'
  aspectRatio: '3:4' | '1:1' | '4:3' | '9:16' | '16:9'
  imageSize: '1K' | '2K' | '4K'
}

export interface QwenParams {
  size: '1024*1536' | '1328*1328' | '928*1664' | '1664*928'
  promptExtend: boolean
  watermark: boolean
  negativePrompt: string
  n: number
}

export interface DoubaoParams {
  size: '2K' | '4K' | '1K' | '1728x2304' | '2048x2048' | '1440x2560' | '2560x1440'
  sequentialImageGeneration: 'disabled' | 'auto'
  watermark: boolean
  responseFormat: 'b64_json' | 'url'
}

export interface PixAiParams {
  aspectRatio: '1:1' | '2:3' | '3:2' | '3:4' | '4:3' | '3:5' | '5:3' | '9:16' | '16:9' | '1:3' | '3:1'
  size: '1k' | '1.5k'
  mode: 'default' | 'pro' | 'ultra'
  negativePrompt: string
  seed?: number
}

export interface SeedanceParams {
  resolution?: string
  ratio?: string
  format?: string
  quality?: 'auto' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'
  width?: number
  height?: number
  size?: string
  background?: 'auto' | 'transparent' | 'opaque'
  watermark?: boolean
  seed?: number
  negativePrompt?: string
  promptExtend?: boolean
  promptExtendMode?: 'direct' | 'agent'
}

export type HairChoice = { style: string; length: string; color: string; fringe: string }

export interface ApiConfig {
  hair?: HairChoice
  activeProvider: ImageProviderId
  imagePassMode: ImagePassMode
  useProxy: boolean
  stylePreset: string
  styleCardNote?: string
  sendStitchedSheet: boolean
  providers: Record<ImageProviderId, ProviderEndpointConfig>
  gptParams: GptParams
  geminiParams: GeminiParams
  qwenParams: QwenParams
  doubaoParams: DoubaoParams
  pixaiParams: PixAiParams
  seedanceParams: Record<string, SeedanceParams | undefined>
  comfyuiParams: ComfyUiParams
}

export type WorkPackSlot = 'portrait' | 'costume' | 'pose' | 'extra' | 'workflow'
export interface ImportedWork {
  restricted: boolean
  refs: { slot: WorkPackSlot; imageUrl: string }[]
}

export interface GenerationHistoryItem {
  privateLocal?: true
  importedWork?: ImportedWork
  id: string
  batchId?: string
  retained?: boolean
  createdAt: number
  provider: ImageProviderId
  model: string
  prompt: string
  imageUrl: string
  sourceImageUrl?: string
  recipeSummary: string
  snapshot?: GenerationSnapshot
}


export type ComfyTrialTrace = {
  id: string
  side: 'A' | 'B'
  workflowId: string
  choice: { nodeId: string; input: string; a: WorkflowScalar; b: WorkflowScalar }
  seeds: Array<{ nodeId: string; input: string; value: number }>
}

export interface GenerationSnapshot {
  recipe: RecipeState
  prompt: string
  settings: Omit<ApiConfig, 'providers'>
  models: Record<ImageProviderId, Pick<ProviderEndpointConfig, 'model' | 'customModel'>>
  submittedPixAiPayload?: Record<string, unknown>
  submittedSeedancePayload?: Record<string, unknown>
  submittedWorkflowJson?: string
  comfyTrial?: ComfyTrialTrace
}
