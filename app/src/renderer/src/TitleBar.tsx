import { Menu } from 'lucide-react'
import { createContext, type ReactNode, useContext, useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'

import { TITLE_BAR_HEIGHT } from '../../shared/ipc'
import { PaneIcon } from './icons'

/**
 * Where an open document puts things in the window's chrome: its folder in the
 * middle of the title bar, its buttons at the bar's right, its save state at the
 * status bar's right end.
 */
export interface ChromeSlots {
  folder: HTMLElement | null
  actions: HTMLElement | null
  status: HTMLElement | null
}

export const NO_SLOTS: ChromeSlots = { folder: null, actions: null, status: null }

const SlotsContext = createContext<ChromeSlots>(NO_SLOTS)
export const ChromeSlotsProvider = SlotsContext.Provider

/** Renders `children` into a slot of the window's chrome (nothing until it is there). */
export function InChrome({ slot, children }: { slot: keyof ChromeSlots; children: ReactNode }) {
  const target = useContext(SlotsContext)[slot]
  return target ? createPortal(children, target) : null
}

interface TitleBarProps {
  /** Callback refs for the document's folder and buttons. */
  folderSlot: (element: HTMLElement | null) => void
  actionsSlot: (element: HTMLElement | null) => void
  /** The sidebar and the right panel; left out in focus mode. */
  panes: { left: boolean; right: boolean; onLeft: () => void; onRight: () => void } | null
}

const macOS = window.verdandi.window.platform === 'darwin'

/**
 * The window's title bar, as in VS Code or Claude: the app menu behind one button
 * (macOS keeps its menu at the top of the screen), the sidebar's toggle, the open
 * document's folder in the middle, its buttons, and the right panel's toggle. (The
 * document's name is over its own column.) The empty parts drag the window; the system draws its window buttons over
 * the right end, and the bar keeps clear of them.
 */
export function TitleBar({ folderSlot, actionsSlot, panes }: TitleBarProps) {
  const bar = useRef<HTMLElement>(null)

  // The system's window buttons take the bar's colors, following the theme and palette.
  useEffect(() => {
    const element = bar.current
    if (!element || macOS) return
    let sent = ''
    const send = () => {
      const style = getComputedStyle(element)
      const colors = { color: style.backgroundColor, symbolColor: style.color }
      const key = `${colors.color} ${colors.symbolColor}`
      if (key === sent) return
      sent = key
      window.verdandi.window.setTitleBarColors(colors)
    }
    send()
    // A palette is an attribute on the root; light and dark come from the system (or Settings).
    const observer = new MutationObserver(send)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-palette', 'style', 'class'] })
    const scheme = matchMedia('(prefers-color-scheme: dark)')
    scheme.addEventListener('change', send)
    return () => {
      observer.disconnect()
      scheme.removeEventListener('change', send)
    }
  }, [])

  return (
    <header ref={bar} className={`titlebar${macOS ? ' titlebar-mac' : ''}`} style={{ height: TITLE_BAR_HEIGHT }}>
      {!macOS && (
        <button type="button" className="titlebar-button" aria-label="Menu" title="Menu: File, Edit, View"
          onClick={(event) => {
            const box = event.currentTarget.getBoundingClientRect()
            window.verdandi.window.showMenu(box.left, box.bottom + 2)
          }}>
          <Menu size={16} strokeWidth={1.8} aria-hidden="true" />
        </button>
      )}
      {panes && (
        <button type="button" className="titlebar-button" onClick={panes.onLeft} aria-pressed={panes.left}
          title={`${panes.left ? 'Hide' : 'Show'} sidebar (Ctrl+\\)`} aria-label="Sidebar">
          <PaneIcon side="left" open={panes.left} />
        </button>
      )}
      <div className="titlebar-folder" ref={folderSlot} />
      <div className="titlebar-actions" ref={actionsSlot} />
      {panes && (
        <button type="button" className="titlebar-button" onClick={panes.onRight} aria-pressed={panes.right}
          title={`${panes.right ? 'Hide' : 'Show'} Words and AI panel`} aria-label="Side panel">
          <PaneIcon side="right" open={panes.right} />
        </button>
      )}
    </header>
  )
}
