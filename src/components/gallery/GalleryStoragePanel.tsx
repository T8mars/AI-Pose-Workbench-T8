import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Section } from '@/components/common/FormSection'
import { Button } from '@/components/ui/button'
import { t } from '@/i18n'

interface StorageStatus {
  path: string | null
  mode: 'full' | 'starter' | 'setup'
  bundled: boolean
  canCleanSource: boolean
}

interface StorageResult {
  path?: string | null
  oldPath?: string | null
  oldRemoved?: boolean
  oldRetained?: boolean
  count?: number
  error?: string
}

type Action = 'move' | 'exportBackup' | 'importBackup'
declare global {
  interface Window {
    desktopGalleryStorage?: {
      status: () => Promise<StorageStatus>
      move: () => Promise<StorageResult | null>
      exportBackup: () => Promise<StorageResult | null>
      importBackup: () => Promise<StorageResult | null>
    }
  }
}

export function GalleryStoragePanel() {
  const storage = window.desktopGalleryStorage
  const client = useQueryClient()
  const [status, setStatus] = useState<StorageStatus>()
  const [busy, setBusy] = useState<Action | null>(null)
  const [message, setMessage] = useState('')
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let active = true
    void storage?.status().then(value => { if (active) setStatus(value) }).catch(() => {
      if (active) {
        setFailed(true)
        setMessage(t('无法读取图库存储状态，请重新打开设置。'))
      }
    })
    return () => { active = false }
  }, [storage])

  async function run(action: Action) {
    if (!storage || busy) return
    setBusy(action)
    setFailed(false)
    setMessage('')
    try {
      const result = await storage[action]()
      if (!result) return
      if (result.error) throw new Error(result.error)
      if (action === 'exportBackup') {
        setMessage(t('已导出 {n} 个文件：{path}', { n: result.count || 0, path: result.path || '' }))
        return
      }
      setStatus(await storage.status())
      await client.invalidateQueries({ queryKey: ['gallery'] })
      const text = action === 'importBackup'
        ? t('已导入并启用新图库，原图库没有被删除。')
        : result.oldRemoved ? t('迁移完成，应用自管旧图库已移除。')
        : result.oldRetained ? t('迁移完成；旧目录未完全清理：{path}', { path: result.oldPath || '' })
        : t('新目录已启用；应用随包的只读原图仍保留。')
      setMessage(text)
    } catch (error) {
      setFailed(true)
      setMessage(t('图库操作未完成：{detail}', { detail: error instanceof Error ? error.message : t('未知错误') }))
    } finally { setBusy(null) }
  }

  return (
    <Section title={t('图库存储')} desc={t('管理动作、服装和人像的本地内置图库。')} className="@lg/section:grid-cols-1">
      {!storage ? (
        <p className="text-sm text-muted-foreground">{t('当前是网页模式。请在 Windows 桌面客户端打开此页，管理本地图库路径和备份。')}</p>
      ) : (
        <div className="space-y-3">
          <div className="text-sm">
            <p>{t('当前图库位置')}</p>
            <p className="mt-1 break-all text-muted-foreground" data-testid="gallery-storage-path">
              {!status ? (failed ? '—' : t('读取中…')) : status.path || t('应用随包图库（只读）')}
            </p>
            {status?.path && status.bundled && <p className="mt-1 text-xs text-muted-foreground">{t('T8 原创图片目前由应用随包提供。')}</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" disabled={!status || !!busy || status.mode === 'setup'} onClick={() => void run('move')}>{t('更改图库路径')}</Button>
            <Button variant="outline" disabled={!status || !!busy || status.mode === 'setup'} onClick={() => void run('exportBackup')}>{t('导出图库')}</Button>
            <Button variant="outline" disabled={!!busy} onClick={() => void run('importBackup')}>{t('导入图库')}</Button>
          </div>
          <p className="text-xs text-muted-foreground">{t('迁移先复制并校验，再清理应用自管旧文件；不包含自定义图库、生成历史或 API Key。备份请用内置目录版本一致的客户端恢复。')}</p>
          <p role={failed ? 'alert' : 'status'} className={failed ? 'break-all text-sm text-destructive' : 'break-all text-sm text-muted-foreground'}>
            {busy ? t('正在处理图库文件，请保持工作台运行…') : message}
          </p>
        </div>
      )}
    </Section>
  )
}
