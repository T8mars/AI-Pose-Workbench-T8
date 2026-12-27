import * as React from 'react'
import { Aperture, Braces, Camera, ChevronDown, Clapperboard, Lightbulb, MapPin, RotateCcw, ScanFace, Shuffle, type LucideIcon } from 'lucide-react'
import {
  applyArtPreset, ART_FIELDS, ART_GUARDS, ART_KEYS, ART_MODES, ART_PRESETS, ART_SCRIPTS, artSteps, defaultArt, insertArtVariable, setArtChoice,
  type ArtGuard, type ArtKey, type ArtMode, type PhotoArt,
} from '@/lib/photoArt'

type Props = { value: PhotoArt; onChange: (next: PhotoArt) => void; defaultOpen?: boolean }
const guardKeys = Object.keys(ART_GUARDS) as ArtGuard[]
const groups: { title: string; icon: LucideIcon; fields: ArtKey[] }[] = [
  { title: '场景、表情与道具', icon: MapPin, fields: ['scene', 'expression', 'prop'] },
  { title: '摄影与景深', icon: Camera, fields: ['lens', 'aperture', 'angle', 'framing', 'composition'] },
  { title: '灯光、画风与色彩', icon: Lightbulb, fields: ['light', 'style', 'color'] },
]
const variables = [...ART_KEYS.map(key => ART_FIELDS[key].label), '动作', '轮次', '总轮数', '人像', '服装', '姿势']
const control = 'w-full min-w-0 rounded-md border bg-background px-2 py-1.5 text-xs focus-visible:outline-2 focus-visible:outline-ring'
const chip = 'rounded-md border px-2 py-1.5 text-xs transition-colors hover:bg-muted aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground'
const hint = 'text-xs leading-relaxed text-muted-foreground'

function Section({ title, icon: Icon, info, children }: {
  title: string; icon: LucideIcon; info: string; children: React.ReactNode
}) {
  return <details className="group/art-section min-w-0">
    <summary className="flex cursor-pointer list-none items-center gap-2 py-2.5 [&::-webkit-details-marker]:hidden">
      <Icon className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="shrink-0 font-medium">{title}</span>
      <span className="ml-auto min-w-0 truncate text-muted-foreground">{info}</span>
      <ChevronDown className="size-3.5 shrink-0 transition-transform group-open/art-section:rotate-180" />
    </summary>
    <div className="grid min-w-0 gap-2 pb-3">{children}</div>
  </details>
}

function ArtField({ field, value, onChange }: Props & { field: ArtKey }) {
  const active = value.choices[field]
  const { mode, values } = active
  const { label, options } = ART_FIELDS[field]
  const names = Object.keys(options)
  // Keep drafts only while editing the same choice. A parent preset or a loaded
  // series replaces that object and must not pick up another shoot's drafts.
  const drafts = React.useRef<{ owner: typeof active; modes: Partial<Record<ArtMode, string[]>> } | null>(null)
  const update = (next: ArtMode, selected?: string[]) => {
    const modes = drafts.current?.owner === active ? drafts.current.modes : {}
    modes[mode] = values
    const fallback = mode === 'custom' || next === 'custom' ? [] : values
    const updated = setArtChoice(value, field, next, selected ?? modes[next] ?? fallback)
    drafts.current = { owner: updated.choices[field], modes }
    onChange(updated)
  }
  const toggle = (name: string) => update('range', values.includes(name) ? values.filter(item => item !== name) : [...values, name])
  return <div className="grid min-w-0 grid-cols-[2.25rem_4.6rem_minmax(0,1fr)] items-center gap-1.5">
    <span>{label}</span>
    <select className={control} aria-label={label + '模式'} value={mode}
      onChange={event => update(event.target.value as ArtMode)}>
      {Object.entries(ART_MODES).map(([id, title]) => <option key={id} value={id}>{title}</option>)}
    </select>
    {mode === 'custom'
      ? <input aria-label={'手写' + label} className={control} placeholder={'描述' + label} maxLength={160} value={values[0] || ''}
          onChange={event => update('custom', [event.target.value])} />
      : mode === 'range'
        ? <span className={values.length ? hint : 'text-amber-700 dark:text-amber-400'}>{values.length ? '已选 ' + values.length + ' 项 · 范围内随机' : '请在下方多选'}</span>
        : mode === 'random'
          ? <span className="flex min-w-0 items-center gap-1 text-muted-foreground"><Shuffle className="size-3 shrink-0" />从 {names.length} 项抽取</span>
          : <select aria-label={label + '选项'} className={control} value={values[0] ?? ''}
              onChange={event => update(event.target.value ? 'fixed' : 'inherit', [event.target.value])}>
              <option value="">{field === 'style' ? '沿用工作台画风' : '不指定'}</option>
              {Object.entries(options).map(([name, detail]) => <option key={name} value={name} title={detail}>{name}</option>)}
            </select>}
    {mode === 'range' && <div role="group" aria-label={label + '随机范围'} className="col-span-3 flex flex-wrap gap-1 rounded-lg bg-muted/40 p-2">
      {names.map(name => <button type="button" key={name} className={chip}
        title={(options as Record<string, string>)[name]} aria-pressed={values.includes(name)} onClick={() => toggle(name)}>{name}</button>)}
    </div>}
    {mode === 'fixed' && (field === 'aperture' || field === 'lens') &&
      <span className={'col-span-3 ' + hint}>{(options as Record<string, string>)[values[0]]}</span>}
  </div>
}

