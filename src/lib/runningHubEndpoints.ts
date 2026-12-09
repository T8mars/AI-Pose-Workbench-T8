export const RUNNINGHUB_MODEL_NAME = 'Qwen Image 2.1 编辑'
export const RUNNINGHUB_MASK_MODEL_NAME = 'Qwen Image 2.1 局部修图'
export const RUNNINGHUB_ANGLE_MODEL_NAME = 'Qwen Image 2.1 多角编辑'
// Explicit slot bindings of the two confirmed AI applications (not a workflow).
export const RH_ANGLE_SLOTS = { base: '1', front: '2', left: '3', right: '4', mask: '5' } as const
export const RH_ANGLE_PROMPT = { nodeId: '6', fieldName: 'value', fieldType: 'STRING' } as const

// These pinned AI apps declare image defaults; never assume omitted slots disable them.
export function hasCompleteRunningHubAngleBindings(value: unknown): boolean {
  const expected = new Map<string,string>(Object.values(RH_ANGLE_SLOTS).map(id=>[id,'image']))
  expected.set(RH_ANGLE_PROMPT.nodeId,RH_ANGLE_PROMPT.fieldName)
  if (!Array.isArray(value) || value.length!==expected.size) return false
  for (const row of value as unknown[]) {
    if (!row || typeof row!=='object') return false
    const {nodeId,fieldName,fieldValue}=row as Record<string,unknown>
    if (typeof nodeId!=='string' || !expected.has(nodeId) || fieldName!==expected.get(nodeId) ||
        typeof fieldValue!=='string' || !fieldValue.trim()) return false
    expected.delete(nodeId)
  }
  return expected.size===0
}

export const RUNNINGHUB_APPS = {
  'runninghub-cn': {
    origin: 'https://www.runninghub.cn',
    appId: '2103914608196145154',
    angleAppId: '2130384667051388929',
    name: 'RunningHub 国内',
    shortName: 'RH 国内',
    keyUrl: 'https://www.runninghub.cn/user-center/1819214514410942465/webapp?inviteCode=kol01-rh099',
  },
  'runninghub-global': {
    origin: 'https://www.runninghub.ai',
    appId: '2103915003115216897',
    angleAppId: '2130384926268043266',
    name: 'RunningHub 海外',
    shortName: 'RH 海外',
    keyUrl: 'https://www.runninghub.ai/user-center/1907375370302308353/webapp?inviteCode=rh-v1121',
  },
} as const

export type RunningHubProvider = keyof typeof RUNNINGHUB_APPS
export const isRunningHubProvider = (value: unknown): value is RunningHubProvider =>
  value === 'runninghub-cn' || value === 'runninghub-global'
export const runningHubForOrigin = (origin: string) =>
  Object.values(RUNNINGHUB_APPS).find((app) => app.origin === origin)

export const RH_INFO = '/api/webapp/apiCallDemo'
export const RH_UPLOAD = '/openapi/v2/media/upload/binary'
export const RH_RUN = '/task/openapi/ai-app/run'
export const RH_QUERY = '/openapi/v2/query'
export const RH_UPLOAD_BYTES = 10 * 1024 * 1024
export const isRunningHubTaskId = (value: unknown): value is string => typeof value === 'string' && /^\d{1,30}$/.test(value)

// Only dedicated vendor file hosts, and only output paths. Never forward credentials here.
export function isRunningHubOutputHost(url: URL): boolean {
  return url.protocol === 'https:' && !url.port && !url.username && !url.password && (
    url.hostname === 'rh-images.xiaoyaoyou.com' ||
    url.hostname === 'rh-comfyui01.tos-cn-beijing.volces.com' ||
    url.hostname === 'rh-hk-images-1252422369.cos.ap-hongkong.myqcloud.com' ||
    /^rh-(?:images|cdn)[a-z0-9-]*-1252422369\.cos\.[a-z0-9-]+\.myqcloud\.com$/i.test(url.hostname)
  )
}

export function isRunningHubOutput(url: URL): boolean {
  return isRunningHubOutputHost(url) && url.pathname.split('/').includes('output')
}
