import { useGSAP } from '@gsap/react'
import { gsap } from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import { SplitText } from 'gsap/SplitText'
import { useEffect } from 'react'

// GSAP lives only in the lazy sections chunk. GSAP Standard License, see CREDITS.md.
gsap.registerPlugin(useGSAP, ScrollTrigger, SplitText)

/**
 * Recomputes every ScrollTrigger's start and end when the page changes height. Sections fill in
 * as their result files load, which moves everything below them; ScrollTrigger only measures on
 * load and window resize by itself.
 */
export function useRefreshOnGrowth(): void {
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return
    let timer = 0
    let lastHeight = document.body.scrollHeight
    const observer = new ResizeObserver(() => {
      const height = document.body.scrollHeight
      if (height === lastHeight) return
      lastHeight = height
      window.clearTimeout(timer)
      timer = window.setTimeout(() => ScrollTrigger.refresh(), 150)
    })
    observer.observe(document.body)
    return () => {
      observer.disconnect()
      window.clearTimeout(timer)
    }
  }, [])
}

export { gsap, ScrollTrigger, SplitText }
