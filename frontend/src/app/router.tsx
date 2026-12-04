import { createBrowserRouter, type RouteObject } from 'react-router'
import { loadConsolePage } from '@/console'
import { LandingPage } from '@/landing'
import { AppLayout } from './AppLayout'
import { NotFound } from './NotFound'
import { RouteError } from './RouteError'
import { RouteLoading } from './RouteLoading'

export const routes: RouteObject[] = [
  {
    Component: AppLayout,
    ErrorBoundary: RouteError,
    HydrateFallback: RouteLoading,
    children: [
      // The landing page is part of the main chunk.
      { index: true, Component: LandingPage },
      // The console is a separate chunk, loaded when /console is first visited.
      {
        path: 'console',
        lazy: async () => ({ Component: (await loadConsolePage()).default }),
      },
      { path: '*', Component: NotFound },
    ],
  },
]

export const router = createBrowserRouter(routes)
