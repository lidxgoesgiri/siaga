import { useEffect, useEffectEvent, type RefObject } from 'react'

/**
 * Closes an open panel on Escape, on a press outside `root` and when the focus moves out of it.
 * `close` hears whether it was Escape: the focus may then be inside the panel that goes away.
 */
export function useDismiss(
  root: RefObject<HTMLElement | null>,
  open: boolean,
  close: (byEscape: boolean) => void,
): void {
  const dismiss = useEffectEvent(close)
  useEffect(() => {
    if (!open) return
    const outside = (target: EventTarget | null) => !root.current?.contains(target as Node)
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') dismiss(true)
    }
    const onPointerDown = (event: PointerEvent) => {
      if (outside(event.target)) dismiss(false)
    }
    const onFocusOut = (event: FocusEvent) => {
      // Safari reports no next element when a link is pressed; closing then would swallow the press.
      if (event.relatedTarget && outside(event.relatedTarget)) dismiss(false)
    }
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('focusout', onFocusOut)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('focusout', onFocusOut)
    }
  }, [open, root])
}
