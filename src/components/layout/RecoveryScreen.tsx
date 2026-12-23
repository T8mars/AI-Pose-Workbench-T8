import { Component, type ReactNode } from 'react'
import { t } from '@/i18n'
import { configureRuntime } from '@/lib/runtimeHealth'

// A thrown React error is not necessarily a dead renderer. Keep this view
// independent of the store, router and query cache that may have failed.
export function RecoveryScreen() {
  function reopen(low: boolean) {
    if (low) configureRuntime({ low: true })
    window.location.replace('/studio')
  }
  return (
    <section role="alert" className="mx-auto my-20 max-w-lg space-y-4 rounded-2xl border bg-background p-6 text-foreground">
      <h1 className="text-xl font-semibold">{t('工作台界面遇到异常')}</h1>
      <p className="text-sm leading-relaxed">
        {t('请重新载入最近保存的草稿。未保存的更改可能丢失；已提交的任务不会自动重提。')}
      </p>
      <div className="flex flex-wrap gap-2 text-sm">
        <button type="button" className="rounded-lg bg-primary px-4 py-2 text-primary-foreground" onClick={() => reopen(false)}>
          {t('恢复工作台')}
        </button>
        <button type="button" className="rounded-lg border px-4 py-2" onClick={() => reopen(true)}>
          {t('开启低内存模式并恢复')}
        </button>
      </div>
    </section>
  )
}

export class WorkbenchBoundary extends Component<{ children: ReactNode }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() { return this.state.failed ? <RecoveryScreen /> : this.props.children }
}
