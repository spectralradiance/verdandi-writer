import { type CSSProperties, useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'

import { layerMaterial, type SectionSummary, splitSections } from '../../shared/document'
import { folderName } from '../../shared/format'
import type { MenuCommand, SidecarStatus, WorkspaceState } from '../../shared/ipc'
import { layerNamesOf } from '../../shared/layers'
import { outlineMarkdown } from '../../shared/outline'
import { dayOf, sameUnit, type UnitChange, unitFieldChange } from '../../shared/units'
import { DEFAULT_PREFERENCES, type Preferences } from '../../shared/preferences'
import { dirname, isWithin, movedPath, samePath } from '../../shared/paths'
import { DocumentPane, type DocumentInfo, type DocumentPaneHandle } from './DocumentPane'
import { ExportDialog } from './ExportDialog'
import { type AiWorkspace, AiPanel } from './AiPanel'
import { announceChange } from './changes'
import { chatStore } from './chatStore'
import { movePrefs } from './movedPrefs'
import type { WordInContext } from './editor/MarkdownEditor'
import { LexiconPanel, type LexiconRequest } from './LexiconPanel'
import { type Drawer, SIDE_TABS, SidePanel } from './SidePanel'
import { type LexicalQuery, LexicalPanel } from './LexicalPanel'
import { readPref, writePref } from './prefs'
import { StatsDialog } from './StatsDialog'
import { StatusBar } from './StatusBar'
import { type ChromeSlots, ChromeSlotsProvider, NO_SLOTS, TitleBar } from './TitleBar'
import { type ActivePane, errorMessage, type OpenTarget, parseTarget, sameTarget } from './target'
import { IconButton } from './Toolbar'
import { ReadAloud } from './ReadAloud'
import { type ReadingSource, selectionSource } from './readingSources'
import { NotesPanel } from './NotesPanel'
import { SearchPanel } from './SearchPanel'
import { ResizeHandle } from './ResizeHandle'
import { FullScreen } from './FullScreen'
import { SettingsDialog, type SettingsPage } from './SettingsDialog'
import { installTextMenu } from './textMenu'
import { JotDialog } from './JotDialog'
import { jotInto } from '../../shared/jot'
import { OutlinePanel } from './OutlinePanel'
import { useOutline } from './useOutline'
import { type SidebarTab, WorkspaceTree } from './WorkspaceTree'
import { isWeb, usePhoneLayout } from './phone'
import { ChartColumn, Glasses, PenLine, X } from 'lucide-react'

const LEFT_WIDTH = { initial: 260, min: 180, max: 560 }
const RIGHT_WIDTH = { initial: 340, min: 260, max: 720 }
const RAIL_WIDTH = 40

/** How the open editor reports back to the app; panes are identified by file path. */
interface PaneCallbacks {
  bindPane: (path: string, handle: DocumentPaneHandle | null) => void
  onInfo: (path: string, info: DocumentInfo | null) => void
  onSections: (path: string, sections: SectionSummary[]) => void
  onDirtyChange: (path: string, dirty: boolean) => void
  onSelectWord: (path: string, word: WordInContext) => void
}

const storedWidth = (key: string, bounds: { initial: number; min: number; max: number }) => {
  const value = Number(readPref(key))
  return Number.isFinite(value) && value >= bounds.min && value <= bounds.max ? value : bounds.initial
}

/** Puts the appearance preferences into the CSS variables the styles and editors read. */
function applyAppearance(preferences: Preferences) {
  const { appearance } = preferences
  const root = document.documentElement.style
  document.documentElement.dataset.palette = appearance.palette
  root.setProperty('--font-serif', appearance.textFont)
  root.setProperty('--font-source', appearance.sourceFont)
  root.setProperty('--text-size', `${appearance.textSize}px`)
  root.setProperty('--text-line-height', String(appearance.lineHeight))
  root.setProperty('--text-width', `${appearance.textWidth}px`)
}

export function App() {
  const [status, setStatus] = useState<SidecarStatus | null>(null)
  const [workspace, setWorkspace] = useState<WorkspaceState>({ roots: [] })
  /** Opens a document named at launch; the latest `open`, for the workspace subscriptions. */
  const openNamed = useRef<(path: string) => void>(() => {})
  /** How many workspace folders there are, to tell when the menu added one. */
  const rootCount = useRef(0)
  /** Shows the sidebar's Files tab, once a folder has been opened. */
  const showFiles = useRef<() => void>(() => {})
  /** Carries out a menu bar command; the latest handlers, for the subscription. */
  const menuCommand = useRef<(command: MenuCommand) => void>(() => {})
  const [target, setTarget] = useState<OpenTarget | null>(() => parseTarget(readPref('openTarget')))
  const [live, setLive] = useState(() => readPref('live') !== 'false')
  /** A writing session is at its Write step. */
  const [quiet, setQuiet] = useState(false)
  /** Whether the open document takes only the writer's own words; null when it can't say. */
  const [ownWords, setOwnWords] = useState<boolean | null>(null)
  /** The Jot dialog, with where it starts. */
  const [jotting, setJotting] = useState<{ path: string | null; unit: string | null } | null>(null)
  const [focusMode, setFocusMode] = useState(false)
  /** Reading mode: the document fully rendered and not editable, without the section controls. */
  const [readingMode, setReadingMode] = useState(() => readPref('readingMode') === 'true')
  const [active, setActive] = useState<ActivePane | null>(null)
  const [infos, setInfos] = useState<Record<string, DocumentInfo | null>>({})
  const [docSections, setDocSections] = useState<Record<string, SectionSummary[]>>({})
  const [reloadToken, setReloadToken] = useState(0)
  const [todayWords, setTodayWords] = useState<number | null>(null)
  const [drawer, setDrawer] = useState<Drawer | null>(() => {
    const stored = readPref('drawer')
    return SIDE_TABS.find((tab) => tab.id === stored)?.id ?? null
  })
  // The export dialog, with the layers of the document it exports (null for a one-file document).
  const [exporting, setExporting] = useState<{ layers: string[] | null } | null>(null)
  /** The Statistics dialog, while open: the document's text and layers when it was opened. */
  const [showStats, setShowStats] = useState<{ text: string; layerNames: string[] | null } | null>(null)
  /** The Settings dialog, open at a page. */
  const [settingsPage, setSettingsPage] = useState<SettingsPage | null>(null)
  const [preferences, setPreferences] = useState<Preferences>(DEFAULT_PREFERENCES)
  const savePreferencesTimer = useRef<number | undefined>(undefined)
  const [leftOpen, setLeftOpen] = useState(() => readPref('leftOpen') !== 'false')
  /** Phone-sized: the sidebar is a drawer over the document, open until a document is chosen. */
  const phone = usePhoneLayout()
  const web = isWeb()
  const [phoneFiles, setPhoneFiles] = useState(() => !parseTarget(readPref('openTarget')))
  const [leftWidth, setLeftWidth] = useState(() => storedWidth('leftWidth', LEFT_WIDTH))
  const [rightWidth, setRightWidth] = useState(() => storedWidth('rightWidth', RIGHT_WIDTH))
  const lastDrawer = useRef<Drawer>(drawer ?? 'words')
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('files')
  const [searchFocus, setSearchFocus] = useState(0)
  // A line to jump to once the pane for this file is ready (after opening a search result).
  const pendingReveal = useRef<{ path: string; line: number } | null>(null)
  /** The word the Lexicon tab was opened for, from the Words panel; null shows the whole list. */
  const [lexiconRequest, setLexiconRequest] = useState<LexiconRequest | null>(null)
  const [lexicalQuery, setLexicalQuery] = useState<LexicalQuery | null>(null)
  const drawerRef = useRef(drawer)
  const panes = useRef(new Map<string, DocumentPaneHandle>())
  /** Reading aloud: what is being read, and the document it is in (null for other text, such as the AI panel's). */
  const [reading, setReading] = useState<{ source: ReadingSource; path: string | null; started: number } | null>(null)
  const dirtyPanes = useRef(new Set<string>())
  const closing = useRef(false)

  useEffect(() => {
    let alive = true
    let pushed = false
    // Subscribe first so a status pushed while the initial fetch is in flight is not overwritten.
    const unsubscribe = window.verdandi.sidecar.onStatus((next) => {
      pushed = true
      setStatus(next)
    })
    void window.verdandi.sidecar.getStatus().then((initial) => {
      if (alive && !pushed) setStatus(initial)
    })
    void window.verdandi.preferences.get().then((stored) => {
      if (!alive) return
      applyAppearance(stored)
      setPreferences(stored)
    })
    void window.verdandi.workspace.get().then((initial) => {
      // A document named at launch opens even if this effect has been torn down meanwhile: it is handed out once.
      if (initial.open) openNamed.current(initial.open)
      if (alive) setWorkspace(initial)
    })
    const unsubscribeWorkspace = window.verdandi.workspace.onChanged((next) => {
      // A folder just opened shows in the sidebar.
      if (next.roots.length > rootCount.current) showFiles.current()
      setWorkspace(next)
      if (next.open) openNamed.current(next.open)
    })
    const unsubscribeMenu = window.verdandi.workspace.onMenuCommand((command) => menuCommand.current(command))
    const today = (days: { notes: number; output: number }[]) => {
      const last = days.at(-1)
      return last ? last.notes + last.output : 0
    }
    void window.verdandi.stats.daily(1).then((days) => {
      if (alive) setTodayWords(today(days))
    })
    const unsubscribeStats = window.verdandi.stats.onChanged((days) => setTodayWords(today(days)))
    return () => {
      alive = false
      unsubscribe()
      unsubscribeStats()
      unsubscribeWorkspace()
      unsubscribeMenu()
    }
  }, [])

  const flushAll = useCallback(async () => {
    const results = await Promise.all([...panes.current.values()].map((handle) => handle.flush()))
    return results.every(Boolean)
  }, [])

  const changeTarget = useCallback((next: OpenTarget | null) => {
    setTarget(next)
    writePref('openTarget', next ? JSON.stringify(next) : null)
    setActive(next ? { path: next.path } : null)
  }, [])

  // The AI panel's chats are the open document's, whether or not the panel is showing.
  const targetPath = target?.path ?? null
  useEffect(() => chatStore.setDocument(targetPath), [targetPath])

  const open = useCallback(async (next: OpenTarget) => {
    if (sameTarget(target, next)) return
    const saved = await flushAll()
    if (!saved && !window.confirm('Some changes could not be saved. Open the other file anyway and lose them?')) return
    changeTarget(next)
  }, [target, flushAll, changeTarget])

  useLayoutEffect(() => {
    openNamed.current = (path) => void open({ path })
  })

  const [undo, setUndo] = useState<{ undoId: string; title: string; path: string } | null>(null)
  /** What was just dragged to another folder, and the folder it was in. */
  const [movedItem, setMovedItem] = useState<{ path: string; from: string } | null>(null)
  /** A one-file document just made into a document folder, which can still be undone. */
  const [converted, setConverted] = useState<{ folder: string; original: string } | null>(null)
  /** One-file documents whose conversion was undone: they stay files for this session. */
  const [keptFiles, setKeptFiles] = useState<ReadonlySet<string>>(() => new Set())

  useEffect(() => {
    if (!undo) return
    const timer = window.setTimeout(() => setUndo(null), 10000)
    return () => window.clearTimeout(timer)
  }, [undo])

  useEffect(() => {
    if (!movedItem) return
    const timer = window.setTimeout(() => setMovedItem(null), 10000)
    return () => window.clearTimeout(timer)
  }, [movedItem])

  /** Moves a file to the Recycle Bin (closing it first if it is open) and offers Undo. */
  const deleteFile = useCallback(async (file: string) => {
    const isOpen = target !== null && samePath(target.path, file)
    if (isOpen && !(await flushAll())) {
      window.alert('The document has unsaved changes that could not be saved. Resolve that first.')
      return
    }
    try {
      const { undoId } = await window.verdandi.files.trash(file)
      if (isOpen) changeTarget(null)
      setMovedItem(null)
      setUndo({ undoId, title: folderName(file).replace(/\.md$/i, ''), path: file })
    } catch (error) {
      window.alert(errorMessage(error))
    }
  }, [target, flushAll, changeTarget])

  useEffect(() => {
    if (!converted) return
    const timer = window.setTimeout(() => setConverted(null), 20000)
    return () => window.clearTimeout(timer)
  }, [converted])

  const onConverted = useCallback((folder: string, original: string) => {
    chatStore.moved(original, folder)
    changeTarget({ path: folder })
    setConverted({ folder, original })
  }, [changeTarget])

  const undoConversion = useCallback(async () => {
    if (!converted) return
    setConverted(null)
    if (!(await flushAll()) && !window.confirm('Some changes could not be saved. Undo the conversion anyway and lose them?')) return
    try {
      const file = await window.verdandi.documents.undoConvert(converted.folder)
      setKeptFiles((current) => new Set([...current, file.toLowerCase()]))
      chatStore.moved(converted.folder, file)
      changeTarget({ path: file })
    } catch (error) {
      window.alert(errorMessage(error))
    }
  }, [converted, flushAll, changeTarget])

  const undoDelete = useCallback(() => {
    if (!undo) return
    setUndo(null)
    window.verdandi.files.restore(undo.undoId).then(
      () => changeTarget({ path: undo.path }),
      (error: unknown) => window.alert(errorMessage(error)),
    )
  }, [undo, changeTarget])

  const renameFolder = useCallback(async (folder: string, name: string) => {
    if (!(await flushAll())) {
      window.alert('Some changes could not be saved. Resolve that before renaming a folder.')
      return
    }
    try {
      const renamed = await window.verdandi.folders.rename(folder, name)
      // Open files inside the folder keep working at their new location.
      const remap = (path: string) => (isWithin(path, folder) ? renamed + path.slice(folder.replace(/[\\/]+$/, '').length) : path)
      chatStore.moved(folder, renamed)
      movePrefs(folder, renamed)
      if (target) changeTarget({ path: remap(target.path) })
      setWorkspace(await window.verdandi.workspace.get())
      setReloadToken((token) => token + 1)
    } catch (error) {
      window.alert(errorMessage(error))
    }
  }, [target, flushAll, changeTarget])

  const renameFile = useCallback(async (file: string, name: string) => {
    const isOpen = target !== null && samePath(target.path, file)
    if (isOpen && !(await flushAll())) {
      window.alert('The document has unsaved changes that could not be saved. Resolve that before renaming it.')
      return
    }
    try {
      const renamed = await window.verdandi.files.rename(file, name)
      chatStore.moved(file, renamed)
      movePrefs(file, renamed)
      if (isOpen) changeTarget({ path: renamed })
    } catch (error) {
      window.alert(errorMessage(error))
    }
  }, [target, flushAll, changeTarget])

  /** Moves a document or folder into another folder, keeping the open document open, and offers Undo. */
  const moveItem = useCallback(async (path: string, folder: string, undoing = false) => {
    if (samePath(dirname(path), folder)) return
    if (target && isWithin(target.path, path) && !(await flushAll())) {
      window.alert('The document has unsaved changes that could not be saved. Resolve that before moving it.')
      return
    }
    try {
      const moved = await window.verdandi.files.move(path, folder)
      chatStore.moved(path, moved)
      movePrefs(path, moved)
      if (target && isWithin(target.path, path)) changeTarget({ path: movedPath(target.path, path, moved) })
      announceChange([path, moved])
      setUndo(null)
      setMovedItem(undoing ? null : { path: moved, from: dirname(path) })
    } catch (error) {
      window.alert(errorMessage(error))
    }
  }, [target, flushAll, changeTarget])

  /** Moves a folder and its contents to the Recycle Bin after asking, closing the open document if it was inside. */
  const deleteFolder = useCallback(async (folder: string) => {
    if (!window.confirm(`Move the folder “${folderName(folder)}” and everything in it to the Recycle Bin?`)) return
    const holdsOpen = target !== null && isWithin(target.path, folder)
    if (holdsOpen && !(await flushAll())) {
      window.alert('The open document has unsaved changes that could not be saved. Resolve that first.')
      return
    }
    try {
      await window.verdandi.folders.trash(folder)
      if (holdsOpen) changeTarget(null)
    } catch (error) {
      window.alert(errorMessage(error))
    }
  }, [target, flushAll, changeTarget])

  const reveal = useCallback((path: string) => {
    window.verdandi.files.reveal(path).catch((error: unknown) => window.alert(errorMessage(error)))
  }, [])

  const toggleLive = useCallback(() => {
    setLive((value) => {
      writePref('live', String(!value))
      return !value
    })
  }, [])
  const toggleFocus = useCallback(() => setFocusMode((value) => !value), [])
  const toggleReading = useCallback(() => setReadingMode((value) => !value), [])
  useEffect(() => writePref('readingMode', String(readingMode)), [readingMode])
  /** In reading mode the title bar is put away; Alt or Escape brings it back until the next click elsewhere, and on the web and phones so does a tap. */
  const [barShown, setBarShown] = useState(false)
  const [barReading, setBarReading] = useState(readingMode)
  if (barReading !== readingMode) {
    setBarReading(readingMode)
    setBarShown(false)
  }
  const tucked = readingMode && !barShown
  useEffect(() => {
    if (!readingMode) return
    // Alt pressed and let go on its own, as Windows shows a hidden menu bar.
    let altAlone = false
    const onDown = (event: KeyboardEvent) => {
      altAlone = event.key === 'Alt' && !event.ctrlKey && !event.shiftKey && !event.metaKey
    }
    const onUp = (event: KeyboardEvent) => {
      if (event.key === 'Alt' && altAlone) setBarShown((shown) => !shown)
      altAlone = false
    }
    const onPointer = (event: PointerEvent) => {
      if (!isWeb() && !(event.target instanceof Element && event.target.closest('.titlebar'))) setBarShown(false)
    }
    // A tap on the text, and not one that scrolls, selects or presses something.
    const onTap = (event: MouseEvent) => {
      if (!isWeb() || !(event.target instanceof Element) || window.getSelection()?.toString()) return
      if (!event.target.closest('.titlebar, a, button, input, textarea, select, label, summary, [role="dialog"], [role="menu"]')) setBarShown((shown) => !shown)
    }
    window.addEventListener('keydown', onDown, true)
    window.addEventListener('keyup', onUp, true)
    window.addEventListener('pointerdown', onPointer, true)
    window.addEventListener('click', onTap, true)
    return () => {
      window.removeEventListener('keydown', onDown, true)
      window.removeEventListener('keyup', onUp, true)
      window.removeEventListener('pointerdown', onPointer, true)
      window.removeEventListener('click', onTap, true)
    }
  }, [readingMode])
  // Live preview, focus mode and reading mode are switches in the View menu: it shows them ticked.
  useEffect(
    () => window.verdandi.window.setMenuState({ toggleLive: live, focus: focusMode, reading: readingMode }),
    [live, focusMode, readingMode],
  )

  const changePreferences = useCallback((next: Preferences) => {
    applyAppearance(next)
    setPreferences(next)
    // Sliders change many times a second; write once they settle.
    window.clearTimeout(savePreferencesTimer.current)
    savePreferencesTimer.current = window.setTimeout(() => void window.verdandi.preferences.save(next), 300)
  }, [])

  const toggleLeft = useCallback(() => {
    setLeftOpen((open) => {
      writePref('leftOpen', String(!open))
      return !open
    })
  }, [])
  const resizeLeft = useCallback((width: number) => {
    setLeftWidth(width)
    writePref('leftWidth', String(width))
  }, [])
  const resizeRight = useCallback((width: number) => {
    setRightWidth(width)
    writePref('rightWidth', String(width))
  }, [])

  const showDrawer = useCallback((next: Drawer | null) => {
    if (next) lastDrawer.current = next
    setDrawer(next)
    drawerRef.current = next
    writePref('drawer', next)
  }, [])
  const selectDrawer = useCallback((kind: Drawer) => {
    if (drawerRef.current !== kind) setLexiconRequest(null)
    showDrawer(kind)
  }, [showDrawer])
  const toggleDrawer = useCallback((kind: Drawer) => (drawerRef.current === kind ? showDrawer(null) : selectDrawer(kind)), [showDrawer, selectDrawer])

  /** Ctrl+Shift+J: keeps one line in the notes of any section, in any document. */
  const jot = useCallback(() => setJotting({ path: target?.path ?? null, unit: target ? panes.current.get(target.path)?.workingUnit() ?? null : null }), [target])

  /** Ctrl+D: look up the word at the cursor (opening the panel), or toggle the panel when there is none. */
  const lookUpCurrentWord = useCallback(() => {
    const path = active?.path
    const found = path ? panes.current.get(path)?.currentWord() : null
    if (found) {
      setLexicalQuery({ ...found, source: path ?? null })
      showDrawer('words')
    } else {
      toggleDrawer('words')
    }
  }, [active, showDrawer, toggleDrawer])

  /** When the chat was last asked for (0 once it is open): brings up the AI panel's chat with the cursor in its message. */
  const [chatRequest, setChatRequest] = useState(0)

  // Right-click on text: spelling suggestions, Open in dictionary, Cut, Copy, Paste (textMenu.ts).
  const openInDictionary = useEffectEvent((word: string, inEditor: boolean) => {
    setLexicalQuery({ word, context: '', source: inEditor ? active?.path ?? null : null })
    showDrawer('words')
  })

  /** Reads aloud from the selection in rendered text (the AI panel), else in the open document; stops if already reading. */
  const readAloudHere = useCallback(() => {
    setReading((current) => {
      if (current) return null
      const selected = selectionSource()
      if (selected) return { source: selected, path: null, started: Date.now() }
      const pane = target ? panes.current.get(target.path) : undefined
      return pane && target ? { source: pane.speechSource(), path: target.path, started: Date.now() } : null
    })
  }, [target])

  // The text menu's Read aloud from here: in a document it (re)starts at the place right-clicked
  // (MarkdownEditor moves the cursor there); elsewhere, while reading, it offers to stop.
  const lastTextMenu = useRef<'start' | 'stop' | null>(null)
  const textMenuOffer = useEffectEvent((inDocument: boolean) => (inDocument && target ? 'start' : reading ? 'stop' : null))
  const textMenuRun = useEffectEvent(() => {
    const pane = target ? panes.current.get(target.path) : undefined
    if (lastTextMenu.current === 'start' && pane && target) setReading({ source: pane.speechSource(), path: target.path, started: Date.now() })
    else setReading(null)
  })
  useEffect(() => installTextMenu(openInDictionary, {
    offer: (inDocument) => (lastTextMenu.current = textMenuOffer(inDocument)),
    run: textMenuRun,
  }), [])

  // Reading a document stops when another one is opened in its place.
  const [readingTarget, setReadingTarget] = useState(target?.path)
  if (readingTarget !== target?.path) {
    setReadingTarget(target?.path)
    if (reading?.path && reading.path !== target?.path) setReading(null)
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key === '/') {
        event.preventDefault()
        event.stopPropagation()
        toggleLive()
      } else if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'd') {
        event.preventDefault()
        event.stopPropagation()
        toggleDrawer('lexicon')
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'd') {
        event.preventDefault()
        event.stopPropagation()
        lookUpCurrentWord()
      } else if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'f') {
        event.preventDefault()
        event.stopPropagation()
        setFocusMode(false)
        setReadingMode(false)
        setSidebarTab('search')
        setSearchFocus((count) => count + 1)
      } else if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'f') {
        // Find in the box that last had the focus (FindBox.tsx); outside a document, the browser's own find does nothing useful.
        // The document reopened at launch counts too, before it is clicked (as for the status bar).
        const path = active?.path ?? target?.path
        const pane = path ? panes.current.get(path) : undefined
        if (pane) {
          event.preventDefault()
          event.stopPropagation()
          pane.openFind()
        }
      } else if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'j') {
        event.preventDefault()
        event.stopPropagation()
        if (!document.querySelector('[role="dialog"]')) jot()
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'j') {
        event.preventDefault()
        event.stopPropagation()
        toggleDrawer('ai')
      } else if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'a') {
        event.preventDefault()
        event.stopPropagation()
        toggleDrawer('notes')
      } else if ((event.ctrlKey || event.metaKey) && event.key === ',') {
        event.preventDefault()
        event.stopPropagation()
        setSettingsPage('appearance')
      } else if ((event.ctrlKey || event.metaKey) && event.key === '\\') {
        event.preventDefault()
        event.stopPropagation()
        toggleLeft()
      } else if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'u') {
        // Ctrl+Shift+U, as in Edge: read aloud from the selection, wherever it is, or stop.
        event.preventDefault()
        event.stopPropagation()
        readAloudHere()
      } else if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'e') {
        event.preventDefault()
        event.stopPropagation()
        toggleReading()
      } else if (event.key === 'F8') {
        event.preventDefault()
        toggleFocus()
      } else if (event.key === 'Escape' && readingMode && !document.querySelector('[role="dialog"], [role="menu"]')
        && !(event.target instanceof Element && event.target.closest('input, textarea, .find-box'))) {
        // Escape in a box, a menu or a dialog closes that instead.
        setBarShown((shown) => !shown)
      } else if (event.key === 'Escape' && focusMode) {
        setFocusMode(false)
      }
    }
    // Capture phase so these win over CodeMirror's own bindings (Ctrl+/ toggles comments there).
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [toggleLive, toggleFocus, toggleReading, readingMode, focusMode, lookUpCurrentWord, toggleDrawer, toggleLeft, active, target, readAloudHere, jot])

  // The menu bar's commands do what their shortcuts do.
  useLayoutEffect(() => {
    rootCount.current = workspace.roots.length
    showFiles.current = () => {
      setFocusMode(false)
      setReadingMode(false)
      setSidebarTab('files')
      if (!leftOpen) toggleLeft()
    }
    menuCommand.current = (command) => {
      if (command === 'settings') setSettingsPage('appearance')
      else if (command === 'toggleSidebar') toggleLeft()
      else if (command === 'search') {
        setFocusMode(false)
        setReadingMode(false)
        if (!leftOpen) toggleLeft()
        setSidebarTab('search')
        setSearchFocus((count) => count + 1)
      } else if (command === 'words') lookUpCurrentWord()
      else if (command === 'lexicon') toggleDrawer('lexicon')
      else if (command === 'ai') toggleDrawer('ai')
      else if (command === 'notes') toggleDrawer('notes')
      else if (command === 'toggleLive') toggleLive()
      else if (command === 'focus') toggleFocus()
      else if (command === 'reading') toggleReading()
      else if (command === 'jot') jot()
    }
  })

  useEffect(() => {
    // Hold the window open until pending edits are on disk.
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (dirtyPanes.current.size === 0 || closing.current) return
      event.preventDefault()
      void flushAll().then((saved) => {
        if (saved || window.confirm('Some changes could not be saved. Close anyway and lose them?')) {
          closing.current = true
          window.close()
        }
      })
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [flushAll])

  const callbacks = useMemo<PaneCallbacks>(() => ({
    bindPane: (path, handle) => {
      if (handle) panes.current.set(path, handle)
      else panes.current.delete(path)
      const reveal = pendingReveal.current
      if (handle && reveal && samePath(reveal.path, path)) {
        pendingReveal.current = null
        // Give the editor a moment to load its text before moving the cursor.
        window.setTimeout(() => handle.revealLine(reveal.line), 350)
      }
    },
    onInfo: (path, info) => setInfos((current) => ({ ...current, [path]: info })),
    onSections: (path, list) => setDocSections((current) => ({ ...current, [path]: list })),
    onDirtyChange: (path, dirty) => {
      if (dirty) dirtyPanes.current.add(path)
      else dirtyPanes.current.delete(path)
    },
    onSelectWord: (path, word) => {
      if (drawerRef.current === 'words') setLexicalQuery({ ...word, source: path })
    },
  }), [])

  /** Opens a file at a line (a search result or an outline entry). */
  const openAt = useCallback(async (hit: { path: string; line: number }) => {
    const existing = panes.current.get(hit.path)
    if (existing) {
      pendingReveal.current = null
      window.setTimeout(() => existing.revealLine(hit.line), 150)
    } else {
      pendingReveal.current = { path: hit.path, line: hit.line }
    }
    await open({ path: hit.path })
  }, [open])

  /** Marks changed on disk, one after another: each starts from the document as the last one left it. */
  const unitQueue = useRef<Promise<void>>(Promise.resolve())
  /** Changes a unit's mark: through the open editor, which has the document's latest save, otherwise on disk. */
  const changeUnit = useCallback((file: string, id: string, change: UnitChange) => {
    const pane = () => [...panes.current].find(([path]) => samePath(path, file))?.[1]
    const open = pane()
    if (open) {
      open.changeUnit(id, change)
      return
    }
    unitQueue.current = unitQueue.current.then(async () => {
      // It may have been opened while this waited.
      const opened = pane()
      if (opened) return opened.changeUnit(id, change)
      try {
        const document = await window.verdandi.files.read(file)
        if (sameUnit(document.fields?.[id], change)) return
        await window.verdandi.documents.setFields(file, id, unitFieldChange(change, dayOf(new Date())), document.mtimeMs)
      } catch (error) {
        window.alert(errorMessage(error))
      }
    })
  }, [])

  /** Keeps a jotted line: through the open editor, which has the document's latest text, otherwise on disk. */
  const keepJot = async (file: string, id: string, line: string) => {
    const pane = [...panes.current].find(([path]) => samePath(path, file))?.[1]
    if (pane) return pane.jot(id, line)
    const document = await window.verdandi.files.read(file)
    if (document.locked?.includes('notes')) throw new Error('its notes are locked')
    const text = jotInto(document.text, id, line, layerNamesOf(document) ?? [])
    if (text === null) throw new Error('that section isn’t in the document any more')
    const result = await window.verdandi.files.write({ path: file, text, format: document.format, expectedMtimeMs: document.mtimeMs, ...(document.comments ? { comments: document.comments } : {}) })
    if (!result.ok) throw new Error('the document changed on disk; try again')
  }

  const addRoot = () => void window.verdandi.workspace.addRoot().then(setWorkspace)
  const removeRoot = (path: string) => void window.verdandi.workspace.removeRoot(path).then(setWorkspace)

  // The document reopened at launch counts as active before it is clicked, so the status bar has its counts.
  const activePath = active?.path ?? target?.path ?? null
  const outline = useOutline(target, docSections, reloadToken)
  const activeInfo = activePath ? infos[activePath] ?? null : null
  /** The places in the title bar and status bar for the open document's folder, buttons and save state. */
  const [chromeSlots, setChromeSlots] = useState<ChromeSlots>(NO_SLOTS)
  const slotRefs = useMemo(() => {
    const refFor = (name: keyof ChromeSlots) => (element: HTMLElement | null) => setChromeSlots((current) => (current[name] === element ? current : { ...current, [name]: element }))
    return { folder: refFor('folder'), actions: refFor('actions'), status: refFor('status') }
  }, [])
  /** Focus mode and reading mode show the document alone, without the sidebar or the right panel. */
  const bare = focusMode || readingMode || quiet
  const shownDrawer = bare ? null : drawer
  /** The sidebar and right panel toggles, in the title bar; none in focus or reading mode. */
  const paneToggles = bare ? null : {
    left: phone ? phoneFiles : leftOpen,
    right: shownDrawer !== null,
    onLeft: phone ? () => setPhoneFiles((shown) => !shown) : toggleLeft,
    // The Words and AI panel needs the desktop's dictionary and AI server.
    onRight: web ? null : () => showDrawer(shownDrawer ? null : lastDrawer.current),
  }
  /** Opening something from the drawer puts the drawer away, on a phone. */
  const closeDrawer = () => {
    if (phone) setPhoneFiles(false)
  }
  const documentTitle = target ? folderName(target.path).replace(/\.[^.]+$/, '') : ''
  // What Settings → Export exports: the open document. Notes are left out of the output.
  const exportTarget = target ? { path: target.path, title: documentTitle } : null

  const aiWorkspace: AiWorkspace = {
    focus: active ? { label: folderName(active.path), inSection: true } : null,
    readActive: () => {
      const handle = active ? panes.current.get(active.path) : undefined
      if (!active || !handle) return null
      const place = handle.place()
      return {
        place,
        selection: handle.getSelection(),
        document: documentTitle,
        section: place?.title ?? '',
      }
    },
    readSection: async () => {
      // The section under the cursor; its layers (its notes blocks, in a one-file document) are the notes.
      const handle = active ? panes.current.get(active.path) : undefined
      const current = handle?.currentSection()
      if (!active || !handle || !current) return null
      const layers = handle.layerNames()
      const prefaceSection = splitSections(handle.getText(), layers).find((candidate) => candidate.title === null)
      // A layer that is a text of its own is kept there too, but isn't notes on the document.
      const apart = handle.wholeLayers()
      const preface = prefaceSection ? layerMaterial(prefaceSection, layers?.filter((layer) => !apart.includes(layer))) : ''
      return {
        document: documentTitle,
        section: current.title ?? documentTitle,
        notes: layerMaterial(current, layers),
        output: current.output,
        documentNotes: preface || '(none)',
        target: { path: active.path, index: current.index },
      }
    },
    currentWord: () => (active ? panes.current.get(active.path)?.currentWord() ?? null : null),
    suggestOutput: (target, text, label) => panes.current.get(target.path)?.propose(text, label, target.index) ?? null,
    ownWords: ownWords === null || !target ? null : { on: ownWords, set: (on) => panes.current.get(target.path)?.setOwnWords(on) },
    replaceWord: (word) => (active && !(ownWords && target && samePath(active.path, target.path)) ? panes.current.get(active.path)?.replaceWord(word) ?? false : false),
    outline: outline && outline.sections.some((section) => section.title !== null)
      ? { title: outline.title, sections: outline.sections.length, markdown: () => outlineMarkdown(outline.title, outline.sections) }
      : null,
    agent: {
      openFiles: () => [...panes.current].map(([path, handle]) => ({
        path, focused: active ? samePath(active.path, path) : false, text: handle.getText(),
      })),
      read: async (path) => {
        const open = [...panes.current].find(([openPath]) => samePath(openPath, path))
        if (open) return open[1].getText()
        return window.verdandi.files.read(path).then((document) => document.text, () => null)
      },
      outline: () => aiWorkspace.outline?.markdown() ?? null,
      search: async (query) => {
        await window.verdandi.search.sync()
        return window.verdandi.search.query(query)
      },
      suggestEdit: (path, oldText, newText, label, snapshot) => {
        const handle = panes.current.get(path)
        return handle ? handle.proposeEdit(oldText, newText, label, snapshot) : { error: 'That file is no longer open.' }
      },
    },
  }

  return (
    <ChromeSlotsProvider value={chromeSlots}>
    <div
      className={`shell${bare ? ' shell-focus' : ''}${readingMode ? ' shell-reading' : ''}${web ? ' shell-web' : ''}${phone ? ' shell-phone' : ''}${phone && phoneFiles ? ' shell-phone-files' : ''}`}
      style={bare || phone ? undefined : {
        '--left-pane': `${leftOpen ? leftWidth : RAIL_WIDTH}px`,
        '--right-pane': `${web ? 0 : shownDrawer ? rightWidth : RAIL_WIDTH}px`,
        gridTemplateColumns: 'var(--left-pane) minmax(0, 1fr) var(--right-pane)',
      } as CSSProperties}
    >
      <TitleBar folderSlot={slotRefs.folder} actionsSlot={slotRefs.actions} panes={paneToggles}
        tucked={tucked}
        appMenu={web ? [
          { label: 'Sync now', onClick: () => void window.verdandi.sync.now() },
          { label: 'Sync settings…', onClick: () => setSettingsPage('sync') },
          'separator',
          { label: 'Settings…', onClick: () => setSettingsPage('appearance') },
        ] : undefined} />
      {readingMode && <FullScreen onLeft={() => setBarShown(true)} />}
      {phone && phoneFiles && !bare && <div className="phone-backdrop" onClick={() => setPhoneFiles(false)} aria-hidden="true" />}
      {!bare && (
        <WorkspaceTree
          roots={workspace.roots}
          onAddRoot={addRoot}
          onRemoveRoot={removeRoot}
          target={target}
          open={(next: OpenTarget) => { closeDrawer(); void open(next) }}
          renameFolder={renameFolder}
          renameFile={renameFile}
          moveItem={moveItem}
          changeUnit={changeUnit}
          deleteFile={deleteFile}
          deleteFolder={deleteFolder}
          reveal={reveal}
          tab={sidebarTab}
          onTab={setSidebarTab}
          collapsed={phone ? !phoneFiles : !leftOpen}
          onToggle={phone ? () => setPhoneFiles((shown) => !shown) : toggleLeft}
          resizer={(
            <ResizeHandle edge="right" width={leftWidth} min={LEFT_WIDTH.min} max={LEFT_WIDTH.max} cssVariable="--left-pane"
              onResize={resizeLeft} onReset={() => resizeLeft(LEFT_WIDTH.initial)} />
          )}
          outline={(
            <OutlinePanel outline={outline} onReveal={(path, line) => { closeDrawer(); void openAt({ path, line }) }}
              onUnit={changeUnit} />
          )}
          search={(
            <SearchPanel
              roots={workspace.roots}
              autoFocus={searchFocus > 0}
              key={searchFocus}
              onOpen={(hit: Parameters<typeof openAt>[0]) => { closeDrawer(); void openAt(hit) }}
              relatedSource={() => {
                const handle = active ? panes.current.get(active.path) : undefined
                if (!active || !handle) return null
                const text = handle.getSelection().trim() || handle.getText()
                return { label: folderName(active.path), text, exclude: [active.path] }
              }}
            />
          )}
        />
      )}
      <main className="stage">
        {target && (
          <DocumentPane
            key={target.path}
            ref={(handle) => callbacks.bindPane(target.path, handle)}
            path={target.path}
            live={live}
            focusMode={focusMode}
            reading={readingMode}
            headerActions={(
              <>
                <IconButton icon={readingMode ? PenLine : Glasses} label={readingMode ? 'Edit' : 'Read'} aria-pressed={readingMode}
                  title={readingMode ? 'Back to editing (Ctrl+E)' : 'Reading mode: the text as it reads, without markup or editing (Ctrl+E)'}
                  onClick={toggleReading} />
                {!readingMode && !web && (
                  <IconButton icon={ChartColumn} label="Statistics" title="Word counts, goal and daily progress; vocabulary and grammar per section over time" onClick={() => {
                    const pane = panes.current.get(target.path)
                    if (pane) setShowStats({ text: pane.getText(), layerNames: pane.layerNames() })
                  }} />
                )}
              </>
            )}
            onInfo={(next) => callbacks.onInfo(target.path, next)}
            onSections={(list) => callbacks.onSections(target.path, list)}
            onDirtyChange={(dirty) => callbacks.onDirtyChange(target.path, dirty)}
            onQuiet={setQuiet}
            onOwnWords={setOwnWords}
            onFocus={() => setActive({ path: target.path })}
            onSelectWord={(word) => callbacks.onSelectWord(target.path, word)}
            onClose={() => changeTarget(null)}
            keepAsFile={keptFiles.has(target.path.toLowerCase())}
            onConverted={onConverted}
            readingAloud={reading?.path === target.path}
            onAskAi={bare ? undefined : () => {
              writePref('aiView', 'chat')
              showDrawer('ai')
              setChatRequest(Date.now())
            }}
            onDictionary={bare ? undefined : (word) => {
              // A single word goes with its sentence.
              const found = panes.current.get(target.path)?.currentWord()
              setLexicalQuery({ word, context: found?.word === word ? found.context : '', source: target.path })
              showDrawer('words')
            }}
            onReadAloud={(source) => setReading(source ? { source, path: target.path, started: Date.now() } : null)}
          />
        )}
        {reading && <ReadAloud key={reading.started} source={reading.source} onClose={() => setReading(null)} />}
        {!target && (
          <div className="placeholder">
            <h1 className="wordmark">Verdandi Writer</h1>
            {web && workspace.roots.length === 0 ? (
              <>
                <p>Connect the repository that holds your writing to bring it here.</p>
                <p><button type="button" onClick={() => setSettingsPage('sync')}>Connect…</button></p>
              </>
            ) : (
              <p>{workspace.roots.length > 0 ? (phone ? 'Choose a document.' : 'Choose a document from the sidebar.') : 'Add a folder to begin.'}</p>
            )}
            {phone && workspace.roots.length > 0 && !phoneFiles && <p><button type="button" onClick={() => setPhoneFiles(true)}>Documents</button></p>}
          </div>
        )}
      </main>
      {!bare && !web && (
        <SidePanel
          open={shownDrawer}
          onSelect={selectDrawer}
          resizer={(
            <ResizeHandle edge="left" width={rightWidth} min={RIGHT_WIDTH.min} max={RIGHT_WIDTH.max} cssVariable="--right-pane"
              onResize={resizeRight} onReset={() => resizeRight(RIGHT_WIDTH.initial)} />
          )}
          aiState={status?.state ?? 'starting'}
        >
          {shownDrawer === 'words' && (
            <LexicalPanel
              query={lexicalQuery}
              onLookup={(word) => setLexicalQuery((current) => ({ word, context: '', source: current?.source ?? null }))}
              onReplace={(word) => (active ? panes.current.get(active.path)?.replaceWord(word) ?? false : false)}
              onSave={(request) => {
                setLexiconRequest(request)
                showDrawer('lexicon')
              }}
            />
          )}
          {shownDrawer === 'lexicon' && (
            <LexiconPanel
              request={lexiconRequest}
              onLookup={(word) => {
                setLexicalQuery({ word, context: '', source: null })
                showDrawer('words')
              }}
            />
          )}
          {shownDrawer === 'ai' && (
            <AiPanel
              chatRequest={chatRequest}
              onChatOpened={() => setChatRequest(0)}
              onReadAloud={(source) => setReading({ source, path: null, started: Date.now() })}
              workspace={aiWorkspace}
              status={status}
              onOpenSettings={(page) => setSettingsPage(page)}
            />
          )}
          {shownDrawer === 'notes' && <NotesPanel roots={workspace.roots} onOpen={(hit) => void openAt(hit)} />}
        </SidePanel>
      )}
      {exporting && exportTarget && (
        <ExportDialog folder={exportTarget.path} title={exportTarget.title} layers={exporting.layers} flush={flushAll} onClose={() => setExporting(null)} />
      )}
      {jotting && <JotDialog roots={workspace.roots} path={jotting.path} unit={jotting.unit} onJot={keepJot} onClose={() => setJotting(null)} />}
      {showStats && target && (
        <StatsDialog
          path={target.path}
          title={documentTitle}
          text={showStats.text}
          layerNames={showStats.layerNames}
          focusLayer={infos[target.path]?.layer ?? 'output'}
          outline={outline && outline.sections.some((section) => section.title !== null) ? outlineMarkdown(outline.title, outline.sections) : null}
          onClose={() => setShowStats(null)}
          onOpenSection={(line) => {
            setShowStats(null)
            void openAt({ path: target.path, line })
          }}
        />
      )}
      <StatusBar
        documentInfo={activeInfo}
        todayWords={todayWords}
        statusSlot={slotRefs.status}
        onOpenSync={() => setSettingsPage('sync')}
      />
      {converted && (
        <div
          className="fixed bottom-10 left-4 z-20 flex items-center gap-2.5 rounded-md border border-border bg-raised py-1.5 pr-2 pl-3.5 text-[13px] shadow-[0_8px_24px_rgb(0_0_0/0.22)]"
          role="status"
        >
          <span>“{folderName(converted.original).replace(/\.[^.]+$/, '')}” is now a document folder: its text, and a file for its notes.</span>
          <button type="button" onClick={() => void undoConversion()}>Undo</button>
          <button type="button" className="icon-button" onClick={() => setConverted(null)} aria-label="Dismiss"><X size={14} aria-hidden="true" /></button>
        </div>
      )}
      {undo && (
        <div
          className="fixed bottom-10 left-4 z-20 flex items-center gap-2.5 rounded-md border border-border bg-raised py-1.5 pr-2 pl-3.5 text-[13px] shadow-[0_8px_24px_rgb(0_0_0/0.22)]"
          role="status"
        >
          <span>Deleted “{undo.title}”.</span>
          <button type="button" onClick={undoDelete}>Undo</button>
          <button type="button" className="icon-button" onClick={() => setUndo(null)} aria-label="Dismiss"><X size={14} aria-hidden="true" /></button>
        </div>
      )}
      {movedItem && (
        <div
          className="fixed bottom-10 left-4 z-20 flex items-center gap-2.5 rounded-md border border-border bg-raised py-1.5 pr-2 pl-3.5 text-[13px] shadow-[0_8px_24px_rgb(0_0_0/0.22)]"
          role="status"
        >
          <span>Moved “{folderName(movedItem.path).replace(/\.md$/i, '')}” to “{folderName(dirname(movedItem.path))}”.</span>
          <button type="button" onClick={() => void moveItem(movedItem.path, movedItem.from, true)}>Undo</button>
          <button type="button" className="icon-button" onClick={() => setMovedItem(null)} aria-label="Dismiss"><X size={14} aria-hidden="true" /></button>
        </div>
      )}
      {settingsPage && (
        <SettingsDialog
          page={settingsPage}
          status={status}
          preferences={preferences}
          onChange={changePreferences}
          onClose={() => setSettingsPage(null)}
          exportTitle={exportTarget?.title ?? null}
          onExport={() => {
            setSettingsPage(null)
            setExporting({ layers: exportTarget ? panes.current.get(exportTarget.path)?.layerNames() ?? null : null })
          }}
        />
      )}
    </div>
    </ChromeSlotsProvider>
  )
}
