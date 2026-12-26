import { Check, Paperclip } from 'lucide-react'
import { type KeyboardEvent, useEffect, useRef, useState } from 'react'

import { type AttachScope, scopeIn, scopeLabel, scopesFor } from './chatAttachment'
import type { WorkingPlace } from './editor/MarkdownEditor'

/** The chat's paperclip: lit while something is attached, and a click opens the choice of what. */
export function AttachMenu({ scope, place, onChoose }: {
  /** What goes with each message when nothing is selected; null attaches nothing. */
  scope: AttachScope | null
  place: WorkingPlace | null
  onChoose: (scope: AttachScope | null) => void
}) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLSpanElement>(null)
  const button = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    root.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus()
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    window.addEventListener('pointerdown', outside, true)
    return () => window.removeEventListener('pointerdown', outside, true)
  }, [open])

  const close = () => {
    setOpen(false)
    button.current?.focus()
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (!open) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      close()
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const items = [...root.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? []]
      const at = items.indexOf(document.activeElement as HTMLElement)
      items.at((at + (event.key === 'ArrowDown' ? 1 : -1)) % items.length)?.focus()
    } else if (event.key === 'Tab') {
      setOpen(false)
    }
  }

  return (
    <span className="attach-menu-root" ref={root} onKeyDown={onKeyDown}>
      <button type="button" ref={button} className={`icon-button ai-chat-option${scope ? ' ai-chat-option-on' : ''}`} aria-haspopup="menu" aria-expanded={open}
        aria-label="Attach" title={scope ? 'Attach: choose what goes with each message' : 'Attach: nothing goes with your messages'}
        onClick={() => setOpen((shown) => !shown)}>
        <Paperclip size={16} aria-hidden="true" />
      </button>
      {open && (
        <div className="attach-menu" role="menu" aria-label="What to attach">
          <p>Send with each message, unless text is selected:</p>
          {[...scopesFor(place), null].map((item) => (
            <button type="button" key={item ?? 'none'} role="menuitemradio" aria-checked={item === (scope && scopeIn(scope, place))} onClick={() => { onChoose(item); close() }}>
              <Check size={14} aria-hidden="true" />
              {item ? `${scopeLabel(item, place).charAt(0).toUpperCase()}${scopeLabel(item, place).slice(1)}` : 'Nothing, not even a selection'}
            </button>
          ))}
        </div>
      )}
    </span>
  )
}
