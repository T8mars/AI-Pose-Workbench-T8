import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { t } from '@/i18n'
import { referenceImageUrl, type ReferenceKind } from '@/lib/recipeImages'
import type { RequestReference } from '@/lib/requestReferences'
import { REFERENCE_ROLES, REFERENCE_ROLE_LABELS, referenceResize, renderReferencePrompt } from '@/lib/referenceRoles'
import type { ApiConfig, RecipeState } from '@/types/gallery'

export function ReferenceRoleEditor({ config, recipe, prompt, insert }: {
  config: ApiConfig; recipe: RecipeState; prompt: string; insert: (role: ReferenceKind) => void
}) {
  const resolved = renderReferencePrompt(config, recipe, prompt)
  return <div className="space-y-2 text-xs">
    <div role="group" aria-label={t('插入参考角色')} className="flex flex-wrap gap-1.5">
      {REFERENCE_ROLES.map(role => {
        const target = resolved.projection[role]
        const label = t(REFERENCE_ROLE_LABELS[role])
        return <Button key={role} type="button" variant="outline" size="sm" onClick={() => insert(role)}
          aria-label={t('插入{role}引用', { role: label })}>
          {label} · {target?.index ? t('图{n}', {n:target.index}) : t(recipe[role] ? '图号未确定' : '未选择')}
        </Button>
      })}
    </div>
    <p className="text-muted-foreground">{t('只解析插入的角色标记；换图后重新计算图号，不改你手写的文字或图号。')}</p>
    {resolved.text !== prompt && resolved.problems.length === 0 && <details className="space-y-1.5">
      <summary className="cursor-pointer font-medium">{t('预览解析后的提示词')}</summary>
      <p className="whitespace-pre-wrap break-words rounded-md border p-2">{resolved.text}</p>
    </details>}
  </div>
}

type Geometry = {width: number; height: number}
function outputRatio(output: string) {
  const match = /^(\d+)\s*(?::|×|x|X|\*)\s*(\d+)$/.exec(output)
  if (!match || +match[1] <= 0 || +match[2] <= 0) return undefined
  return +match[1] / +match[2]
}

function LocalImageGeometry({ refItem, index, config, ratio }: {
  refItem: Exclude<RequestReference,{kind:'sheet'}>; index: number; config: ApiConfig; ratio?: number
}) {
  const source = refItem.source
  const [status,setStatus] = useState<Geometry | 'remote' | 'failed' | null>(null)
  useEffect(()=>{
    let active = true
    let uri: URL
    try { uri = new URL(referenceImageUrl(source), window.location.href) }
    catch { setStatus('failed'); return }
    const local = uri.origin === window.location.origin || uri.protocol === 'data:' && /^data:image\//i.test(source)
    if (!local) { setStatus('remote'); return }
    setStatus(null)
    const image = new Image()
    image.src = uri.href
    void image.decode().then(() => {
      if (active) setStatus(image.naturalWidth && image.naturalHeight ? {width:image.naturalWidth,height:image.naturalHeight} : 'failed')
    }, () => { if (active) setStatus('failed') })
    return () => { active = false; image.removeAttribute('src') }
  }, [source])
  const extent = status && typeof status === 'object' ? status : undefined
  const sent = extent && referenceResize(config, source, extent.width, extent.height)
  const short = sent && extent && (sent.width!==extent.width || sent.height!==extent.height)
  const differs = extent && ratio && Math.abs(Math.log((extent.width / extent.height) / ratio)) >= 0.12
  return <li className="break-words">
    {t('图{n}',{ n:index })} · {t(refItem.label)}{refItem.variants.length > 0 && ' · ' + refItem.variants.map(value=>t(value)).join(' · ')} · {' '}
    {extent ? `${extent.width} × ${extent.height}` : t(status==='remote' ? '远程图片尺寸未读取' : status==='failed' ? '无法读取图片尺寸' : '读取尺寸中…')}
    {short && sent && <> → {sent.width} × {sent.height} · {t('发送前等比缩小，不裁切')}</>}
    {differs && <span>{' · '}{t('参考画幅与输出不同，构图边缘可能变化')}</span>}
  </li>
}

export function ReferenceGeometry({ refs, config, recipe, output }: {
  refs: RequestReference[]; config: ApiConfig; recipe: RecipeState; output: string
}) {
  const [opened,setOpened] = useState(false)
  const outputKind = recipe.pose?.pose3dOutput || (recipe.pose?.useDepth && recipe.pose.source !== 'upload' ? 'depth' : undefined)
  const dedicated = config.activeProvider === 'comfyui'
  return <>
    {outputKind && outputKind !== 'model' && <p className="text-amber-700 dark:text-amber-300">
      {t(dedicated ? '深度图或骨架按已绑定的节点发送；未核实该工作流是否有专用控制，不能保证精确约束。'
        : '当前渠道将深度图或骨架当普通参考图发送，不支持单独的深度或骨架控制。')}
    </p>}
    {refs.length > 0 && <details onToggle={event=>setOpened(event.currentTarget.open)} className="space-y-1.5">
      <summary className="cursor-pointer font-medium">{t('参考图尺寸与裁切检查')}</summary>
      <p className="text-muted-foreground">{t('只读取本机或内嵌图片。工作台等比放缩、不裁切；输出构图由渠道或工作流决定。直接上传到合成台的图片长边已限制为 1024。')}</p>
      {opened && <ol className="space-y-1" aria-label={t('参考图片尺寸')}>
        {refs.map((ref,index) => ref.kind === 'sheet'
          ? <li key="sheet">{t('图{n}',{n:index+1})} · {t('合成拼图')} · {ref.members.length * 480 + (ref.members.length + 1)*20} × 742</li>
          : <LocalImageGeometry key={ref.kind+ref.id} refItem={ref} index={index+1} ratio={outputRatio(output)} config={config} />)}
      </ol>}
    </details>}
  </>
}
