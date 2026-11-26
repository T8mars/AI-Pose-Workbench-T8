import type { SeedanceParams } from '@/types/gallery'

type Model = {
  value: string
  family: 'dola' | 'imageG' | 'gk2Edit' | 'gk15Edit' | 'mai27' | 'banana' | 'qwen21' | 'qwen30' | 'minimax'
  minRefs: number
  maxRefs: number
  promptMin?: number
  promptMax?: number
  maxReferenceMb?: number
  resolutions: readonly string[]
  ratios?: readonly string[]
  formats?: readonly string[]
  quality?: boolean
  background?: boolean
  seedMax?: number
}

const THREE_RESOLUTIONS = ['1k', '2k', '4k'] as const
const DOLA_RESOLUTIONS = ['1k', '1.5k', '2k', 'custom'] as const
const RATIOS = ['1:1', '2:3', '3:2', '3:4', '4:3', '9:16', '16:9', '21:9'] as const
const BANANA_RATIOS = ['auto', ...RATIOS, '4:5', '5:4']
const IMAGE_G_RATIOS = [...BANANA_RATIOS, '1:3', '3:1', '2:1', '1:2', '9:21']
const RASTER_FORMATS = ['png', 'jpeg', 'webp'] as const
const DOLA_FORMATS = ['jpeg', 'png'] as const
export const SEEDANCE_QUALITIES = ['auto', 'low', 'medium', 'high', 'xhigh', 'max'] as const

export const SEEDANCE_MODELS: readonly Model[] = [
  { value: 'dola-seedream-5.5-i2i', family: 'dola', minRefs: 1, maxRefs: 10, maxReferenceMb: 30, promptMin: 5, promptMax: 5000, resolutions: DOLA_RESOLUTIONS, formats: DOLA_FORMATS, background: true },
  { value: 'dola-seedream-5.0-flash-i2i', family: 'dola', minRefs: 1, maxRefs: 10, maxReferenceMb: 30, promptMin: 5, promptMax: 5000, resolutions: DOLA_RESOLUTIONS, formats: DOLA_FORMATS },
  { value: 'dola-seedream-5.0-pro-i2i', family: 'dola', minRefs: 1, maxRefs: 10, maxReferenceMb: 10, promptMin: 5, promptMax: 2000, resolutions: ['1k', '2k', 'custom'], formats: DOLA_FORMATS },
  { value: 'zhenzhen-image-g-v2.6-lowprice', family: 'imageG', minRefs: 0, maxRefs: 16, resolutions: THREE_RESOLUTIONS, ratios: IMAGE_G_RATIOS, formats: RASTER_FORMATS, quality: true },
  { value: 'zhenzhen-image-g-v2.5-lowprice', family: 'imageG', minRefs: 0, maxRefs: 15, promptMax: 5000, resolutions: THREE_RESOLUTIONS, ratios: IMAGE_G_RATIOS },
  { value: 'zhenzhen-image-nb-2.1-lowprice', family: 'banana', minRefs: 0, maxRefs: 14, promptMax: 5000, resolutions: THREE_RESOLUTIONS, ratios: [...BANANA_RATIOS, '1:4', '4:1', '1:8', '8:1'] },
  { value: 'zhenzhen-image-nb-pro', family: 'banana', minRefs: 0, maxRefs: 14, resolutions: THREE_RESOLUTIONS, ratios: BANANA_RATIOS },
  { value: 'qwen-image-global-2.1', family: 'qwen21', minRefs: 0, maxRefs: 10, resolutions: THREE_RESOLUTIONS, ratios: RATIOS, seedMax: Number.MAX_SAFE_INTEGER },
  { value: 'qwen-image-3.0-global-i2i', family: 'qwen30', minRefs: 1, maxRefs: 3, promptMax: 3000, resolutions: ['1k', '2k', 'custom'], ratios: RATIOS, seedMax: 2147483647 },
  { value: 'minimax-h3-image', family: 'minimax', minRefs: 0, maxRefs: 16, resolutions: THREE_RESOLUTIONS, ratios: [...RATIOS, '1:3', '3:1'], formats: ['jpeg', 'png', 'webp'], seedMax: 2147483647 },
  { value: 'zhenzhen-image-gk-v2-edit', family: 'gk2Edit', minRefs: 1, maxRefs: 3, promptMax: 20000, resolutions: ['1k', '2k'],
    ratios: ['auto', '16:9', '19.5:9', '1:1', '1:2', '20:9', '2:1', '2:3', '3:2', '3:4', '4:3', '9:16', '9:19.5', '9:20'] },
  { value: 'zhenzhen-image-gk-v15-edit', family: 'gk15Edit', minRefs: 1, maxRefs: 5, promptMax: 20000, resolutions: [], ratios: ['1:1', '16:9', '9:16', '3:2', '2:3'] },
  { value: 'mai-image-2-7-flash', family: 'mai27', minRefs: 0, maxRefs: 5, promptMax: 20000, resolutions: ['1k', '2k', 'custom'],
    ratios: ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '21:9', '9:21', '4:1', '1:4'] },
]

