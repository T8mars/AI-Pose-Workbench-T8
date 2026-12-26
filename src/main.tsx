import { activePoseCatalog, posesQuery } from '@/api/gallery'
import { watchPoseSkips } from '@/lib/poseSkips'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRouter, RouterProvider } from '@tanstack/react-router'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { RecoveryScreen, WorkbenchBoundary } from '@/components/layout/RecoveryScreen'
import { ThemeProvider } from '@/components/theme/ThemeProvider'
import { initI18n } from '@/i18n'
import { GalleryPublishingProvider } from '@/store/galleryPublishing'
import { StudioProvider } from '@/store/studioStore'
import { routeTree } from './routeTree.gen'
import './index.css'
import './notifications.css'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: Infinity,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
})

const stopWatchingSkips = watchPoseSkips(() => {
  queryClient.setQueryData(posesQuery.queryKey, current => current && activePoseCatalog(current.allItems))
})
if (import.meta.hot) import.meta.hot.dispose(stopWatchingSkips)

const router = createRouter({
  routeTree,
  context: { queryClient },
  defaultErrorComponent: RecoveryScreen,
  defaultPreload: 'intent',
  defaultPreloadStaleTime: 0,
  scrollRestoration: true,
})

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
  interface StaticDataRouteOption {
    title?: string
  }
}

// 默认中文无需等待；选择了英文 / 泰文时先加载对应文案再渲染
void initI18n().finally(() => createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <WorkbenchBoundary>
      <ThemeProvider>
        <QueryClientProvider client={queryClient}>
          <StudioProvider>
            <GalleryPublishingProvider>
              <RouterProvider router={router} />
            </GalleryPublishingProvider>
          </StudioProvider>
        </QueryClientProvider>
      </ThemeProvider>
    </WorkbenchBoundary>
  </StrictMode>
))
