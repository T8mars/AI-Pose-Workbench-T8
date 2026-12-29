import { createFileRoute, Link } from '@tanstack/react-router'
import {
  CheckIcon,
  ExternalLinkIcon,
  EyeIcon,
  EyeOffIcon,
  RotateCcwIcon,
  ScanSearchIcon,
  SparklesIcon,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { toast } from '@/lib/notifications'
import { Field, Section } from '@/components/common/FormSection'
import { PageHeader } from '@/components/common/PageHeader'
import { RuntimeDiagnosticsPanel } from '@/components/gallery/RuntimeDiagnosticsPanel'
import { GalleryStoragePanel } from '@/components/gallery/GalleryStoragePanel'
import { PersonalBackupPanel } from '@/components/gallery/PersonalBackupPanel'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { detectComfyUi, isLocalDevHost, PROVIDER_META, PROVIDER_ORDER } from '@/services/aiGenerator'
import { useStudio } from '@/store/studioStore'
import { comfySettingsAddress, saveApiSettings, validSettingsBaseUrl, previewApiSettings, type SettingsBuffer } from '@/store/studioConfig'
import { surveyText as label } from '@/lib/photoSurveyLabels'
import { isRunningHubProvider, RUNNINGHUB_APPS, type RunningHubProvider } from '@/lib/runningHubEndpoints'
import { checkRunningHubConfiguration } from '@/services/runningHub'
import type { ImagePassMode, ImageProviderId, ProviderEndpointConfig } from '@/types/gallery'
import { ComfyConnectionStatus } from '@/components/studio/ComfyConnectionStatus'
import { COMFY_CONNECTION_LABELS } from '@/store/useComfyConnection'
import { t } from '@/i18n'
import { configuredComfyPort, parseComfyPort } from '@/lib/comfyEndpoint'

export const Route = createFileRoute('/settings')({
  staticData: { title: 'API 配置' },
  component: SettingsPage,
})

function RunningHubCheck({ provider, apiKey }: { provider: RunningHubProvider; apiKey: string }) {
  const controller = useRef<AbortController | null>(null)
  const scope = useMemo(() => Symbol(apiKey ? provider : 'unconfigured'), [provider, apiKey])
  const [checked, setChecked] = useState<{ scope: symbol; result: Awaited<ReturnType<typeof checkRunningHubConfiguration>> | 'checking' }>()
  const result = checked?.scope === scope ? checked.result : null
  useEffect(() => () => controller.current?.abort(), [scope])
  async function check() {
    controller.current?.abort()
    const attempt = new AbortController()
    controller.current = attempt
    setChecked({ scope, result: 'checking' })
    const response = await checkRunningHubConfiguration(provider, apiKey, attempt.signal)
    if (!attempt.signal.aborted) setChecked({ scope, result: response })
  }
  const message = result === 'checking' ? t('正在只读检查…')
    : result?.status === 'ready' ? t('应用输入可读，最多接收 {n} 张参考图。', { n: result.max })
    : result?.status === 'denied' ? t('访问被拒绝。请核对该地区的 API Key 和应用权限。')
    : result?.status === 'incompatible' ? t('能读取应用，但没有找到可用的提示词和图片输入。')
    : result?.status === 'unavailable' ? t('无法读取应用输入。请检查网络、代理和对应地区的应用状态。')
    : t('连接未验证')
  return <Field label={t('渠道配置检查')} hint={t('只读取该地区的应用输入，不上传图片、不提交生成、不检查余额。')}>
    <div className="flex flex-wrap items-center gap-2">
      <Button type="button" variant="outline" size="sm" disabled={!apiKey.trim() || result === 'checking'} onClick={() => void check()}>
        {t('检查配置（只读）')}
      </Button>
      <p role="status" className="text-xs text-muted-foreground">{message}</p>
    </div>
  </Field>
}

function SettingsPage() {
  const { apiConfig: applied, updateApiConfig: apply, comfyConnection, lockOnStartup, setLockOnStartup } = useStudio()
  const [pid, setPid] = useState(applied.activeProvider)
  const [buffers, setBuffers] = useState<Partial<Record<ImageProviderId, SettingsBuffer>>>({})
  const apiConfig = previewApiSettings(applied, pid, buffers[pid])
  const switching = pid !== applied.activeProvider
  const updateApiConfig = (patch: Pick<SettingsBuffer, 'useProxy' | 'imagePassMode'>) =>
    setBuffers(old => ({ ...old, [pid]: { ...old[pid], ...patch } }))
  function updateProviderConfig(id: ImageProviderId, patch: Partial<ProviderEndpointConfig>) {
    setBuffers(old => ({ ...old, [id]: { ...old[id], endpoint: { ...old[id]?.endpoint, ...patch } } }))
  }
  const [showKey, setShowKey] = useState(false)
  const [testingComfy, setTestingComfy] = useState(false)
  const [portDraft, setPortDraft] = useState<string>()
  const [addressDrafts, setAddressDrafts] = useState<Record<string, string | undefined>>({})
  const detection = useRef(0)

  const meta = PROVIDER_META[pid]
  const pCfg = apiConfig.providers[pid]
  const runningHub = isRunningHubProvider(pid)
  const allowComfyPort = pid === 'comfyui' && isLocalDevHost()
  const baseUrl = addressDrafts[pid] ?? pCfg.baseUrl
  const comfyPortDraft = portDraft ?? String(configuredComfyPort(baseUrl) ?? '')
  const parsedComfyPort = parseComfyPort(comfyPortDraft)
  const invalidPort = comfySettingsAddress(baseUrl, comfyPortDraft) === null
  const dirty = !!buffers[pid] || addressDrafts[pid] !== undefined || (pid === 'comfyui' && portDraft !== undefined)
  function discard() {
    supersedeDetection()
    setBuffers(old => ({ ...old, [pid]: undefined }))
    setAddressDrafts(old => ({ ...old, [pid]: undefined }))
    if (pid === 'comfyui') setPortDraft(undefined)
    setShowKey(false)
  }

  useEffect(() => () => { detection.current++ }, [])
  function supersedeDetection() {
    detection.current++
    setTestingComfy(false)
  }
  function changeAddress(baseUrl: string) {
    supersedeDetection()
    if (pid === 'comfyui') setPortDraft(undefined)
    setAddressDrafts(old => ({ ...old, [pid]: undefined }))
    updateProviderConfig(pid, { baseUrl })
  }
  function editAddress(value: string) {
    if (pid !== 'comfyui' && validSettingsBaseUrl(value)) return changeAddress(value)
    supersedeDetection()
    if (pid === 'comfyui') setPortDraft(undefined)
    setAddressDrafts(old => ({ ...old, [pid]: value }))
  }
  function addressError(port: boolean) {
    document.getElementById(port && allowComfyPort ? 'comfy-listen-port' : 'provider-base-url')?.focus()
    toast.error(port ? t('请输入 1–65535 的端口，或选择使用自动识别。') :
      label('请填写有效的 HTTP(S) 地址或站内路径。', 'Enter an HTTP(S) address or same-site path.', 'ใส่ที่อยู่ HTTP(S) หรือเส้นทางในไซต์'))
  }
  function saveOnEnter(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.repeat) return
    event.preventDefault()
    save()
  }
  function save() {
    supersedeDetection()
    setShowKey(false)
    const draft = baseUrl === pCfg.baseUrl ? apiConfig :
      { ...apiConfig, providers: { ...apiConfig.providers, [pid]: { ...pCfg, baseUrl } } }
    const result = saveApiSettings(draft, allowComfyPort ? comfyPortDraft : undefined)
    if (result.ok === false) {
      if (result.issue === 'model') {
        document.getElementById('provider-custom-model')?.focus()
        toast.error(t('请选择或填写有效的模型名称'))
      } else if (result.issue === 'port' || result.issue === 'address') {
        addressError(result.issue === 'port')
      } else toast.error(t('配置未保存，请检查浏览器存储空间或权限。'))
      return
    }
    apply(result.config)
    discard()
    toast.success(t('配置已保存'))
  }

  const handleDetectComfy = async () => {
    const target = comfySettingsAddress(baseUrl, allowComfyPort ? comfyPortDraft : undefined)
    if (target === null) return addressError(true)
    if (!validSettingsBaseUrl(target)) return addressError(false)
    const attempt = ++detection.current
    setTestingComfy(true)
    try {
      const found = await detectComfyUi(target, pCfg.apiKey)
      if (attempt !== detection.current) return
      if (!found) {
        toast.error(t('未找到可用的 ComfyUI，请核对实际监听地址或端口。'), {
          duration: 10000,
        })
        return
      }
      changeAddress(found.baseUrl)
      toast.success(t('已识别：{info}（{url}）', { info: found.info, url: found.baseUrl }))
    } finally {
      if (attempt === detection.current) setTestingComfy(false)
    }
  }

  return (
    <>
      <PageHeader
        title={t('API 接口配置')}
        actions={
          <Button size="sm" asChild>
            <Link to="/studio">
              <SparklesIcon className="size-4" />
              {t('返回合成台')}
            </Link>
          </Button>
        }
      />

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm" role="status">
        <strong>{t('正在用：{channel}', { channel: t(PROVIDER_META[applied.activeProvider].name) })}</strong>
        {switching && <span>{t('将切换为：{channel}', { channel: t(meta.name) })}</span>}
        <span className="text-xs text-muted-foreground">{dirty ? t('本页有改动未应用') : t('浏览不切换渠道')}</span>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-7">
        {PROVIDER_ORDER.map((id) => {
          const itemMeta = PROVIDER_META[id]
          const isActive = pid === id
          const hasKey =
            id === 'comfyui'
              ? Boolean(apiConfig.providers.comfyui.baseUrl.trim())
              : Boolean(apiConfig.providers[id].apiKey.trim())
          return (
            <button
              key={id}
              type="button"
              aria-pressed={isActive}
              onClick={() => {
                setShowKey(false)
                if (isActive) return
                supersedeDetection()
                setPid(id)
              }}
              className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-left transition-all ${
                isActive
                  ? 'border-primary bg-primary/6 font-semibold shadow-xs'
                  : 'border-border/60 bg-card hover:bg-muted/40'
              }`}
            >
              <span className="min-w-0"><span className="block truncate text-sm">{t(itemMeta.name)}{applied.activeProvider === id && <CheckIcon className="ml-1 inline size-3.5 text-emerald-600" aria-label={t('正在用')} />}</span><span className="block text-xs font-normal text-muted-foreground">{buffers[id] || addressDrafts[id] !== undefined || (id === 'comfyui' && portDraft !== undefined) ? t('未应用') : id === 'comfyui' ? t(COMFY_CONNECTION_LABELS[comfyConnection.status]) : hasKey ? t('已配置') : t('未配置 Key')}</span></span>
              <span
                aria-hidden="true"
                className={`size-2 shrink-0 rounded-full ${
                  id === 'comfyui' && comfyConnection.status === 'connected' ? 'bg-emerald-500' : hasKey ? 'bg-amber-500' : 'bg-muted-foreground/30'
                }`}
                title={id === 'comfyui' ? t(COMFY_CONNECTION_LABELS[comfyConnection.status]) : hasKey ? t('已配置，尚未检测') : t('未配置 Key')}
              />
            </button>
          )
        })}
      </div>

      {pid === 'comfyui' && (!switching && !dirty ? <ComfyConnectionStatus /> :
        <p role="status" className="text-xs text-muted-foreground">{t('应用后才会检测连接，也可以手动识别地址。')}</p>)}

      {/* 当前厂商连接配置 */}
      <Section
        title={t('{name} 连接配置', { name: t(meta.name) })}
        actions={
          <div className="flex items-center gap-1.5">
            {pid === 'comfyui' && (
              <>
                <Button variant="outline" size="sm" onClick={handleDetectComfy} disabled={testingComfy}>
                  <ScanSearchIcon className="size-3.5" />
                  {t('自动识别')}
                </Button>
              </>
            )}
            <Button variant="ghost" size="sm" asChild>
              <a href={meta.docUrl} target="_blank" rel="noreferrer">
                <ExternalLinkIcon className="size-3.5" />
                {runningHub ? t('打开应用') : t('文档')}
              </a>
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                supersedeDetection()
                if (pid === 'comfyui') setPortDraft(undefined)
                setAddressDrafts(old => ({ ...old, [pid]: undefined }))
                setShowKey(false)
                updateProviderConfig(pid, {
                  baseUrl: meta.defaultBaseUrl,
                  model: meta.models[0].value,
                })
                toast.info(t('已填入默认值，应用后生效。'))
              }}
            >
              <RotateCcwIcon className="size-3.5" />
              {t('重置')}
            </Button>
          </div>
        }
      >
        <Field
          htmlFor="provider-base-url"
          label={pid === 'comfyui' ? t('ComfyUI 地址 (Base URL)') : 'Base URL'}
          hint={
            pid === 'comfyui'
              ? t('本机可使用监听端口配置或 /comfy 自动识别；直连才需要 --enable-cors-header "{origin}"。', { origin: typeof window !== 'undefined' ? window.location.origin : '*' })
              : undefined
          }
        >
          <Input
            id="provider-base-url"
            disabled={pid === 'pixai' || pid === 'seedance' || runningHub}
            type={pid === 'comfyui' ? 'text' : 'url'}
            value={baseUrl}
            aria-invalid={!validSettingsBaseUrl(baseUrl)}
            onKeyDown={saveOnEnter}
            onChange={(e) => editAddress(e.target.value)}
            placeholder={meta.defaultBaseUrl}
          />
        </Field>

        {allowComfyPort && <Field htmlFor="comfy-listen-port" label={t('ComfyUI 监听端口')}
          hint={t('按 ComfyUI 地址栏或控制台填入实际端口（1–65535）。填写后仍走本机代理，无需改跨域设置。')}>
          <div className="flex flex-wrap items-center gap-2">
            <Input id="comfy-listen-port" className="w-36" inputMode="numeric" autoComplete="off"
              onKeyDown={saveOnEnter}
              value={comfyPortDraft} onChange={event => { supersedeDetection(); setPortDraft(event.target.value.trim()) }}
              aria-invalid={invalidPort} placeholder={t('输入实际端口')} />
            <Button type="button" variant="outline" disabled={!parsedComfyPort}
              onClick={() => parsedComfyPort && changeAddress('/comfy/port/' + parsedComfyPort)}>{t('使用此端口')}</Button>
            <Button type="button" variant="ghost"
              onClick={() => changeAddress('/comfy')}>{t('使用自动识别')}</Button>
          </div>
        </Field>}

        <Field htmlFor="provider-api-key" label={runningHub ? t(meta.name) + ' API Key' : pid === 'comfyui' ? t('API Key（可选，本地留空）') : 'API Key'}>
          <div className="relative">
            <Input
              id="provider-api-key"
              onKeyDown={saveOnEnter}
              autoComplete="off"
              type={showKey ? 'text' : 'password'}
              value={pCfg.apiKey}
              onChange={(e) => { supersedeDetection(); updateProviderConfig(pid, { apiKey: e.target.value }) }}
              placeholder={
                pid === 'comfyui'
                  ? t('本地 ComfyUI 无需填写，远程鉴权可填 Token')
                  : t('输入 API Key（仅保存在本地浏览器）')
              }
              className="pr-10"
            />
            <button
              type="button"
              aria-label={showKey ? t('隐藏 API Key') : t('显示 API Key')}
              onClick={() => setShowKey((s) => !s)}
              className="absolute top-1/2 right-3 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            >
              {showKey ? <EyeOffIcon className="size-4" /> : <EyeIcon className="size-4" />}
            </button>
          </div>
        </Field>

        {runningHub && <Field label={t('获取 API Key')} hint={t('国内版和海外版的 Key 分开保存，仅发往对应站点，不互用。')}>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" asChild>
              <a href={RUNNINGHUB_APPS['runninghub-cn'].keyUrl} target="_blank" rel="noopener noreferrer">
                <ExternalLinkIcon className="size-3.5" />{t('获取国内 API Key')}
              </a>
            </Button>
            <Button variant="outline" size="sm" asChild>
              <a href={RUNNINGHUB_APPS['runninghub-global'].keyUrl} target="_blank" rel="noopener noreferrer">
                <ExternalLinkIcon className="size-3.5" />{t('获取海外 API Key')}
              </a>
            </Button>
          </div>
        </Field>}

        {isRunningHubProvider(pid) && <RunningHubCheck key={pid} provider={pid} apiKey={pCfg.apiKey} />}
        {!runningHub && pid !== 'comfyui' && <p className="text-xs text-muted-foreground">{t('连接未验证')} · {t('此渠道未提供只读检查。不会提交测试生成。')}</p>}

        {pid !== 'comfyui' && (
          <Field htmlFor="provider-model" label={t('默认模型 ID')}>
            <Select
              value={pCfg.model}
              onValueChange={(v) => updateProviderConfig(pid, { model: v })}
            >
              <SelectTrigger id="provider-model" className="w-full font-mono text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {meta.models.map((m) => (
                  <SelectItem key={m.value} value={m.value} className="font-mono text-xs">
                    {t(m.label)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        )}

        {pid !== 'comfyui' && pCfg.model === 'custom' && (
          <Field htmlFor="provider-custom-model" label={t('自定义模型 ID')}>
            <Input
              id="provider-custom-model" aria-invalid={!pCfg.customModel.trim()}
              onKeyDown={saveOnEnter}
              value={pCfg.customModel}
              onChange={(e) => updateProviderConfig(pid, { customModel: e.target.value })}
              placeholder={pid === 'doubao' ? t('ep-2026xxxx 或模型 ID') : t('输入模型 ID')}
              className="font-mono text-xs"
            />
          </Field>
        )}
      </Section>

      {pid === 'comfyui' && (
        <p className="text-sm text-muted-foreground">{t('模型由工作流决定。请返回合成台导入工作流，并设置人像、服装和姿势节点。')}</p>
      )}

      {/* 全局传输设置 */}
      {pid === 'pixai' && <p className="text-sm text-muted-foreground">{t('支持 Tsubaki.3 和 Tsubaki.3 Flash，每次输出一张。人像、服装、姿势各一图，按原始图片上传；默认启用本站代理。Key 随请求发送到本站代理与 PixAI，请仅在可信部署上使用。')}</p>}
      {pid === 'seedance' && <p className="text-sm text-muted-foreground">{t('真真 AI 使用同源代理。生成时，本地参考图会上传至真真 AI，公开图片地址可直接传递。')}</p>}
      {runningHub && <p className="text-sm text-muted-foreground">{t('RunningHub 使用同源代理，按应用的实际输入上传参考图。')}</p>}
      {pid !== 'comfyui' && pid !== 'seedance' && !runningHub && (
        <Section title={t('全局请求选项')}>
          {pid !== 'pixai' && <Field htmlFor="provider-image-mode" label={t('参考图传参方式')}>
            <Select
              value={apiConfig.imagePassMode}
              onValueChange={(v) => updateApiConfig({ imagePassMode: v as ImagePassMode })}
            >
              <SelectTrigger id="provider-image-mode" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="url">{t('传递图片 URL（免上传文件，推荐）')}</SelectItem>
                <SelectItem value="base64">{t('转 Base64 编码传输')}</SelectItem>
              </SelectContent>
            </Select>
          </Field>}

          <Field
            htmlFor="provider-proxy"
            label={t('服务端 CORS 代理 (/api/proxy)')}
            hint={t('默认关闭（浏览器直连）；切换到阿里云百炼 (Qwen)、火山方舟 (Doubao) 或 PixAI 时会自动开启。仅支持白名单域名（可通过服务端环境变量 PROXY_ALLOWED_ORIGINS 扩展）')}
          >
            <div className="flex h-9 items-center justify-between rounded-xl border bg-background px-3">
              <span className="text-xs text-muted-foreground">
                {apiConfig.useProxy ? t('已启用（解决跨域限制）') : t('已关闭（浏览器直连）')}
              </span>
              <Switch
                id="provider-proxy"
                checked={apiConfig.useProxy}
                onCheckedChange={(v) => updateApiConfig({ useProxy: v })}
              />
            </div>
          </Field>
        </Section>
      )}

      <div className="flex flex-wrap items-center justify-end gap-2">
        <p className="mr-auto text-xs text-muted-foreground">{t('只应用当前页。离开配置页将丢弃未应用的修改，已提交任务不变。')}</p>
        {(dirty || switching) && <Button size="sm" variant="outline" onClick={() => { discard(); setPid(applied.activeProvider) }}>{t('取消')}</Button>}
        <Button size="sm" onClick={save}>
          <CheckIcon className="size-4" />
          {t('保存并应用到合成台')}
        </Button>
      </div>

      <section className="rounded-xl border p-4 text-sm" aria-label={t('隐私与会话锁')}>
        <label className="flex items-start gap-2"><input type="checkbox" checked={lockOnStartup} onChange={e=>setLockOnStartup(e.target.checked)} />{t('新会话默认进入安全模式')}</label>
        <p className="mt-1 text-xs text-muted-foreground">{t('私密标签会阻止公开发布和通用打包，不是加密；未标记不代表已审核。')}</p>
      </section>
      <RuntimeDiagnosticsPanel />
      <GalleryStoragePanel />
      <PersonalBackupPanel />
    </>
  )
}
