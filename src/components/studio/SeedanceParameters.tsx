import { Field } from '@/components/common/FormSection'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { t } from '@/i18n'
import { SEEDANCE_QUALITIES, seedanceModel, seedanceParamsFor } from '@/services/seedanceModels'
import type { SeedanceParams } from '@/types/gallery'

function ParameterSelect({ label, value, options, onChange, display = (option) => option, disabled }: {
  label: string
  value: string
  options: readonly string[]
  onChange: (value: string) => void
  display?: (option: string) => string
  disabled?: boolean
}) {
  return (
    <Field label={label}>
      <Select value={value} onValueChange={onChange} disabled={disabled}>
        <SelectTrigger aria-label={label} className="w-full"><SelectValue /></SelectTrigger>
        <SelectContent>
          {options.map((option) => <SelectItem key={option} value={option}>{display(option)}</SelectItem>)}
        </SelectContent>
      </Select>
    </Field>
  )
}

export function SeedanceParameters({ modelId, settings, onChange, advanced, referenceCount = 0 }: {
  modelId: string
  settings?: SeedanceParams
  onChange: (patch: SeedanceParams) => void
  advanced: boolean
  referenceCount?: number
}) {
  const model = seedanceModel(modelId)
  if (!model) return null
  const params = seedanceParamsFor(model, settings)
  const custom = params.resolution === 'custom'
  const autoDimensions = model.family === 'mai27' && referenceCount > 0
  const autoLabel = (option: string) => option === 'auto' ? t('自动') : option
  const numeric = (value: string) => value === '' ? undefined : Number(value)

  return <>
    {!autoDimensions && model.resolutions.length > 0 && <ParameterSelect label={t('分辨率')} value={params.resolution} options={model.resolutions}
      display={(option) => option === 'custom' ? t('自定义尺寸') : option.toUpperCase()}
      onChange={(resolution) => onChange({ resolution })} />}
    {!autoDimensions && !custom && params.ratio && model.ratios && (
      <ParameterSelect label={t('输出比例')} value={params.ratio} options={model.ratios}
        display={autoLabel} onChange={(ratio) => onChange({ ratio })} />
    )}
    {custom && model.family === 'dola' && <>
      <Field label={t('宽度（像素）')}>
        <Input aria-label={t('宽度（像素）')} type="number" min={240} max={model.background ? 11520 : 8192}
          value={params.width ?? ''} onChange={(e) => onChange({ width: numeric(e.target.value) })} />
      </Field>
      <Field label={t('高度（像素）')}>
        <Input aria-label={t('高度（像素）')} type="number" min={240} max={model.background ? 11520 : 8192}
          value={params.height ?? ''} onChange={(e) => onChange({ height: numeric(e.target.value) })} />
      </Field>
    </>}
    {custom && model.family === 'qwen30' && (
      <Field label={t('尺寸（宽*高）')}>
        <Input aria-label={t('尺寸（宽*高）')} placeholder="1024*1024" value={params.size ?? ''}
          onChange={(e) => onChange({ size: e.target.value })} />
      </Field>
    )}
    {!autoDimensions && custom && model.family === 'mai27' && <>
      <Field label={t('宽度（像素）')}><Input aria-label={t('宽度（像素）')} type="number" min={768}
        value={params.width ?? ''} onChange={(e) => onChange({ width: numeric(e.target.value) })} /></Field>
      <Field label={t('高度（像素）')}><Input aria-label={t('高度（像素）')} type="number" min={768}
        value={params.height ?? ''} onChange={(e) => onChange({ height: numeric(e.target.value) })} /></Field>
    </>}
    <p className="col-span-full text-xs text-muted-foreground">{model.family === 'gk15Edit' ? t('只使用一张参考图。') :
      t('参考图支持 {min}–{max} 张。', { min: model.minRefs, max: model.maxRefs })}{autoDimensions && ' ' + t('参考图模式由模型决定输出尺寸。')}</p>
    {advanced && <>
      {model.formats && params.format && (
        <ParameterSelect label={t('输出格式')} value={params.background === 'transparent' ? 'png' : params.format}
          options={model.formats} disabled={params.background === 'transparent'} onChange={(format) => onChange({ format })} />
      )}
      {model.quality && <ParameterSelect label={t('质量')} value={params.quality} options={SEEDANCE_QUALITIES}
        display={autoLabel} onChange={(quality) => onChange({ quality: quality as SeedanceParams['quality'] })} />}
      {model.family === 'mai27' && <ParameterSelect label={t('背景')} value={params.background === 'opaque' ? 'opaque' : 'auto'}
        options={['auto', 'opaque']} display={(option) => option === 'opaque' ? t('不透明') : t('自动')}
        onChange={(background) => onChange({ background: background as SeedanceParams['background'] })} />}
      {model.background && <>
        <ParameterSelect label={t('背景')} value={params.background || 'auto'} options={['auto', 'transparent', 'opaque']}
          display={(option) => option === 'transparent' ? t('透明') : option === 'opaque' ? t('不透明') : t('自动')}
          onChange={(background) => onChange({ background: background as SeedanceParams['background'] })} />
        <Field label={t('添加水印')}>
          <Switch aria-label={t('添加水印')} checked={Boolean(params.watermark)} onCheckedChange={(watermark) => onChange({ watermark })} />
        </Field>
      </>}
      {model.seedMax !== undefined && (
        <Field label={t('Seed（留空为随机）')}>
          <Input aria-label={t('Seed（留空为随机）')} type="number" min={0} max={model.seedMax} step={1}
            value={params.seed ?? ''} onChange={(e) => onChange({ seed: numeric(e.target.value) })} />
        </Field>
      )}
      {model.family === 'qwen30' && <>
        <Field label={t('负向提示词')}>
          <Textarea aria-label={t('负向提示词')} maxLength={600} value={params.negativePrompt || ''}
            onChange={(e) => onChange({ negativePrompt: e.target.value })} />
        </Field>
        <ParameterSelect label={t('提示词扩写')} value={params.promptExtend === undefined ? 'default' : params.promptExtend ? 'on' : 'off'}
          options={['default', 'on', 'off']}
          display={(option) => option === 'default' ? t('模型默认') : option === 'on' ? t('开启') : t('关闭')}
          onChange={(option) => onChange({ promptExtend: option === 'default' ? undefined : option === 'on' })} />
        {params.promptExtend && <ParameterSelect label={t('扩写模式')} value={params.promptExtendMode || 'default'}
          options={['default', 'direct', 'agent']} display={(option) => option === 'default' ? t('模型默认') : option}
          onChange={(option) => onChange({ promptExtendMode: option === 'default' ? undefined : option as SeedanceParams['promptExtendMode'] })} />}
      </>}
    </>}
  </>
}
