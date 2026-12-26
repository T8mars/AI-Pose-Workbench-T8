import { useState } from 'react'
import { ChevronDownIcon, ExternalLinkIcon, GiftIcon, NotebookTextIcon, SearchIcon } from 'lucide-react'
import { version } from '../../../package.json'
import { t } from '@/i18n'
import { T8_PROJECT_URL } from '@/lib/projectLinks'
import { matchesLog, supporterPacks, versionNotes, type VersionNote } from '@/lib/versionNotes'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { SidebarMenuButton } from '@/components/ui/sidebar'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'

function Notes({ entry }: { entry: VersionNote }) {
  return (
    <article className="space-y-2" data-log-version={entry.version}>
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={entry.version === version ? 'default' : 'secondary'}>v{entry.version}</Badge>
        {entry.date && <time className="text-xs text-muted-foreground tabular-nums" dateTime={entry.date}>{entry.date}</time>}
        {entry.date && <a className="ml-auto inline-flex items-center gap-1 text-xs text-muted-foreground hover:underline"
          target="_blank" rel="noopener noreferrer" href={T8_PROJECT_URL + '/releases/tag/v' + entry.version}>
          {t('完整发布说明')}<ExternalLinkIcon className="size-3" aria-hidden />
        </a>}
      </div>
      <h3 className="font-semibold">{t(entry.title)}</h3>
      <ul className="list-disc space-y-1 pl-4 leading-relaxed text-muted-foreground marker:text-foreground/50">
        {entry.changes.map(line => <li key={line}>{t(line)}</li>)}
      </ul>
    </article>
  )
}

// Only the public notice belongs in the app. A raw PNG collection is not an
// importable T8 manifest, even when both downloads have the .zip extension.
const formats = [
  { kind: 't8', label: 'T8 套装包', usage: '领取后无需解压：服装穿搭库 → 导入套装 ZIP → T8粉丝套装。' },
  { kind: 'notice', label: '按充电动态领取', usage: '请按对应的 B站充电动态说明领取和使用。' },
  { kind: 'png', label: 'PNG 原图包', usage: '先解压，再到「服装穿搭库 → 上传服装」选择 PNG 图片。' },
] as const

function packMatches(query: string) {
  return formats.map(format => ({
    ...format,
    items: supporterPacks.filter(pack => pack.kind === format.kind && matchesLog(query,
      'B站充电专属 充电套装 充电服装 充电专享 T8star-Aix T8粉丝套装 Bilibili', t('B站充电专属'), format.kind === 'notice' ? '' : 'ZIP',
      format.label, t(format.label), pack.title, t(pack.title), String(pack.count))).reverse(),
  })).filter(group => group.items.length)
}

function SupporterNotice({ groups, searching }: { groups: ReturnType<typeof packMatches>; searching: boolean }) {
  const hits = groups.flatMap(group => group.items)
  const recent = supporterPacks.slice(-3).reverse().map(pack => t(pack.title))
  return (
    <section data-support-packs="" className="space-y-2 rounded-xl border border-pink-600/20 bg-pink-500/5 p-3.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 className="flex items-center gap-1.5 font-semibold">
          <GiftIcon className="size-4" aria-hidden />{t('B站充电专属')}
        </h3>
        <span className="text-xs font-medium tabular-nums text-pink-800 dark:text-pink-200">
          {t('{groups} 组 · {total} 套', { groups: hits.length, total: hits.reduce((n, item) => n + item.count, 0) })}
        </span>
      </div>
      {!searching && recent.length === 3 && <p className="text-sm text-pretty">
        {t('近期：{names}', { names: t('{first}、{second}、{third}', { first: recent[0], second: recent[1], third: recent[2] }) })}
      </p>}
      <div className="space-y-1">
        <p className="text-sm text-pretty">{t('仅限 B站充电粉丝领取，不随软件更新安装。')}</p>
        <a className="inline-flex items-center gap-1 text-sm font-medium underline underline-offset-4" href="https://space.bilibili.com/385085361/dynamic"
          target="_blank" rel="noopener noreferrer">{t('T8star-Aix 的充电动态')}<ExternalLinkIcon className="size-3" aria-hidden /></a>
      </div>
      <details className="group/packs border-t border-pink-600/15 pt-2" open={searching}>
        <summary className="flex min-h-7 cursor-pointer list-none items-center justify-between gap-2 rounded text-sm font-medium">
          {t('套装清单与用法')}
          <ChevronDownIcon className="size-4 shrink-0 group-open/packs:rotate-180" aria-hidden />
        </summary>
        {groups.map(({ kind, label, usage, items }) => <div key={kind} data-pack-kind={kind} className="mt-3 space-y-1.5">
          <h4 className="text-xs font-semibold">{t(label)}</h4>
          <p className="text-xs leading-relaxed text-muted-foreground">{t(usage)}</p>
          <div className="flex flex-wrap gap-1.5">{items.map(pack => (
            <Badge data-pack-title={pack.title} key={pack.title} variant="outline" className="max-w-full bg-background whitespace-normal">
              {t('{name} · {count} 套', { name: t(pack.title), count: pack.count })}
            </Badge>
          ))}</div>
        </div>)}
        <p className="pt-3 text-xs leading-relaxed text-muted-foreground">{t('领取时间和文件格式以 B站充电动态为准。')}</p>
      </details>
    </section>
  )
}

