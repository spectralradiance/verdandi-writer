import { Menu } from 'lucide-react'
import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

import { TITLE_BAR_HEIGHT } from '../../shared/ipc'
import { PaneIcon } from './icons'
import { DropdownMenu, type MenuItem } from './menu'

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
  panes: { left: boolean; right: boolean; onLeft: () => void; onRight: (() => void) | null } | null
  /** The web build's menu, in place of the desktop's (which the system draws). */
  appMenu?: MenuItem[]
  /** Reading mode puts the bar away: an empty strip the color of the page, until Alt or Escape brings it back. */
  tucked?: boolean
}

const macOS = window.verdandi.window.platform === 'darwin'

/** A menu's name without its `&`, and the letter after it (Alt and that letter opens it). */
const menuLabel = (name: string) => name.replace(/&(.)/g, '$1')
const mnemonic = (name: string) => /&([^&])/.exec(name)?.[1]?.toLowerCase() ?? null

/**
 * The window's title bar, as in VS Code or Claude: the app menu's names (File, Edit,
 * View; in a narrow window, one menu button; macOS keeps its menu at the top of the
 * screen), the sidebar's toggle, the open document's folder in the middle, its
 * buttons, and the right panel's toggle. (The document's name is over its own
 * column.) The empty parts drag the window; the system draws its window buttons over
 * the right end, and the bar keeps clear of them.
 */
export function TitleBar({ folderSlot, actionsSlot, panes, appMenu, tucked = false }: TitleBarProps) {
  const bar = useRef<HTMLElement>(null)
  const [menus, setMenus] = useState<string[]>([])
  /** The menu open now: its index, `all` for the narrow window's whole menu. */
  const [openMenu, setOpenMenu] = useState<number | 'all' | null>(null)
  const menuButtons = useRef<(HTMLButtonElement | null)[]>([])

  useEffect(() => {
    if (macOS) return
    let live = true
    window.verdandi.window.menuNames().then((names) => live && setMenus(names)).catch(() => undefined)
    return () => {
      live = false
    }
  }, [])

  /** Opens a menu under the button for it, and marks the button until it closes. */
  const showMenu = (button: HTMLElement, index: number | 'all') => {
    const box = button.getBoundingClientRect()
    setOpenMenu(index)
    window.verdandi.window.showMenu(box.left, box.bottom + 2, index === 'all' ? undefined : index)
      .catch(() => undefined)
      .finally(() => setOpenMenu(null))
  }

  // Alt and a menu's letter opens it, as with the system's menu bar.
  useEffect(() => {
    if (macOS || menus.length === 0) return
    const letters = menus.map(mnemonic)
    const onKey = (event: KeyboardEvent) => {
      if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.repeat) return
      const index = letters.indexOf(event.key.toLowerCase())
      const button = menuButtons.current[index]
      if (index < 0 || !button) return
      event.preventDefault()
      // In a narrow window the names are put away: the menu opens under the menu button.
      const shown = button.offsetParent !== null
      showMenu(shown ? button : bar.current?.querySelector<HTMLElement>('.titlebar-hamburger') ?? button, index)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [menus])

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
  }, [tucked])

  return (
    <header ref={bar} className={`titlebar${macOS ? ' titlebar-mac' : ''}${tucked ? ' titlebar-tucked' : ''}`} style={{ height: TITLE_BAR_HEIGHT }}>
      {appMenu && (
        <DropdownMenu items={appMenu} trigger={(
          <button type="button" className="titlebar-button titlebar-hamburger" aria-label="Menu" title="Menu">
            <Menu size={16} strokeWidth={1.8} aria-hidden="true" />
          </button>
        )} />
      )}
      {!macOS && !appMenu && (
        <button type="button" className="titlebar-button titlebar-hamburger" aria-label="Menu" title={`Menu: ${menus.map(menuLabel).join(', ')}`}
          aria-haspopup="menu" aria-expanded={openMenu === 'all'}
          onClick={(event) => showMenu(event.currentTarget, 'all')}>
          <Menu size={16} strokeWidth={1.8} aria-hidden="true" />
        </button>
      )}
      {menus.length > 0 && (
        <nav className="titlebar-menus" aria-label="Menu">
          {menus.map((name, index) => (
            <button key={name} type="button" className="titlebar-menu" aria-haspopup="menu" aria-expanded={openMenu === index}
              ref={(element) => {
                menuButtons.current[index] = element
              }}
              onClick={(event) => showMenu(event.currentTarget, index)}>
              {menuLabel(name)}
            </button>
          ))}
        </nav>
      )}
      {panes && (
        <button type="button" className="titlebar-button" onClick={panes.onLeft} aria-pressed={panes.left}
          title={`${panes.left ? 'Hide' : 'Show'} sidebar (Ctrl+\\)`} aria-label="Sidebar">
          <PaneIcon side="left" open={panes.left} />
        </button>
      )}
      <div className="titlebar-folder" ref={folderSlot} />
      <div className="titlebar-actions" ref={actionsSlot} />
      {panes?.onRight && (
        <button type="button" className="titlebar-button" onClick={panes.onRight} aria-pressed={panes.right}
          title={`${panes.right ? 'Hide' : 'Show'} Words and AI panel`} aria-label="Side panel">
          <PaneIcon side="right" open={panes.right} />
        </button>
      )}
    </header>
  )
}
