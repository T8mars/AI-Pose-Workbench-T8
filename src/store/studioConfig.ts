import type { ApiConfig, ImageProviderId } from '@/types/gallery'
import { PROVIDER_META, DEFAULT_COMFY_PRESET, COMFYUI_WORKFLOW_TEMPLATES } from '@/services/aiGenerator'
import { DEFAULT_PIXAI_PARAMS, PIXAI_MODEL, PIXAI_MODELS } from '@/services/pixai'
import { DEFAULT_SEEDANCE_MODEL, seedanceModel } from '@/services/seedanceModels'

import { isRunningHubProvider, RUNNINGHUB_APPS, type RunningHubProvider } from '@/lib/runningHubEndpoints'

const COMFY_CONFIG_VERSION = 3

function runningHubConfig(provider: RunningHubProvider, savedKey?: string) {
  const app = RUNNINGHUB_APPS[provider]
  return { baseUrl: app.origin, apiKey: typeof savedKey === 'string' ? savedKey : '', model: app.appId, customModel: '' }
}

export const shouldEnableProxyByDefault = (provider?: ImageProviderId) =>
  isRunningHubProvider(provider) || provider === 'seedance' || provider === 'qwen' || provider === 'doubao' || provider === 'pixai'

export const DEFAULT_API_CONFIG: ApiConfig = {
  activeProvider: 'seedance',
  imagePassMode: 'url',
  useProxy: true,
  stylePreset: 'realistic',
  styleCardNote: undefined,
  sendStitchedSheet: false,
  providers: {
    'runninghub-cn': runningHubConfig('runninghub-cn'),
    'runninghub-global': runningHubConfig('runninghub-global'),
    seedance: { baseUrl: PROVIDER_META.seedance.defaultBaseUrl, apiKey: '', model: DEFAULT_SEEDANCE_MODEL.value, customModel: '' },
    pixai: { baseUrl: PROVIDER_META.pixai.defaultBaseUrl, apiKey: '', model: PIXAI_MODEL, customModel: '' },
    gemini: {
      baseUrl: PROVIDER_META.gemini.defaultBaseUrl,
      apiKey: '',
      model: PROVIDER_META.gemini.models[0].value,
      customModel: '',
    },
    gpt: {
      baseUrl: PROVIDER_META.gpt.defaultBaseUrl,
      apiKey: '',
      model: PROVIDER_META.gpt.models[0].value,
      customModel: '',
    },
    qwen: {
      baseUrl: PROVIDER_META.qwen.defaultBaseUrl,
      apiKey: '',
      model: PROVIDER_META.qwen.models[0].value,
      customModel: '',
    },
    doubao: {
      baseUrl: PROVIDER_META.doubao.defaultBaseUrl,
      apiKey: '',
      model: PROVIDER_META.doubao.models[0].value,
      customModel: '',
    },
    comfyui: {
      baseUrl: PROVIDER_META.comfyui.defaultBaseUrl,
      apiKey: '',
      model: PROVIDER_META.comfyui.models[0].value,
      customModel: '',
    },
  },
  pixaiParams: { ...DEFAULT_PIXAI_PARAMS },
  seedanceParams: {},
  gptParams: {
    endpointMode: 'images_edits_json',
    size: '1024x1536',
    quality: 'high',
    inputFidelity: 'high',
    background: 'auto',
    outputFormat: 'png',
    moderation: 'auto',
  },
  geminiParams: {
    endpointMode: 'native',
    aspectRatio: '3:4',
    imageSize: '2K',
  },
  qwenParams: {
    size: '1024*1536',
    promptExtend: true,
    watermark: false,
    negativePrompt: '',
    n: 1,
  },
  doubaoParams: {
    size: '2K',
    sequentialImageGeneration: 'disabled',
    watermark: false,
    responseFormat: 'b64_json',
  },
  comfyuiParams: {
    workflowPreset: DEFAULT_COMFY_PRESET,
    workflowJson: JSON.stringify(COMFYUI_WORKFLOW_TEMPLATES[DEFAULT_COMFY_PRESET].workflow, null, 2),
    ...COMFYUI_WORKFLOW_TEMPLATES[DEFAULT_COMFY_PRESET].defaults,
    randomizeSeed: true,
    timeoutSec: 600,
    configVersion: COMFY_CONFIG_VERSION,
  },
}

// v1 → v2：旧版默认的 Qwen 2.1 预设引用了本机通常不存在的模型，自动切换为 Qwen Image Edit 2509
const LEGACY_COMFY_BASE_URLS = ['http://127.0.0.1:8188', 'http://localhost:8188']

