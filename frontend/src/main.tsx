import './app/styles/fonts.css'
import '@fontsource-variable/jetbrains-mono'
import './app/styles/index.css'

import { startTransition, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { RouterProvider } from 'react-router/dom'
import { router } from '@/app/router'
import { MotionPreferenceProvider } from '@/shared/motion/motion-preference'
import { ThemeProvider } from '@/shared/theme/theme'

const rootElement = document.getElementById('root')
if (rootElement === null) throw new Error('index.html has no #root element.')

// A transition, so React draws the first page in slices and a slow phone can answer in between.
startTransition(() =>
  createRoot(rootElement).render(
    <StrictMode>
      <ThemeProvider>
        <MotionPreferenceProvider>
          <RouterProvider router={router} />
        </MotionPreferenceProvider>
      </ThemeProvider>
    </StrictMode>,
  ),
)
