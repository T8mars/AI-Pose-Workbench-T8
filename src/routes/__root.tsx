import { useState } from 'react'
import { StudioActionMount } from '@/lib/studioActionMount'
import { ResourceNotice } from '@/components/layout/ResourceNotice'
import { StarterGalleryBanner } from '@/components/layout/StarterGalleryBanner'
import type { QueryClient } from '@tanstack/react-query'
import { createRootRouteWithContext, Outlet, useRouterState } from '@tanstack/react-router'
import { AppHeader } from '@/components/layout/AppHeader'
import { AppSidebar } from '@/components/layout/AppSidebar'
import { RecipeDock } from '@/components/layout/RecipeDock'
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar'
import { Toaster } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useLang } from '@/i18n'

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  component: RootLayout,
})

function RootLayout() {
  // 切换语言时以语言为 key 重新渲染界面
  const lang = useLang()
  const [actions,setActions]=useState<HTMLDivElement|null>(null)
  const studio=useRouterState({select:s=>s.location.pathname.replace(/\/$/,'')==='/studio'})
  return (
    <TooltipProvider key={lang}>
      <SidebarProvider>
        <AppSidebar />
        <SidebarInset>
          <div className={studio?'flex h-dvh min-w-0 flex-col':'contents'}>
          <div data-work-scroll={studio?'studio':undefined} className={studio?'min-h-0 flex-1 overflow-y-auto scroll-py-3':'contents'}>
          <AppHeader />
          <StarterGalleryBanner />
          <ResourceNotice />
          <main className="@container/main flex min-w-0 flex-1 flex-col px-4 pt-4 pb-10 sm:px-6 md:px-8">
            <div className="mx-auto flex min-w-0 w-full max-w-7xl flex-1 flex-col gap-4 md:gap-6">
              <StudioActionMount value={actions}><Outlet /></StudioActionMount>
            </div>
            <RecipeDock />
          </main>
          </div>
          <div ref={setActions} id="studio-action-slot" className="min-w-0 shrink-0" />
          </div>
        </SidebarInset>
      </SidebarProvider>
      <Toaster />
    </TooltipProvider>
  )
}