function migrateComfy(
  provider: ApiConfig['providers']['comfyui'],
  params: ApiConfig['comfyuiParams']
): { provider: ApiConfig['providers']['comfyui']; params: ApiConfig['comfyuiParams'] } {
  if ((params.configVersion ?? 1) >= COMFY_CONFIG_VERSION) return { provider, params }
  const nextParams = { ...params, configVersion: COMFY_CONFIG_VERSION }
  if (params.workflowPreset === 'qwen21_3img' || params.workflowPreset === 'qwen21_2img') {
    Object.assign(nextParams, {
      workflowPreset: DEFAULT_COMFY_PRESET,
      workflowJson: JSON.stringify(COMFYUI_WORKFLOW_TEMPLATES[DEFAULT_COMFY_PRESET].workflow, null, 2),
      ...COMFYUI_WORKFLOW_TEMPLATES[DEFAULT_COMFY_PRESET].defaults,
    })
  }
  const nextProvider = { ...provider }
  if (!nextProvider.baseUrl.trim() || LEGACY_COMFY_BASE_URLS.includes(nextProvider.baseUrl.trim())) {
    nextProvider.baseUrl = PROVIDER_META.comfyui.defaultBaseUrl
  }
  if (!PROVIDER_META.comfyui.models.some((m) => m.value === nextProvider.model)) {
    nextProvider.model = PROVIDER_META.comfyui.models[0].value
  }
  return { provider: nextProvider, params: nextParams }
}

export function mergeStoredConfig(raw: unknown): ApiConfig {
  if (!raw || typeof raw !== 'object') return DEFAULT_API_CONFIG
  const obj = raw as Partial<ApiConfig>
  const storedVer = obj.comfyuiParams?.configVersion ?? 1
  const comfy = migrateComfy(
    { ...DEFAULT_API_CONFIG.providers.comfyui, ...obj.providers?.comfyui },
    { ...DEFAULT_API_CONFIG.comfyuiParams, configVersion: 1, ...obj.comfyuiParams }
  )
  const previousGemini = obj.providers?.gemini
  const hadOnlyDefaultProvider = !obj.providers?.seedance && obj.activeProvider === 'gemini' &&
    !previousGemini?.apiKey && (!previousGemini?.model || previousGemini.model === DEFAULT_API_CONFIG.providers.gemini.model) &&
    (!previousGemini?.baseUrl || previousGemini.baseUrl === DEFAULT_API_CONFIG.providers.gemini.baseUrl)
  const activeProvider = !hadOnlyDefaultProvider && obj.activeProvider && Object.hasOwn(PROVIDER_META, obj.activeProvider)
    ? obj.activeProvider : DEFAULT_API_CONFIG.activeProvider
  // Seedance and RunningHub always use their own same-origin transports.
  // Do not overwrite the user's saved proxy preference for other channels.
  const useProxy = storedVer >= 3 && typeof obj.useProxy === 'boolean'
    ? obj.useProxy : shouldEnableProxyByDefault(activeProvider)
  const savedSeedance = obj.providers?.seedance
  return {
    ...DEFAULT_API_CONFIG,
    ...obj,
    activeProvider,
    useProxy,
    providers: {
      'runninghub-cn': runningHubConfig('runninghub-cn', obj.providers?.['runninghub-cn']?.apiKey),
      'runninghub-global': runningHubConfig('runninghub-global', obj.providers?.['runninghub-global']?.apiKey),
      seedance: {
        ...DEFAULT_API_CONFIG.providers.seedance,
        apiKey: savedSeedance?.apiKey || '',
        model: seedanceModel(savedSeedance?.model || '')?.value ?? DEFAULT_SEEDANCE_MODEL.value,
      },
      gemini: { ...DEFAULT_API_CONFIG.providers.gemini, ...obj.providers?.gemini },
      gpt: { ...DEFAULT_API_CONFIG.providers.gpt, ...obj.providers?.gpt },
      qwen: { ...DEFAULT_API_CONFIG.providers.qwen, ...obj.providers?.qwen },
      doubao: { ...DEFAULT_API_CONFIG.providers.doubao, ...obj.providers?.doubao },
      pixai: { ...DEFAULT_API_CONFIG.providers.pixai, ...obj.providers?.pixai, model: PIXAI_MODELS.some((entry) => entry.value === obj.providers?.pixai?.model) ? obj.providers!.pixai.model : PIXAI_MODEL, customModel: '' },
      comfyui: comfy.provider,
    },
    gptParams: { ...DEFAULT_API_CONFIG.gptParams, ...obj.gptParams },
    geminiParams: { ...DEFAULT_API_CONFIG.geminiParams, ...obj.geminiParams },
    qwenParams: { ...DEFAULT_API_CONFIG.qwenParams, ...obj.qwenParams },
    doubaoParams: { ...DEFAULT_API_CONFIG.doubaoParams, ...obj.doubaoParams },
    pixaiParams: { ...DEFAULT_PIXAI_PARAMS, ...obj.pixaiParams, mode: obj.providers?.pixai?.model !== '2050048243034896798' && ['default', 'pro', 'ultra'].includes(obj.pixaiParams?.mode || '') ? obj.pixaiParams!.mode : 'default' },
    seedanceParams: { ...obj.seedanceParams },
    comfyuiParams: comfy.params,
  }
}