export function PhotoArtPanel({ value, onChange, defaultOpen = false }: Props) {
  const notes = React.useRef<HTMLTextAreaElement>(null)
  const [open, setOpen] = React.useState(defaultOpen)
  const [reset, setReset] = React.useState<{ before: PhotoArt; after: PhotoArt }>()
  const beforeReset = reset?.after === value ? reset.before : undefined
  const [full, setFull] = React.useState<PhotoArt>()
  const active = ART_KEYS.filter(key => value.choices[key].mode !== 'inherit')
  const preset = ART_PRESETS.find(item => Object.entries(item.settings).every(([id, name]) => {
    const picked = value.choices[id as ArtKey]
    return picked.mode === 'fixed' && picked.values[0] === name
  }))
  const summary = (keys: ArtKey[]) => keys.filter(key => active.includes(key)).map(key => {
    const { mode, values } = value.choices[key]
    return mode === 'fixed' ? values[0] : ART_FIELDS[key].label + ART_MODES[mode]
  }).join(' · ')
  const script = ART_SCRIPTS.find(item => item.steps.join('\n') === value.script)
  const count = artSteps(value.script).length
  const [draft, setDraft] = React.useState<{ owner: PhotoArt; text: string }>()
  const manualScript = (!script && value.script) || (draft?.owner === value ? draft.text : '')
  const update = (next: PhotoArt) => {
    setDraft(manualScript ? { owner: next, text: manualScript } : undefined)
    setReset(undefined)
    setFull(undefined)
    onChange(next)
  }
  // Restore this insertion's caret at commit, before the next user input.
  // A later animation frame could otherwise steal focus or undo a fresh selection.
  const insertion = React.useRef<{ owner: PhotoArt; caret: number } | null>(null)
  React.useLayoutEffect(() => {
    const pending = insertion.current
    insertion.current = null
    if (!pending || pending.owner !== value || !notes.current) return
    notes.current.focus()
    notes.current.setSelectionRange(pending.caret, pending.caret)
  }, [value])
  function insert(name: string) {
    const start = notes.current?.selectionStart ?? value.notes.length
    const end = notes.current?.selectionEnd ?? start
    const next = insertArtVariable(value.notes, start, end, name)
    if (!next) {
      setFull(value)
      return
    }
    const owner = { ...value, notes: next.notes }
    insertion.current = { owner, caret: next.caret }
    update(owner)
  }
  return <details className="min-w-0 rounded-xl border bg-card text-xs text-card-foreground" open={open}
    onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2.5 [&::-webkit-details-marker]:hidden">
      <Aperture className="size-4 shrink-0" />
      <span className="shrink-0 text-sm font-semibold">创意参数</span>
      <span className="ml-auto min-w-0 truncate text-muted-foreground">{[
        preset?.label || (active.length ? active.length + ' 项已设' : ''), value.series && '系列一致',
        count > 0 && count + ' 拍', value.notes.trim() && '补充指令',
      ].filter(Boolean).join(' · ') || '预设与拍摄脚本'}</span>
      <ChevronDown className={'size-4 shrink-0 transition-transform ' + (open ? 'rotate-180' : '')} />
    </summary>
    <div className="divide-y px-3">
      <div className="grid gap-2 pb-3">
        <div className="flex items-center justify-between gap-2">
          <span className="font-medium">摄影预设</span>
          <button type="button" className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"
            onClick={() => {
              if (beforeReset) update(beforeReset)
              else {
                const after = defaultArt()
                setReset({ before: value, after })
                onChange(after)
              }
            }}>
            <RotateCcw className="size-3" />{beforeReset ? '撤销重置' : '重置创意参数'}
          </button>
        </div>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(4.8rem,1fr))] gap-1.5">
          {ART_PRESETS.map(item => <button key={item.id} type="button" className={chip}
            title={Object.values(item.settings).join(' · ')} aria-pressed={item === preset}
            onClick={() => update(applyArtPreset(value, item.id))}>{item.label}</button>)}
        </div>
        <label className="flex cursor-pointer items-start gap-2 rounded-lg bg-muted/60 p-2">
          <input className="mt-0.5 size-3.5 shrink-0 accent-primary" type="checkbox" aria-label="系列一致" checked={value.series}
            onChange={event => update({ ...value, series: event.target.checked })} />
          <span className="grid gap-0.5"><span className="font-medium">系列一致</span>
            <span className={hint}>整组只抽一次场景、道具、镜头、光圈、灯光、画风和色彩。人像与服装请在参考图中单独锁定。</span></span>
        </label>
      </div>
      {groups.map(group => <Section key={group.title} icon={group.icon} title={group.title} info={summary(group.fields)}>
        {group.fields.filter(key=>!value.grid||key!=='framing'&&key!=='light').map(key => <ArtField key={key} field={key} value={value} onChange={update} />)}
        {group.fields.includes('style') && <p className={hint}>指定画风后替代工作台的画风预设，保留风格卡补充文字。</p>}
      </Section>)}
      <Section title="人物与动作约束" icon={ScanFace} info={guardKeys.filter(key => value.guards[key]).length + ' / ' + guardKeys.length}>
        <div className="flex flex-wrap gap-1.5">
          {guardKeys.map(key => <button type="button" key={key} className={chip} aria-pressed={value.guards[key]}
            onClick={() => update({ ...value, guards: { ...value.guards, [key]: !value.guards[key] } })}>
            {ART_GUARDS[key]}
          </button>)}
        </div>
        <p className={hint}>仅向模型强调所选特征，不保证完全复刻。关闭「姿势优先」后，动作以拍摄脚本为准。</p>
      </Section>
      <Section title="拍摄脚本" icon={Clapperboard} info={count ? (script?.label || count + ' 拍') : '一行一轮'}>
        <select className={control} aria-label="动作脚本预设" value={script?.label || (value.script ? 'custom' : '')}
          onChange={event => update({ ...value, script: event.target.value === 'custom' ? manualScript :
            ART_SCRIPTS.find(item => item.label === event.target.value)?.steps.join('\n') ?? '' })}>
          <option value="">不用脚本</option>
          {ART_SCRIPTS.map(item => <option key={item.label} value={item.label}>{item.label} · {item.steps.length} 拍</option>)}
          {manualScript && <option value="custom">{!script && value.script ? '自定义脚本' : '恢复手写脚本'}</option>}
        </select>
        <textarea className={control} aria-label="拍摄脚本" rows={4} maxLength={2000}
          placeholder={'侧身走入画面\n停步回头\n视线落向镜头'} value={value.script}
          onChange={event => update({ ...value, script: event.target.value })} />
        <p className={hint}>每轮拍一个瞬间，跳过空行，拍完从头循环。轮数在计划中设置，不会自动增加任务。</p>
      </Section>
      <Section title="导演补充与变量" icon={Braces} info={value.notes.length + ' / 800'}>
        <textarea className={control} ref={notes} aria-label="导演补充" rows={3} maxLength={800}
          placeholder="例如：人物在{{场景}}中，{{表情}}，强调眼神。" value={value.notes}
          onChange={event => update({ ...value, notes: event.target.value })} />
        {full === value && <p role="alert" className="text-amber-700 dark:text-amber-400">插入后会超出 800 字，请先删减或选中要替换的文字。</p>}
        <div className="flex flex-wrap gap-1">
          {variables.map(name => <button key={name} type="button" className="rounded bg-muted px-2 py-1 hover:bg-accent"
            aria-label={'插入变量' + name} onClick={() => insert(name)}>{name}</button>)}
        </div>
        <p className={hint}>点选变量插入光标处，也可在工作台提示词中手写。按每轮实际选择替换，请先设置对应参数或参考图。</p>
      </Section>
    </div>
  </details>
}
