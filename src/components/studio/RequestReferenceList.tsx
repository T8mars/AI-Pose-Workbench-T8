import { t, term } from '@/i18n'
import { Button } from '@/components/ui/button'
import { referenceNumberChanges, referencedPictureNumbers, type ReferenceAnchor, type RequestReference } from '@/lib/requestReferences'

function referenceName(ref?: RequestReference) {
  if (!ref) return t('无对应图片')
  return [t(ref.label), ...(ref.kind === 'sheet' ? [] : [ref.name, ...ref.variants.map(term)])].filter(Boolean).join(' · ')
}

export function RequestReferenceList({ refs, runningHub, stitched, bindings }: {
  refs: RequestReference[]
  runningHub: boolean
  stitched?: boolean
  bindings?: Array<{ nodeId: string; fieldName: string }>
}) {
  return <details data-sent-references="" className="space-y-2">
    <summary className="cursor-pointer font-medium">{t('参考图发送清单')}</summary>
    <p className="text-muted-foreground">{t(runningHub ? (bindings ? '下方为本次提交绑定的节点，不代表模型内部图序。' : '以下是工作台的准备顺序。RunningHub 节点将在提交时核对，模型内部图序未知。') : '以下按请求中图片数组的顺序列出。')}</p>
    {refs.length ? <ol aria-label={t('参考图顺序')} className="space-y-1.5">
      {refs.map((ref, index) => <li key={index} tabIndex={-1} data-sent-slot={index+1} className="break-words rounded focus:ring-2 focus:ring-teal-600">
        <span className="font-medium">{t('图{n}', { n: index + 1 })}</span>{' · '}{referenceName(ref)}
        {ref.kind === 'sheet' && <span className="text-muted-foreground">{' · '}{t('作为最后一张单独发送')}</span>}
        {bindings?.[index] && <code className="text-muted-foreground">{' · '}{bindings[index].nodeId}.{bindings[index].fieldName}</code>}
      </li>)}
    </ol> : <p className="text-muted-foreground">{t('此请求没有参考图。')}</p>}
    {!bindings && (runningHub || !refs.some((ref) => ref.kind === 'sheet')) &&
      <p className="text-muted-foreground">{t(runningHub && stitched ? '当前 RunningHub 应用不发送拼图。' : '不发送拼图。')}</p>}
  </details>
}

export function ReferenceNumberWarning({ prompt, current, anchor, acknowledge }: {
  prompt: string
  current: ReferenceAnchor
  anchor?: ReferenceAnchor
  acknowledge: () => void
}) {
  const numbers = referencedPictureNumbers(prompt)
  if (!numbers.length) return null
  const changes = referenceNumberChanges(numbers, current, anchor)
  const channelChanged = anchor && current.provider !== anchor.provider
  if (anchor && !channelChanged && changes.length === 0) return null
  return <div className="space-y-1 rounded-md border border-amber-600/40 bg-amber-500/5 px-2 py-1.5">
    <p role="status" className="font-medium">{t('请核对手写提示词中的图号，系统未修改提示词。')}</p>
    {channelChanged && <p>{t('生成渠道已切换，请重新核对图号。')}</p>}
    {changes.map(({ number, before, after }) => <p key={number} className="break-words">
      {t('图{n}', { n: number })}{'：'}{anchor && before ? t('原：{name} → ', { name: referenceName(before) }) : ''}{t('现：{name}', { name: referenceName(after) })}
    </p>)}
    {(!anchor || channelChanged || changes.some((change) => change.after)) &&
      <Button variant="ghost" size="sm" type="button" onClick={acknowledge}>{t('已核对当前顺序')}</Button>}
  </div>
}