export const DEFAULT_SEEDANCE_MODEL = SEEDANCE_MODELS[0]

export function seedanceModel(id: string) {
  return SEEDANCE_MODELS.find((model) => model.value === id)
}

export function seedanceParamsFor(model: Model, params?: SeedanceParams) {
  return {
    ...params,
    resolution: params?.resolution && model.resolutions.includes(params.resolution) ? params.resolution : model.resolutions[0],
    ratio: params?.ratio && model.ratios?.includes(params.ratio) ? params.ratio : model.ratios?.[0],
    format: params?.format && model.formats?.includes(params.format) ? params.format : model.formats?.[0],
    quality: params?.quality && SEEDANCE_QUALITIES.includes(params.quality) ? params.quality : 'auto' as const,
  }
}

export function validateSeedanceInput(model: Model, prompt: string, imageCount: number) {
  const length = Array.from(prompt.trim()).length
  if (length < (model.promptMin ?? 1) || (model.promptMax && length > model.promptMax)) {
    throw new Error(model.promptMax
      ? `[真真 AI] 提示词须为 ${model.promptMin ?? 1}–${model.promptMax} 字符`
      : '[真真 AI] 请输入生成提示词')
  }
  if (imageCount < model.minRefs || imageCount > model.maxRefs) {
    throw new Error(`[真真 AI] 当前模型支持 ${model.minRefs}–${model.maxRefs} 张参考图，当前为 ${imageCount} 张`)
  }
}

export function seedancePayload(model: Model, prompt: string, images: string[], settings?: SeedanceParams) {
  validateSeedanceInput(model, prompt, images.length)
  const params = seedanceParamsFor(model, settings)
  const { resolution, ratio, format, quality, seed } = params
  const body: { model: string; prompt: string; n: number } & Record<string, unknown> = { model: model.value, prompt: prompt.trim(), n: 1 }
  if (images.length) body.images = images
  const metadata: Record<string, unknown> = {}

  if (model.family === 'gk15Edit') return { ...body, size: ratio }
  if (model.family === 'gk2Edit') return { ...body, resolution, aspect_ratio: ratio }
  if (model.family === 'mai27') {
    if (params.background === 'auto' || params.background === 'opaque') body.background = params.background
    if (images.length) return body
    if (resolution === 'custom') {
      const { width = 0, height = 0 } = params
      if (![width, height].every((edge) => Number.isInteger(edge) && edge >= 768) || width * height > 4194304) {
        throw new Error('[真真 AI] MAI 精确尺寸每边须至少 768 像素，总面积不能超过 4194304 像素')
      }
      return { ...body, width, height }
    }
    return { ...body, resolution, size: ratio }
  }
  if (model.family === 'imageG') {
    Object.assign(body, { resolution, size: ratio })
    if (model.quality) Object.assign(body, { quality, output_format: format })
    return body
  }
  if (model.family === 'banana') body.size = ratio
  else if (ratio && resolution !== 'custom') metadata.ratio = ratio
  if (resolution !== 'custom') metadata.resolution = resolution
  if (format) metadata.output_format = format

  if (model.family === 'dola') {
    if (resolution === 'custom') {
      const { width = 0, height = 0 } = params
      const max = model.background ? 11520 : 8192
      const validEdges = [width, height].every((edge) => Number.isInteger(edge) && edge >= 240 && edge <= max)
      const validDola55 = !model.background || (width * height >= 921600 && width * height <= 8294400 && width / height >= 1 / 16 && width / height <= 16)
      if (!validEdges || !validDola55) throw new Error(`[真真 AI] 自定义宽高须为 240–${max} 的整数${model.background ? '、总面积 921600–8294400 像素、宽高比 1:16 至 16:1' : ''}`)
      Object.assign(metadata, { width, height })
    }
    if (model.background) {
      if (params.background) metadata.background = params.background
      if (params.background === 'transparent') metadata.output_format = 'png'
      if (params.watermark !== undefined) metadata.watermark = params.watermark
    }
  }

  if (model.family === 'qwen30') {
    if (resolution === 'custom') {
      if (!/^[1-9]\d*\*[1-9]\d*$/.test(params.size?.trim() || '')) throw new Error('[真真 AI] 请输入「宽*高」格式，例如 1024*1024')
      body.size = params.size!.trim()
    }
    if (params.negativePrompt?.trim()) {
      if (Array.from(params.negativePrompt).length > 600) throw new Error('[真真 AI] 负向提示词不能超过 600 字符')
      body.negative_prompt = params.negativePrompt.trim()
    }
    if (params.promptExtend !== undefined) body.prompt_extend = params.promptExtend
    if (params.promptExtend && params.promptExtendMode) metadata.prompt_extend_mode = params.promptExtendMode
  }

  if (model.seedMax !== undefined && seed !== undefined) {
    if (!Number.isSafeInteger(seed) || seed < 0 || seed > model.seedMax) throw new Error(`[真真 AI] Seed 须为 0–${model.seedMax} 的整数`)
    metadata.seed = seed
  }
  if (Object.keys(metadata).length) body.metadata = metadata
  return body
}
