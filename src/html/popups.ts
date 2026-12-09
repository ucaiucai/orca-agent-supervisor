// The card tooltip and the context menu: two fixed-position layers placed by ../view/extras.
import type { AgentView } from '../protocol'
import { menuItems, placeAtPoint, placeBesideRect, tooltipLines, type MenuItem } from '../view/extras'
import { html, useEffect, useLayoutEffect, useRef, useState, type Out } from './h'
import { t } from '../i18n'

export const TIP_ID = 'sup-tip'

/** Places a box with `place` once it is measured; hidden until then so it never flashes at the wrong spot. */
function usePlacement(place: (box: { w: number; h: number }, viewport: { w: number; h: number }) => { left: number; top: number }) {
  const ref = useRef<HTMLDivElement | null>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    setPos(place({ w: el.offsetWidth, h: el.offsetHeight }, { w: document.documentElement.clientWidth, h: window.innerHeight }))
  }, [])
  return { ref, style: pos ? `left:${pos.left}px;top:${pos.top}px` : 'left:0;top:0;visibility:hidden' }
}

export function Tooltip({ card, now, anchor }: { card: AgentView[]; now: number; anchor: { x: number; y: number; w: number; h: number } }): Out {
  const { ref, style } = usePlacement((box, vp) => placeBesideRect(anchor, box, vp))
  return html`<div id=${TIP_ID} class="tip" role="tooltip" ref=${ref} style=${style}>
    ${tooltipLines(card, now).map((line, i) => html`<div key=${i} class=${`tip-${line.kind}`}>${line.text}</div>`)}
  </div>`
}

export function ContextMenu(props: {
  card: AgentView[]
  elsewhere: number
  /** Items to leave out (the graph has no "Highlight related": hovering already lights the relations). */
  without?: MenuItem['id']
  at: { x: number; y: number }
  onPick(item: MenuItem): void
  /** `refocus`: put focus back on the card (Escape, Tab, a picked item); an outside click keeps focus where it went. */
  onClose(refocus: boolean): void
}): Out {
  const items = menuItems(props.card, props.elsewhere).filter((item) => item.id !== props.without)
  const { ref, style } = usePlacement((box, vp) => placeAtPoint(props.at, box, vp))
  const buttons = () => Array.from(ref.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])

  useEffect(() => {
    buttons()[0]?.focus()
    const outside = (event: Event) => {
      if (!ref.current?.contains(event.target as Node)) props.onClose(false)
    }
    const dismiss = () => props.onClose(false)
    document.addEventListener('pointerdown', outside, true)
    window.addEventListener('scroll', dismiss, true)
    window.addEventListener('blur', dismiss)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      window.removeEventListener('scroll', dismiss, true)
      window.removeEventListener('blur', dismiss)
    }
  }, [])

  const onKeyDown = (event: KeyboardEvent) => {
    const list = buttons()
    const at = list.indexOf(document.activeElement as HTMLElement)
    const move = (to: number) => {
      event.preventDefault()
      list[(to + list.length) % list.length]?.focus()
    }
    if (event.key === 'ArrowDown') move(at + 1)
    else if (event.key === 'ArrowUp') move(at < 0 ? -1 : at - 1)
    else if (event.key === 'Home') move(0)
    else if (event.key === 'End') move(-1)
    else if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault()
      event.stopPropagation()
      props.onClose(true)
    }
  }

  return html`<div class="menu" role="menu" aria-label=${t('Card actions')} ref=${ref} style=${style} onKeyDown=${onKeyDown}>
    ${items.map(
      (item) => html`<button
        key=${item.id}
        type="button"
        role="menuitem"
        tabindex="-1"
        class=${`menu-item${item.id === 'close' ? ' danger' : ''}`}
        onClick=${() => props.onPick(item)}
      >${item.label}</button>`
    )}
  </div>`
}

/** Copies text: the async clipboard first, a hidden textarea as the fallback. Returns whether it worked. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    // Fall through to the legacy path.
  }
  const area = document.createElement('textarea')
  area.value = text
  area.setAttribute('readonly', '')
  area.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0'
  document.body.append(area)
  const previous = document.activeElement as HTMLElement | null
  area.select()
  try {
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    area.remove()
    previous?.focus?.()
  }
}
