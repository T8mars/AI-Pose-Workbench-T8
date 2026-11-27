import { Button } from '@/components/ui/button'
import { t } from '@/i18n'

export function CatalogOrder({ latest, onChange }: { latest: boolean; onChange: (latest: boolean) => void }) {
  return (
    <div role="group" aria-label={t('图库排序')} className="flex flex-wrap items-center gap-1.5">
      <Button size="sm" variant={latest ? 'default' : 'outline'} aria-pressed={latest} onClick={() => onChange(true)}>{t('最新')}</Button>
      <Button size="sm" variant={latest ? 'outline' : 'default'} aria-pressed={!latest} onClick={() => onChange(false)}>{t('默认顺序')}</Button>
    </div>
  )
}
