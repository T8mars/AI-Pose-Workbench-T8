import { useLayoutEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { t } from '@/i18n'
import type { ReferencePreview } from '@/lib/referenceImport'
import type { SimilarityReview } from '@/lib/referenceSimilarity'

export function ImportSimilarity({ preview }: { preview: ReferencePreview }) {
  const job = useRef<AbortController | null>(null)
  const [state, setState] = useState<SimilarityReview | 'scanning' | 'error'>()

  useLayoutEffect(() => () => { job.current?.abort(); job.current = null }, [])

  async function run() {
    if (job.current) return
    const controller = job.current = new AbortController()
    setState('scanning')
    try {
      const reply = await preview.compare(controller.signal)
      if (!controller.signal.aborted) setState(reply)
    } catch {
      if (!controller.signal.aborted) setState('error')
    } finally {
      if (controller === job.current) job.current = null
    }
  }

  return <section className="grid min-w-0 gap-2 rounded-lg border p-2 text-xs">
    <Button type="button" size="sm" variant="outline" disabled={state === 'scanning'} onClick={() => void run()}>
      {state === 'scanning' ? t('本机比对中…') : t('检查近似图')}
    </Button>
    <p className="text-muted-foreground">{t('可选。比对本批前 50 张新增图和同类最近 60 张非私密自定义图，只提示，不改变导入。支持小于等于 12 MiB 的常规 PNG、JPG、WebP。')}</p>
    <div aria-live="polite">
      {state === 'error' && <p>{t('比对不可用，请重选文件或跳过此项。')}</p>}
      {typeof state === 'object' && <>
        <p>{t('已读取 {n} 张，跳过 {skip} 张。', { n: state.checked, skip: state.skipped })}</p>
        {!state.examples.length && <p>{t('本次抽查未发现可提示的组合。')}</p>}
        {state.examples.map(({ incoming, compared, views }) => <div key={incoming.id} className="mt-2 border-t pt-2">
          <p className="mb-1 font-medium">{views ? t('同动作多视图？仅文件名提示') : t('可能相似，请自行核对')}</p>
          <div className="grid grid-cols-2 gap-2">
            {[incoming, compared].map(image => <figure key={image.id} className="min-w-0">
              <img className="h-28 w-full rounded bg-muted object-contain" alt={image.name} src={image.src} />
              <figcaption className="break-all">{image.existing ? t('已有素材') : t('本批新增')} · {image.name}</figcaption>
            </figure>)}
          </div>
        </div>)}
        {state.more && <p>{t('仅展示前 6 组。')}</p>}
      </>}
    </div>
  </section>
}
