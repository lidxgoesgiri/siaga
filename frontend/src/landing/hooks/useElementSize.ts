import { useLayoutEffect, useRef, useState } from 'react'

/** Width and height of an element in CSS pixels, kept up to date with a ResizeObserver. */
export function useElementSize<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  useLayoutEffect(() => {
    const node = ref.current
    if (!node || typeof ResizeObserver === 'undefined') return
    const update = (width: number, height: number) =>
      setSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }))
    // The observer reports a frame later, and a chart that waits for its width moves all below it.
    update(node.offsetWidth, node.offsetHeight)
    const observer = new ResizeObserver(([entry]) => update(entry.contentRect.width, entry.contentRect.height))
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  return [ref, size] as const
}