function History() {
  const [query, setQuery] = useState('')
  const entries = versionNotes.filter(entry => {
    const labels = [entry.title, ...entry.changes]
    return matchesLog(query, 'v' + entry.version, entry.date ?? '', ...labels, ...labels.map(label => t(label)))
  })
  const current = entries.find(note => note.version === version)
  const older = entries.filter(note => note.version !== version && note.date !== null)
  const groups = packMatches(query)
  return (
    <>
      <DialogHeader className="space-y-1 border-b px-5 pt-5 pb-3 text-left">
        <DialogTitle className="pr-8 text-lg font-semibold">{t('更新日志')}</DialogTitle>
        <DialogDescription>{t('本机版本')} · v{version}</DialogDescription>
        <div className="relative flex items-center">
          <SearchIcon aria-hidden className="pointer-events-none absolute left-3 size-4 text-muted-foreground" />
          <Input className="pl-9 pr-10" aria-label={t('搜索版本号或功能')} placeholder={t('搜索版本号或功能')}
            value={query} onChange={event => setQuery(event.target.value)} />
          {query && <Button type="button" variant="ghost" size="icon-sm" className="absolute right-1"
            aria-label={t('清空搜索')} onClick={() => setQuery('')}>×</Button>}
        </div>
      </DialogHeader>
      <div key={query} tabIndex={0} className="min-h-0 space-y-5 overflow-y-auto overscroll-contain px-5 py-4" data-log-list="">
        {current && <Notes entry={current} />}
        {groups.length > 0 && <SupporterNotice groups={groups} searching={Boolean(query.trim())} />}
        {older.length > 0 && <section>
          <h2 className="text-xs font-medium text-muted-foreground">{t('过往版本')}</h2>
          <div className="divide-y">{older.map(entry => <div key={entry.version} className="py-4"><Notes entry={entry} /></div>)}</div>
        </section>}
        {!current && !groups.length && !older.length && <p role="status" className="p-8 text-center text-muted-foreground">{t('没有符合条件的更新记录')}</p>}
      </div>
    </>
  )
}

// A dialog, not a route: browsing a previous version never unmounts a live shoot.
export function VersionLog({ sidebar = false }: { sidebar?: boolean }) {
  const label = t('更新日志') + ' · v' + version
  return (
    <Dialog>
      <DialogTrigger asChild>
        {sidebar ? (
          <SidebarMenuButton size="sm" title={label} aria-label={label} className="font-medium">
            <NotebookTextIcon className="size-3.5" aria-hidden />
            <span>{t('更新日志')}</span>
            <span className="ml-auto text-xs text-muted-foreground tabular-nums">v{version}</span>
          </SidebarMenuButton>
        ) : <Button size="sm" variant="outline"><NotebookTextIcon aria-hidden />{t('更新日志')}</Button>}
      </DialogTrigger>
      <DialogContent onOpenAutoFocus={event => {
        if (window.matchMedia('(pointer: coarse)').matches) {
          event.preventDefault()
          document.querySelector<HTMLElement>('[data-log-list]')?.focus()
        }
      }} className="flex max-h-[min(85dvh,48rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl">
        <History />
      </DialogContent>
    </Dialog>
  )
}
