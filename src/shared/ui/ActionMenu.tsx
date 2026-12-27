import { IconButton } from './Button'
import { useId, useLayoutEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { MoreHorizontal } from 'lucide-react'
import './action-menu.css'

export type ActionMenuItem = { label: string; icon?: ReactNode; onSelect: () => void; disabled?: boolean; danger?: boolean }

export default function ActionMenu({ title, open, onToggle, onClose, actions, triggerIcon, disabled, menuClassName, externalTrigger }: {
  /** An existing trigger owned by an editor widget. */
  externalTrigger?: HTMLButtonElement
  title: string; triggerIcon?: ReactNode; menuClassName?: string; disabled?: boolean; open: boolean; onToggle: () => void; onClose: () => void; actions: ActionMenuItem[]
}) {
  const id = useId(), trigger = useRef<HTMLButtonElement>(null), menu = useRef<HTMLDivElement>(null)
  const closeAndFocus = () => { (externalTrigger ?? trigger.current)?.focus({ preventScroll: true }); onClose() }
  useLayoutEffect(() => {
    const anchor = externalTrigger ?? trigger.current
    if (!open || !menu.current || !anchor) return
    const panel = menu.current
    externalTrigger?.setAttribute('aria-expanded', 'true')
    externalTrigger?.setAttribute('aria-controls', id)
    const position = () => {
      const viewport = window.visualViewport
      const viewportLeft = viewport?.offsetLeft ?? 0, viewportTop = viewport?.offsetTop ?? 0
      const viewportWidth = viewport?.width ?? window.innerWidth, viewportHeight = viewport?.height ?? window.innerHeight
      const rect = anchor.getBoundingClientRect(), margin = 8, gap = 4
      const width = Math.min(224, viewportWidth - margin * 2)
      panel.style.width = `${width}px`
      const below = viewportTop + viewportHeight - rect.bottom - margin - gap
      const above = rect.top - viewportTop - margin - gap
      const height = panel.scrollHeight + 2
      const placeBelow = below >= height || below >= above
      const maxHeight = Math.max(0, Math.min(viewportHeight - margin * 2, placeBelow ? below : above))
      const left = Math.max(viewportLeft + margin, Math.min(rect.right - width, viewportLeft + viewportWidth - width - margin))
      const top = Math.max(viewportTop + margin, placeBelow ? rect.bottom + gap : rect.top - gap - Math.min(height, maxHeight))
      Object.assign(panel.style, { left: `${left}px`, top: `${top}px`, maxHeight: `${maxHeight}px` })
    }
    const outside = (event: Event) => {
      if (event.target instanceof Node && !panel.contains(event.target) && !anchor.contains(event.target)) onClose()
    }
    const scroll = (event: Event) => { if (!(event.target instanceof Node) || !panel.contains(event.target)) onClose() }
    position()
    ;(panel.querySelector<HTMLButtonElement>('button:not(:disabled)') ?? panel).focus({ preventScroll: true })
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside)
    document.addEventListener('scroll', scroll, true)
    window.addEventListener('resize', position)
    window.visualViewport?.addEventListener('resize', position)
    window.visualViewport?.addEventListener('scroll', onClose)
    return () => {
      externalTrigger?.setAttribute('aria-expanded', 'false')
      externalTrigger?.removeAttribute('aria-controls')
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside)
      document.removeEventListener('scroll', scroll, true)
      window.removeEventListener('resize', position)
      window.visualViewport?.removeEventListener('resize', position)
      window.visualViewport?.removeEventListener('scroll', onClose)
    }
  }, [open, onClose, externalTrigger, id])
  return <>
    {!externalTrigger && <IconButton disabled={disabled} ref={trigger} className="arc-action-menu__trigger" type="button" aria-label={`Actions for ${title}`} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined} onClick={onToggle} onKeyDown={event => {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); if (!open) onToggle() }
    }}>{triggerIcon ?? <MoreHorizontal aria-hidden="true" />}</IconButton>}
    {open && createPortal(<div ref={menu} id={id} className={`arc-action-menu__popover ${menuClassName ?? ''}`.trim()} role="menu" tabIndex={-1} aria-label={`Actions for ${title}`} onKeyDown={event => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeAndFocus(); return }
      if (event.key === 'Tab') { closeAndFocus(); return }
      const items = Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])
      const index = items.indexOf(document.activeElement as HTMLButtonElement)
      const next = event.key === 'ArrowDown' ? (index + 1) % items.length : event.key === 'ArrowUp' ? (index - 1 + items.length) % items.length : event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : -1
      if (next >= 0) { event.preventDefault(); items[next]?.focus() }
    }}>
      {actions.map(action => <button key={action.label} className={action.danger ? 'danger' : undefined} type="button" role="menuitem" tabIndex={-1} disabled={action.disabled} onClick={() => { closeAndFocus(); action.onSelect() }}>{action.icon && <span className="arc-action-menu__item-icon" aria-hidden="true">{action.icon}</span>}<span>{action.label}</span></button>)}
    </div>, document.body)}
  </>
}
