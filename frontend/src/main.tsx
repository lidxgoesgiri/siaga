import '@fontsource/barlow-condensed/600.css'
import '@fontsource-variable/public-sans'
import '@fontsource-variable/jetbrains-mono'
import './app/styles/index.css'

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { RouterProvider } from 'react-router/dom'
import { router } from '@/app/router'
import { MotionPreferenceProvider } from '@/shared/motion/motion-preference'

const rootElement = document.getElementById('root')
if (rootElement === null) throw new Error('index.html has no #root element.')

createRoot(rootElement).render(
  <StrictMode>
    <MotionPreferenceProvider>
      <RouterProvider router={router} />
    </MotionPreferenceProvider>
  </StrictMode>,
)
