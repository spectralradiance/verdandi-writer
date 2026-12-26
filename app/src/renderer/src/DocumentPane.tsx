import { type ReactNode, type Ref, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react'

import { type LayerComments, layerTexts, newCommentId, settleComments } from '../../shared/comments'
import { folderName } from '../../shared/format'
import { WHOLE_ID } from '../../shared/layerFiles'
import { isOneText } from '../../shared/layerStats'
import type { KeptSession, TextDocument, TextFormat } from '../../shared/ipc'
import { dirname } from '../../shared/paths'
import { replaceSectionOutput, type SectionSummary, sectionAtLine, splitSections, summarizeSections } from '../../shared/document'
import { changedLocked, type FieldChange, type Layer, type LayerChange, layerHasContent, layerLabel, looksLikeVerdandiDocument, NOTES_LAYER, setLayerLabels, undeclaredCallouts } from '../../shared/layers'
import { type ActiveSession, addTime, grownBy, nextLine, pauseSession, readActive, resumeSession, type SessionRecord, sessionView, startSession, unitSize } from '../../shared/sessions'
import { jotInto } from '../../shared/jot'
import { dayOf, draftLayer, levelField, sameUnit, shownView, type UnitChange, unitFieldChange, unitKeys } from '../../shared/units'
import { type DocumentView, fieldValues, renameInView, type SavedView, showLayer } from '../../shared/views'
import { loadView, storeView } from './documentView'
import { readPref, writePref } from './prefs'
import { extractHeadings, type Heading } from '../../shared/text'
import { onDiskChange, touchesFile } from './changes'
import { CommentsPanel, type OpenComment } from './CommentsPanel'
import type { MarkdownEditorHandle, WordInContext, WorkingPlace } from './editor/MarkdownEditor'
import { SectionGrid } from './editor/SectionGrid'
import { FindBox } from './FindBox'
import { HistoryDialog } from './HistoryDialog'
import { errorMessage } from './target'
import { InChrome } from './TitleBar'
import { ViewControls } from './ViewControls'
import { ArticleDialog, FieldsDialog, FilterDialog, LayersDialog, SaveViewDialog } from './ViewDialogs'
import { History, MessageSquare, Volume2, X } from 'lucide-react'
import { editorSource, type ReadingSource, selectedTextSource } from './readingSources'
import { SelectionBar } from './SelectionBar'
import type { MenuItem } from './menu'
import { UnitChoices } from './UnitMark'
import { EndSessionDialog, NextLine, SessionBar, SessionRecordDialog, SharedHere, StartSessionDialog } from './WritingSession'

const AUTOSAVE_DELAY_MS = 1200
const STATS_DELAY_MS = 400

export type SaveState = 'saved' | 'dirty' | 'saving' | 'conflict' | 'error'

export const SAVE_LABEL: Record<SaveState, string> = {
  saved: 'Saved',
  dirty: 'Edited',
  saving: 'Saving…',
  conflict: 'Changed on disk',
  error: 'Save failed',
}

/** The status bar's summary of the document's focus layer (the one each row starts with). */
export interface DocumentInfo {
  /** The focus layer: `output` is the text itself. */
  layer: string
  words: number
  /** Characters in the layer, spaces included. */
  characters: number
  /** Sections with something in the layer. */
  filled: number
  /** Sections, not counting what comes before the first. */
  sections: number
  format: TextFormat
}

/** The focus layer's counts, from the sections' own (which are worked out once per text). */
export function layerInfo(text: string, names: readonly string[] | null, layer: string): Omit<DocumentInfo, 'format'> {
  const sections = splitSections(text, names)
  let words = 0
  let characters = 0
  let filled = 0
  for (const section of sections) {
    const content = layer === 'output' ? section.output : names ? (section.layers[layer] ?? '') : section.notes
    words += layer === 'output' ? section.outputWords : names ? (section.layerWords[layer] ?? 0) : section.notesWords
    characters += content.length
    if (content.trim() && section.title !== null) filled += 1
  }
  // A whole document is one text, not one section of one.
  // Nor is a layer that is a text of its own counted by section.
  const named = layer !== 'output' && isOneText(sections, layer, names) ? 0 : sections.filter((section) => section.title !== null && section.id !== WHOLE_ID).length
  return { layer, words, characters, filled, sections: named }
}

/** The section at the cursor of a single-file document. */
export interface CurrentSection {
  index: number
  title: string | null
  output: string
  notes: string
  /** Its layers' text, for the layers that have any. */
  layers: Record<string, string>
}

export interface DocumentPaneHandle {
  /** Saves pending edits. Resolves false if they could not be saved. */
  flush(): Promise<boolean>
  revealLine(line: number): void
  currentWord(): WordInContext | null
  replaceWord(replacement: string): boolean
  getText(): string
  getSelection(): string
  replaceAll(text: string): void
  /** The layer and section being worked in, with their text. */
  place(): WorkingPlace | null
  /** The section the cursor is in (a heading and the text under it). */
  currentSection(): CurrentSection | null
  /**
   * Shows `text` as suggested changes to section `index`'s output, after saving the
   * current text as a "Before AI" version in History. Returns how many changes were
   * suggested, null if that section no longer exists, 'locked' if the text is locked, or
   * 'own' if the document takes only the writer's words.
   */
  propose(text: string, label: string, index: number): number | 'locked' | 'own' | null
  /**
   * Suggests replacing the one occurrence of `oldText` with `newText` (an agent's edit),
   * alongside suggestions already shown. With `snapshot`, first saves a "Before AI"
   * version. Returns how many changes were suggested, or why it could not.
   */
  proposeEdit(oldText: string, newText: string, label: string, snapshot: boolean): { count: number } | { error: string }
  openHistory(): void
  /** Changes a section's status or reading mark (a unit's), saving pending edits first. */
  changeUnit(id: string, change: UnitChange): void
  /** Keeps the AI from putting words into the document, or lets it. */
  setOwnWords(on: boolean): void
  /** Adds a line to a section's notes and saves it; rejects when it can't. */
  jot(id: string, line: string): Promise<void>
  /** The unit in session, or the section last worked in, by its id. */
  workingUnit(): string | null
  /** The document's layer names for the classifier (null for a one-file document's notes). */
  layerNames(): string[] | null
  /** The layers that are texts of their own, not linked to the sections. */
  wholeLayers(): string[]
  /** Opens the find box (Ctrl+F) on the box that last had the focus, with its selection to find. */
  openFind(): void
  /** What reading aloud reads in this document: from the selection or cursor, or the top of the screen. */
  speechSource(): ReadingSource
}

interface DocumentPaneProps {
  ref?: Ref<DocumentPaneHandle>
  path: string
  live: boolean
  focusMode: boolean
  /** Reading mode: shown fully rendered and not editable, without the section controls. */
  reading?: boolean
  headerActions?: ReactNode
  onInfo: (info: DocumentInfo | null) => void
  onHeadings?: (headings: Heading[]) => void
  /** The document's sections (split at its headings) with their sizes, as you type. */
  onSections?: (sections: SectionSummary[]) => void
  onDirtyChange: (dirty: boolean) => void
  /** A session is at its Write step: nothing but the writer's text and notes should show. */
  onQuiet?: (quiet: boolean) => void
  /** Whether the document takes only the writer's own words; null for one that can't say (a one-file document). */
  onOwnWords?: (own: boolean | null) => void
  onFocus?: () => void
  onSelectWord?: (word: WordInContext) => void
  onClose?: () => void
  /**
   * Edit this one-file document as it is, rather than turning it into a document
   * folder (the writer undid that conversion).
   */
  keepAsFile?: boolean
  /** The one-file document `original` became the document folder `folder`. */
  onConverted?: (folder: string, original: string) => void
  /** Whether this document is being read aloud. */
  readingAloud?: boolean
  /** Starts reading the document aloud from the given source, or stops (null). */
  onReadAloud?: (source: ReadingSource | null) => void
  /** Opens the AI panel's chat on the selected text. */
  onAskAi?: () => void
  /** Looks up the selected word or phrase. */
  onDictionary?: (word: string) => void
}

/**
 * How a document opens: a document folder, or a one-file document kept as it is, is
 * edited; a one-file document that uses notes blocks or section markers becomes a
 * document folder; any other note is only shown, with an offer to make it a document.
 */
type Mode = 'edit' | 'read' | 'convert'

const quoted = (names: readonly string[]) => names.map((name) => `“${name}”`).join(', ')

/** What opening a document folder found worth saying: that it was converted, or what in its files matches no section. */
function documentNotice(document: TextDocument): string | null {
  const parts: string[] = []
  if (document.converted) {
    parts.push(`This document now keeps each layer in a file of its own, with its sections as headings. Its earlier files are in ${document.converted.replaceAll('\\', '/')} inside its folder.`)
  }
  const strays = new Map<string, string[]>()
  for (const stray of document.strays ?? []) strays.set(stray.layer, [...(strays.get(stray.layer) ?? []), stray.name])
  for (const [layer, names] of strays) {
    parts.push(`${layerLabel(layer)} has ${names.length === 1 ? 'a heading that matches' : 'headings that match'} no section: ${quoted(names)}. ${names.length === 1 ? 'It is' : 'They are'} kept in the file; rename ${names.length === 1 ? 'it' : 'them'} there to match a section.`)
  }
  const orphans = document.orphanFields ?? []
  if (orphans.length > 0) parts.push(`Fields are kept for ${quoted(orphans)}, which ${orphans.length === 1 ? 'has' : 'have'} no heading.`)
  return parts.length > 0 ? parts.join(' ') : null
}

function modeOf(document: TextDocument, keepAsFile: boolean): Mode {
  if (document.folder || document.mtimeMs === null || keepAsFile) return 'edit'
  return looksLikeVerdandiDocument(document.text) ? 'convert' : 'read'
}

const NONE_LOCKED: readonly string[] = []

/** What to say when a change would have edited locked layers. */
function lockedNotice(layers: readonly string[]): string {
  const names = layers.map((layer) => layerLabel(layer)).join(', ')
  return layers.length === 1
    ? `${names} is locked, so nothing was changed. Unlock it in Layers to edit it.`
    : `${names} are locked, so nothing was changed. Unlock them in Layers to edit them.`
}

interface DiskState {
  mtimeMs: number | null
  format: TextFormat
}

export function DocumentPane({
  ref, path, live, focusMode, reading = false, headerActions,
  onInfo, onHeadings, onSections, onDirtyChange, onQuiet, onOwnWords, onFocus, onSelectWord, onClose, keepAsFile = false, onConverted,
  readingAloud = false, onReadAloud, onAskAi, onDictionary,
}: DocumentPaneProps) {
  const [loaded, setLoaded] = useState<{ document: TextDocument; generation: number } | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [saveState, setSaveState] = useState<SaveState>('saved')
  const [saveError, setSaveError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [exists, setExists] = useState(true)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [converting, setConverting] = useState(false)
  const [view, setView] = useState<DocumentView | null>(null)
  /** The find box, while it is open: what it started with, and a count of Ctrl+F presses to refocus it. */
  const [finding, setFinding] = useState<{ seed: string; key: number } | null>(null)
  const [savedViews, setSavedViews] = useState<SavedView[]>([])
  const [activeView, setActiveView] = useState<string | null>(null)
  const [dialog, setDialog] = useState<'save' | 'filter' | 'layers' | 'article' | null>(null)
  const [layerBusy, setLayerBusy] = useState(false)
  const [layerError, setLayerError] = useState<string | null>(null)
  /** A document folder's comments, kept in step with the marks in its text (null for a one-file document). */
  const [comments, setComments] = useState<LayerComments | null>(null)
  const commentsNow = useRef<LayerComments | null>(null)
  /** Comments deleted since the document opened, for when undo brings their marks back. */
  const removedComments = useRef<LayerComments>({})
  const [commentsOpen, setCommentsOpen] = useState(false)
  const [openComment, setOpenComment] = useState<OpenComment | null>(null)
  /** The section whose fields are being edited, by its id. */
  const [editingFields, setEditingFields] = useState<{ id: string; title: string } | null>(null)
  // Callout types left as text on purpose, so the offer to make them layers is not repeated.
  const [keptCallouts, setKeptCallouts] = useState<string[]>(() => {
    try {
      const stored: unknown = JSON.parse(readPref(`keptCallouts:${path.toLowerCase()}`) ?? '[]')
      return Array.isArray(stored) ? stored.filter((name): name is string => typeof name === 'string') : []
    } catch {
      return []
    }
  })
  /** The layer names the text's blocks use (null: a one-file document, notes only). */
  const layerNames = useRef<string[] | null>(null)
  /** Layers of images, whose words (file names) aren't counted. */
  const wholeLayers = useRef<string[]>([])
  const galleryNames = useRef<string[]>([])
  /** The layer each row starts with, for the status bar's counts. */
  const focusLayer = useRef('output')

  /** The writing session in this document, open or left for later. It outlives the window. */
  const [session, setSession] = useState<ActiveSession | null>(() => readActive(readPref(`session:${path.toLowerCase()}`)))
  const [records, setRecords] = useState<KeptSession[]>([])
  const [sessionDialog, setSessionDialog] = useState<{ start: { key: string; name: string } } | { end: { words: number; lines: number } } | { record: true; unit: string | null; adding: boolean; units: string[] } | null>(null)
  /** Counts the pauses in the typing, for what is worked out from the text then. */
  const [textTick, setTextTick] = useState(0)

  const editor = useRef<MarkdownEditorHandle>(null)
  const disk = useRef<DiskState | null>(null)
  const state = useRef<SaveState>('saved')
  const version = useRef(0)
  const savedVersion = useRef(0)
  const inFlight = useRef<Promise<boolean> | null>(null)
  const autosaveTimer = useRef<number | undefined>(undefined)
  const statsTimer = useRef<number | undefined>(undefined)
  // Each change to a unit's mark waits for the one before: they all start from the document's token as last saved.
  const settingsQueue = useRef<Promise<void>>(Promise.resolve())
  const unitChange = useRef<(id: string, change: UnitChange) => void>(() => {})
  /** The sections' fields as last known, for a change queued behind another. */
  const fieldsNow = useRef<TextDocument['fields']>(undefined)
  // Lets save() reschedule itself for edits made while it was writing.
  const saveLater = useRef<() => void>(() => {})

  // The parent's latest callbacks, read through a ref so that their identity
  // changing on every parent render does not re-run the file load.
  const parent = useRef({ onInfo, onHeadings, onSections, onDirtyChange, onConverted, onQuiet, onOwnWords })
  useLayoutEffect(() => {
    parent.current = { onInfo, onHeadings, onSections, onDirtyChange, onConverted, onQuiet, onOwnWords }
  })

  const currentText = useCallback(() => editor.current?.getText() ?? '', [])

  const updateState = useCallback((next: SaveState) => {
    state.current = next
    setSaveState(next)
  }, [])

  const putComments = useCallback((next: LayerComments | null) => {
    if (JSON.stringify(next) === JSON.stringify(commentsNow.current)) return
    commentsNow.current = next
    setComments(next)
  }, [])
  const settle = useCallback((text: string) => {
    if (commentsNow.current) putComments(settleComments(layerTexts(text, layerNames.current ?? []), commentsNow.current, removedComments.current))
  }, [putComments])

  const reportStats = useCallback((text: string, format: TextFormat) => {
    settle(text)
    parent.current.onInfo({ ...layerInfo(text, layerNames.current, focusLayer.current), format })
    parent.current.onHeadings?.(extractHeadings(text, layerNames.current))
    parent.current.onSections?.(summarizeSections(text, layerNames.current))
  }, [settle])

  const convert = useCallback(async () => {
    setConverting(true)
    try {
      const folder = await window.verdandi.documents.convert(path)
      parent.current.onConverted?.(folder, path)
    } catch (error) {
      setConverting(false)
      setLoadError(`It could not be made into a document folder: ${errorMessage(error)}`)
    }
  }, [path])

  const applyDocument = useCallback((document: TextDocument) => {
    disk.current = { mtimeMs: document.mtimeMs, format: document.format }
    if (document.layers) setLayerLabels(document.layers)
    layerNames.current = document.layers ? document.layers.map((layer) => layer.name) : null
    wholeLayers.current = (document.layers ?? []).filter((layer) => layer.whole).map((layer) => layer.name)
    galleryNames.current = (document.layers ?? []).filter((layer) => layer.kind === 'gallery').map((layer) => layer.name)
    removedComments.current = {}
    putComments(document.folder ? document.comments ?? {} : null)
    setView(loadView(path, (document.layers ?? [NOTES_LAYER]).map((layer) => layer.name)))
    if (document.folder) void window.verdandi.documents.readViews(path).then(setSavedViews, () => setSavedViews([]))
    version.current = 0
    savedVersion.current = 0
    setExists(document.mtimeMs !== null)
    setLoadError(null)
    setSaveError(null)
    updateState('saved')
    setLoaded((previous) => ({ document, generation: (previous?.generation ?? 0) + 1 }))
    reportStats(document.text, document.format)
    const told = documentNotice(document)
    if (told) setNotice(told)
    // A one-file Verdandi document becomes a document folder as soon as it opens.
    if (modeOf(document, keepAsFile) === 'convert') void convert()
  }, [reportStats, updateState, keepAsFile, convert, path, putComments])

  const load = useCallback(() => window.verdandi.files.read(path).then(
    applyDocument,
    (error: unknown) => {
      setLoadError(errorMessage(error))
      parent.current.onInfo(null)
    },
  ), [path, applyDocument])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    parent.current.onDirtyChange(saveState !== 'saved')
  }, [saveState])

  // The status bar counts the focus layer: choosing another counts that one.
  const layersNow = loaded?.document.layers
  const trackUnits = loaded?.document.trackUnits === true
  /** The view as shown: a draft being read comes first, whatever the view says. */
  const inSession = trackUnits && session?.open ? session : null
  const shown = useMemo(() => {
    const layers = (layersNow ?? []) as Layer[]
    return view && (inSession ? sessionView(view, inSession, layers) : shownView(view, layers, trackUnits))
  }, [view, layersNow, trackUnits, inSession])
  useEffect(() => writePref(`session:${path.toLowerCase()}`, session && JSON.stringify(session)), [path, session])
  useEffect(() => {
    if (trackUnits) void window.verdandi.documents.readSessions(path).then(setRecords, (error: unknown) => setNotice(`The session record couldn’t be read: ${errorMessage(error)}`))
  }, [path, trackUnits])
  // The session's clock: only while its page shows.
  const timing = inSession !== null
  useEffect(() => {
    if (!timing) return
    let last = Date.now()
    const tick = () => {
      const now = Date.now()
      const seconds = Math.round((now - last) / 1000)
      last = now
      setSession((current) => current && addTime(current, seconds))
    }
    const timer = window.setInterval(tick, 15_000)
    return () => {
      window.clearInterval(timer)
      tick()
    }
  }, [timing])
  const quiet = inSession?.step === 'write' && !reading
  useEffect(() => {
    parent.current.onQuiet?.(quiet)
    return () => parent.current.onQuiet?.(false)
  }, [quiet])
  const ownWords = loaded?.document.folder ? loaded.document.ownWords === true : null
  useEffect(() => parent.current.onOwnWords?.(ownWords), [ownWords])
  const primary = shown?.primary ?? 'output'
  useEffect(() => {
    if (focusLayer.current === primary) return
    focusLayer.current = primary
    const text = editor.current?.getText()
    if (text !== undefined && disk.current) parent.current.onInfo({ ...layerInfo(text, layerNames.current, primary), format: disk.current.format })
  }, [primary])

  useEffect(() => () => {
    window.clearTimeout(autosaveTimer.current)
    window.clearTimeout(statsTimer.current)
  }, [])

  // Outside edits: reload silently when there is nothing unsaved, otherwise ask.
  useEffect(() => onDiskChange((paths) => {
    if (!touchesFile(paths, path)) return
    void (async () => {
      if (inFlight.current) await inFlight.current
      const document = await window.verdandi.files.read(path, { allowMissing: true }).catch(() => null)
      const known = disk.current
      if (!document || !known || document.mtimeMs === known.mtimeMs) return // our own save, or no change
      if (state.current === 'saved') applyDocument(document)
      else updateState('conflict')
    })()
  }), [path, applyDocument, updateState])

  const save = useCallback(async (force = false): Promise<boolean> => {
    window.clearTimeout(autosaveTimer.current)
    if (inFlight.current) await inFlight.current
    const handle = editor.current
    const meta = disk.current
    if (!handle || !meta) return state.current === 'saved'
    if (!force && version.current === savedVersion.current) return true
    if (!force && state.current === 'conflict') return false

    const target = version.current
    const text = handle.getText()
    settle(text)
    const ownComments = commentsNow.current
    updateState('saving')
    const run = (async () => {
      try {
        const result = await window.verdandi.files.write({
          path, text, format: meta.format, expectedMtimeMs: meta.mtimeMs, force, ...(ownComments ? { comments: ownComments } : {}),
        })
        if (!result.ok) {
          updateState('conflict')
          return false
        }
        disk.current = { mtimeMs: result.mtimeMs, format: result.format }
        savedVersion.current = target
        setExists(true)
        setSaveError(null)
        if (result.notice) setNotice(result.notice)
        // A document folder gave new sections ids: the editor takes them unless typing went on meanwhile.
        if (result.text !== undefined && editor.current?.getText() === text) editor.current.sync(result.text)
        // Fields by the ids as saved, beside the ones the editor had (in case it kept typing with those).
        const saved = result.fields
        if (saved) setLoaded((previous) => previous && { ...previous, document: { ...previous.document, mtimeMs: result.mtimeMs, fields: { ...previous.document.fields, ...saved } } })
        parent.current.onInfo({ ...layerInfo(text, layerNames.current, focusLayer.current), format: result.format })
        if (version.current === target) {
          updateState('saved')
        } else {
          updateState('dirty')
          saveLater.current()
        }
        return true
      } catch (error) {
        setSaveError(errorMessage(error))
        updateState('error')
        return false
      }
    })()
    inFlight.current = run
    try {
      return await run
    } finally {
      inFlight.current = null
    }
  }, [path, updateState, settle])

  // A restore point from before the AI touched anything, in case the writer accepts and regrets it.
  const saveRestorePoint = useCallback((current: string, label: string) => {
    if (current.trim()) {
      void window.verdandi.history.snapshot(path, current, `Before AI: ${label}`).catch(() => {})
    }
  }, [path])

  const locked = loaded?.document.locked ?? NONE_LOCKED
  const sizeNow = (unit: string) => unitSize(editor.current?.getText() ?? '', layerNames.current, unit)
  /** Puts the session's page away, keeping the session: its time stops until it is taken up again. */
  const leaveSession = () => setSession((current) => (current?.open ? pauseSession(current, sizeNow(current.unit)) : current))
  const sessionRef = useRef<{ unit: string | null; leave: () => void }>({ unit: null, leave: () => {} })
  const setOwn = useRef<(on: boolean) => void>(() => {})
  useLayoutEffect(() => {
    sessionRef.current = { unit: inSession?.unit ?? null, leave: leaveSession }
  })
  useImperativeHandle(ref, () => ({
    speechSource: () => editorSource(editor),
    openFind: () => {
      const selected = editor.current?.getSelection() ?? ''
      // A selection on one line is what to look for; a longer one is left alone.
      setFinding((current) => ({ seed: selected && !selected.includes('\n') ? selected : current?.seed ?? '', key: (current?.key ?? 0) + 1 }))
    },
    flush: () => save(),
    // Lines are the file's; the editor starts after the held-back heading.
    revealLine: (line) => {
      const { unit, leave } = sessionRef.current
      if (unit !== null) {
        const sections = splitSections(editor.current?.getText() ?? '', layerNames.current)
        if (sections[sectionAtLine(sections, line)]?.id !== unit) {
          // Somewhere else in the document: the session waits, and its page makes way first.
          leave()
          window.setTimeout(() => editor.current?.revealLine(line), 50)
          return
        }
      }
      editor.current?.revealLine(line)
    },
    currentWord: () => editor.current?.currentWord() ?? null,
    replaceWord: (replacement) => editor.current?.replaceWord(replacement) ?? false,
    getText: () => editor.current?.getText() ?? '',
    getSelection: () => editor.current?.getSelection() ?? '',
    replaceAll: (text) => editor.current?.replaceAll(text),
    place: () => editor.current?.place?.() ?? null,
    currentSection: () => {
      const handle = editor.current
      if (!handle) return null
      const sections = splitSections(handle.getText(), layerNames.current)
      const index = sectionAtLine(sections, handle.cursorLine())
      const section = sections[index]
      return section ? { index, title: section.title, output: section.output, notes: section.notes, layers: section.layers } : null
    },
    propose: (text, label, index) => {
      const handle = editor.current
      if (!handle) return null
      if (ownWords) return 'own'
      const current = handle.getText()
      const next = replaceSectionOutput(current, index, text, layerNames.current)
      if (next === null) return null
      if (changedLocked(current, next, layerNames.current, locked).length > 0) return 'locked'
      const count = handle.propose(next, label)
      if (count > 0) saveRestorePoint(current, label)
      return count
    },
    proposeEdit: (oldText, newText, label, snapshot) => {
      const handle = editor.current
      if (!handle) return { error: 'That file is no longer open.' }
      if (ownWords) return { error: 'The writer keeps this document to their own words, so no edit can be suggested in it. Don’t offer replacement wording in the chat either: say what is missing, wrong or unclear, and leave the wording to them.' }
      const current = handle.getText()
      let from = 0
      if (oldText) {
        from = current.indexOf(oldText)
        if (from < 0) return { error: 'old_text was not found. Read the file again and copy the passage exactly.' }
        if (current.indexOf(oldText, from + 1) >= 0) return { error: 'old_text appears more than once. Include more of the surrounding text so it is unique.' }
      } else if (current.trim()) {
        return { error: 'old_text is empty, which is only allowed for an empty file.' }
      }
      const next = current.slice(0, from) + newText + current.slice(from + oldText.length)
      const held = changedLocked(current, next, layerNames.current, locked)
      if (held.length > 0) return { error: `The ${held.map((layer) => layerLabel(layer)).join(', ')} layer is locked by the writer, so it can’t be edited.` }
      const count = handle.proposeRange(from, from + oldText.length, newText, label)
      if (count > 0 && snapshot) saveRestorePoint(current, label)
      return { count }
    },
    openHistory: () => setHistoryOpen(true),
    changeUnit: (id, change) => unitChange.current(id, change),
    setOwnWords: (on) => setOwn.current(on),
    jot: async (id, line) => {
      const handle = editor.current
      if (!handle) throw new Error('the document isn’t open yet')
      const next = jotInto(handle.getText(), id, line, layerNames.current ?? [])
      if (next === null) throw new Error('that section isn’t in the document any more')
      if (!handle.replaceAll(next)) throw new Error('its notes are locked')
      if (!(await save())) throw new Error('it is in the notes, but the document couldn’t be saved')
    },
    workingUnit: () => {
      if (sessionRef.current.unit !== null) return sessionRef.current.unit
      const handle = editor.current
      if (!handle) return null
      const sections = splitSections(handle.getText(), layerNames.current)
      return sections[sectionAtLine(sections, handle.cursorLine())]?.id ?? null
    },
    layerNames: () => layerNames.current,
    wholeLayers: () => wholeLayers.current,
  }), [save, saveRestorePoint, locked, ownWords])

  useEffect(() => {
    saveLater.current = () => {
      window.clearTimeout(autosaveTimer.current)
      autosaveTimer.current = window.setTimeout(() => void save(), AUTOSAVE_DELAY_MS)
    }
  }, [save])

  const onDocChanged = useCallback(() => {
    version.current += 1
    if (state.current === 'saved' || state.current === 'error') updateState('dirty')
    if (state.current === 'conflict') {
      window.clearTimeout(autosaveTimer.current)
    } else {
      saveLater.current()
    }
    window.clearTimeout(statsTimer.current)
    statsTimer.current = window.setTimeout(() => {
      const format = disk.current?.format
      if (editor.current && format) reportStats(editor.current.getText(), format)
      setTextTick((count) => count + 1)
    }, STATS_DELAY_MS)
  }, [reportStats, updateState])

  /** Marks the selection for a new comment, and opens the comment to write it. */
  const addComment = () => {
    const handle = editor.current
    if (!handle || !commentsNow.current) return
    const texts = layerTexts(handle.getText(), layerNames.current ?? [])
    const added = handle.addComment?.((layer) => newCommentId(texts[layer] ?? '', commentsNow.current?.[layer], removedComments.current[layer]))
    if (!added) return
    if ('error' in added) {
      setNotice(added.error)
      return
    }
    settle(handle.getText())
    setCommentsOpen(true)
    setOpenComment({ ...added, at: Date.now() })
  }
  const writeComment = (layer: string, id: string, text: string) => {
    const current = commentsNow.current
    if (!current) return
    putComments({ ...current, [layer]: (current[layer] ?? []).map((comment) => (comment.id === id ? { ...comment, text } : comment)) })
    onDocChanged()
  }
  const removeComment = (layer: string, id: string) => {
    const current = commentsNow.current
    const comment = current?.[layer]?.find((item) => item.id === id)
    if (!current || !comment) return
    removedComments.current = { ...removedComments.current, [layer]: [...(removedComments.current[layer] ?? []).filter((item) => item.id !== id), comment] }
    const left = current[layer].filter((item) => item.id !== id)
    putComments(Object.fromEntries(Object.entries({ ...current, [layer]: left }).filter(([, list]) => list.length > 0)))
    editor.current?.unmarkComment?.(layer, id)
    onDocChanged()
  }

  const reloadFromDisk = () => {
    if (window.confirm('Discard your unsaved changes and load the version on disk?')) void load()
  }

  const mode = loaded ? modeOf(loaded.document, keepAsFile) : null

  const changeView = useCallback((change: (current: DocumentView) => DocumentView) => {
    setView((current) => {
      if (!current) return current
      const next = change(current)
      if (next !== current) storeView(path, next)
      return next
    })
  }, [path])

  const storeSaved = (next: SavedView[]) => {
    setSavedViews(next)
    void window.verdandi.documents.saveViews(path, next).catch((error: unknown) => setNotice(`The views couldn’t be saved: ${errorMessage(error)}`))
  }

  /** Makes one change to the document's layers: saves first, then reloads the document with them. */
  const changeLayers = async (change: LayerChange, label: string) => {
    const handle = editor.current
    if (!handle) return
    if ('remove' in change) {
      const text = handle.getText()
      if (layerHasContent(text, layerNames.current ?? [], change.remove)) {
        if (!window.confirm(`Delete the ${change.remove} layer and everything written in it, in every section? An earlier version is kept in History.`)) return
        void window.verdandi.history.snapshot(path, text, `Before deleting the ${change.remove} layer`).catch(() => {})
      }
    }
    setLayerBusy(true)
    setLayerError(null)
    try {
      if (!(await save())) throw new Error('your edits could not be saved first')
      await window.verdandi.documents.changeLayers(path, change)
      // The view and the saved views follow a renamed or deleted layer.
      const follow = (current: DocumentView): DocumentView => (
        'rename' in change ? renameInView(current, change.rename, change.to) : 'remove' in change ? renameInView(current, change.remove, null) : current
      )
      if ('rename' in change || 'remove' in change) {
        if (view) storeView(path, follow(view))
        if (savedViews.length) storeSaved(savedViews.map((saved) => ({ ...saved, ...follow(saved) })))
      } else if ('add' in change && view) {
        // A new layer joins the first column beside the text, showing.
        storeView(path, showLayer(view, change.add.name))
      }
      setNotice(`${label}.`)
      await load()
      return true
    } catch (error) {
      setLayerError(`Couldn’t change the layers: ${errorMessage(error)}`)
      return false
    } finally {
      setLayerBusy(false)
    }
  }

  /**
   * Changes what the main file's frontmatter says: saves first, then runs `write` (given the
   * document's token) without reloading the editor, and puts what it returns in the loaded document.
   */
  const changeSettings = async <T extends { mtimeMs: number }>(
    write: (expectedMtimeMs: number | null) => Promise<T>, apply: (document: TextDocument, result: T) => TextDocument, failed: string,
    /** Where a failure is told: the open dialog, or the banner when there is none. */
    tell: (message: string) => void = setLayerError,
  ) => {
    setLayerBusy(true)
    setLayerError(null)
    try {
      if (!(await save())) throw new Error('your edits could not be saved first')
      const known = disk.current
      if (!known) return
      const run = write(known.mtimeMs).then((result) => {
        disk.current = { ...known, mtimeMs: result.mtimeMs }
        return result
      })
      // The watcher waits for this, so it finds the document as the editor knows it.
      const settled = run.then(() => true, () => false)
      inFlight.current = settled
      let result: T
      try {
        result = await run
      } finally {
        if (inFlight.current === settled) inFlight.current = null
      }
      setLoaded((previous) => previous && {
        ...previous,
        document: { ...apply(previous.document, result), mtimeMs: result.mtimeMs },
      })
      setEditingFields(null)
    } catch (error) {
      tell(`${failed}: ${errorMessage(error)}`)
    } finally {
      setLayerBusy(false)
    }
  }

  /** Changes one section's fields. */
  const changeFields = (id: string, change: FieldChange) => changeSettings(
    (expected) => window.verdandi.documents.setFields(path, id, change, expected),
    (document, result) => ({ ...document, fields: { ...document.fields, [id]: result.fields } }),
    'Couldn’t save the fields',
  )

  useLayoutEffect(() => {
    fieldsNow.current = loaded?.document.fields
    unitChange.current = (id, change) => {
      settingsQueue.current = settingsQueue.current.then(async () => {
        if (sameUnit(fieldsNow.current?.[id], change)) return
        await changeSettings(
          async (expected) => {
            const result = await window.verdandi.documents.setFields(path, id, unitFieldChange(change, dayOf(new Date())), expected)
            fieldsNow.current = { ...fieldsNow.current, [id]: result.fields }
            return result
          },
          (document, result) => ({ ...document, fields: { ...document.fields, [id]: result.fields } }),
          'Couldn’t save the mark', setNotice,
        )
      })
    }
  })
  /** Shows the units' marks, or puts them away. */
  const setTracking = (on: boolean) => {
    settingsQueue.current = settingsQueue.current.then(() => changeSettings(
      (expected) => window.verdandi.documents.setTrackUnits(path, on, expected),
      (document) => ({ ...document, trackUnits: on }),
      'Couldn’t change the unit marks', setNotice,
    ))
  }

  useLayoutEffect(() => {
    setOwn.current = (on) => {
      settingsQueue.current = settingsQueue.current.then(() => changeSettings(
        (expected) => window.verdandi.documents.setOwnWords(path, on, expected),
        (document) => ({ ...document, ownWords: on }),
        'Couldn’t change “My words only”', setNotice,
      ))
    }
  })

  /** Back on the document after a session, at the unit it was on. */
  const goToUnit = (unit: string) => window.setTimeout(() => {
    const line = splitSections(editor.current?.getText() ?? '', layerNames.current).find((section) => section.id === unit)?.line
    if (line) editor.current?.revealLine(line)
  }, 50)
  const beginSession = (unit: { key: string; name: string }, capacity: ActiveSession['capacity'], minutes: number | null) => {
    const now = new Date()
    const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
    setSession(startSession(unit.key, unit.name, `${dayOf(now)}T${time}`, sizeNow(unit.key), capacity, minutes))
    setSessionDialog(null)
  }
  const askToEnd = () => session && setSessionDialog({ end: grownBy(session, sizeNow(session.unit)) })
  const finishSession = () => {
    if (session) goToUnit(session.unit)
    setSession(null)
    setSessionDialog(null)
  }
  const keepSession = async (record: SessionRecord) => {
    void save()
    setRecords(await window.verdandi.documents.addSession(path, record))
    finishSession()
    setNotice(`Your session on “${record.unit}” is in the record.${record.next?.trim() ? ' Your line will be waiting when you come back to it.' : ''}`)
  }
  const sessionMenu = (unit: { key: string; name: string } | null): MenuItem[] => [
    ...(session ? [
      { label: `Go back to “${session.name}”`, title: 'The session you left for later', onClick: () => setSession((current) => current && resumeSession(current, sizeNow(current.unit))) },
      { label: 'End that session…', onClick: askToEnd },
    ] : [
      { label: unit ? `Start on “${unit.name}”…` : 'Start a session…', disabled: !unit, title: 'Read the draft, write without it, then compare the two', onClick: () => unit && setSessionDialog({ start: unit }) },
    ]),
    'separator',
    { label: 'Add a session on paper…', onClick: () => setSessionDialog({ record: true, unit: unit?.name ?? null, adding: true, units: unitNames() }) },
    { label: 'Session record…', onClick: () => setSessionDialog({ record: true, unit: unit?.name ?? null, adding: false, units: unitNames() }) },
  ]

  /** Locks a layer against editing, or unlocks it (`output` is the text). */
  const lockLayer = (layer: string, lock: boolean) => changeSettings(
    (expected) => window.verdandi.documents.setLocked(path, layer, lock, expected),
    (document, result) => ({ ...document, locked: result.locked }),
    `Couldn’t ${lock ? 'lock' : 'unlock'} the layer`,
  )

  /** The names of the document's units, in order. */
  const unitNames = () => {
    const sections = splitSections(editor.current?.getText() ?? '', layerNames.current).flatMap(({ id, title, level }) => (id === null || title === null ? [] : [{ key: id, title, level: levelField(loaded?.document.fields?.[id]?.level) ?? level }]))
    const units = new Set(unitKeys(sections))
    return sections.filter(({ key }) => units.has(key)).map(({ title }) => title)
  }

  const fileName = folderName(path)
  const articleDraft = draftLayer((loaded?.document.layers ?? []) as Layer[])
  const commentCount = Object.values(comments ?? {}).reduce((sum, list) => sum + list.length, 0)

  // A callout written in Obsidian with a type the document does not declare stays text; offer to make it a layer.
  const newCallout = useMemo(() => {
    const document = loaded?.document
    if (!document?.folder || !document.layers) return null
    return undeclaredCallouts(document.text, document.layers.map((layer) => layer.name)).find((name) => !keptCallouts.includes(name)) ?? null
  }, [loaded, keptCallouts])
  const keepCallout = (name: string) => {
    const next = [...keptCallouts, name]
    setKeptCallouts(next)
    writePref(`keptCallouts:${path.toLowerCase()}`, JSON.stringify(next))
  }

  if (loadError) {
    return (
      <section className="document">
        <div className="document-message">
          <h2>Couldn’t open {fileName}</h2>
          <p>{loadError}</p>
          {onClose && <button type="button" onClick={onClose}>Close</button>}
        </div>
      </section>
    )
  }

  return (
    <section className="document">
      {finding && loaded && (
        <FindBox key={finding.seed} seed={finding.seed} focusKey={finding.key} readOnly={mode === 'read' || reading}
          target={() => editor.current} onClose={() => setFinding(null)} />
      )}
      {/* The document's folder and buttons live in the title bar, its save state in the status bar, its name over its column (SectionGrid). */}
      <InChrome slot="folder">
        <span className="titlebar-folder-name" title={dirname(path)}>{folderName(dirname(path))}</span>
      </InChrome>
      <InChrome slot="status">
        <span className={`save-state save-${saveState}`} title={saveError ?? undefined}>
          {exists || saveState !== 'saved' ? SAVE_LABEL[saveState] : ''}
        </span>
      </InChrome>
      <InChrome slot="actions">
        {exists && !reading && (
          <button type="button" className="tool-button history-button" onClick={() => setHistoryOpen(true)} title="History: earlier versions of this file" aria-label="History"><History size={16} strokeWidth={1.8} aria-hidden="true" /></button>
        )}
        {loaded && view && mode !== 'convert' && !reading && !inSession && (
          <ViewControls
            view={view}
            onView={changeView}
            saved={loaded.document.folder ? savedViews : null}
            activeName={activeView}
            onApply={(saved) => {
              setActiveView(saved.name)
              // The name rides along harmlessly; a view read back from preferences drops it.
              changeView(() => ({ ...saved }))
            }}
            onSaveAs={() => setDialog('save')}
            onUpdate={(name) => storeSaved(savedViews.map((saved) => (saved.name === name ? { ...view, name } : saved)))}
            onDelete={(name) => {
              if (!window.confirm(`Delete the saved view “${name}”?`)) return
              storeSaved(savedViews.filter((saved) => saved.name !== name))
              setActiveView(null)
            }}
            onFilter={() => setDialog('filter')}
            units={loaded.document.folder ? { on: trackUnits, onToggle: () => setTracking(!trackUnits), whole: loaded.document.structure === 'whole', onArticle: () => setDialog('article') } : null}
          />
        )}
        {loaded && mode !== 'convert' && (
          <button type="button" className="tool-button read-aloud-button" aria-pressed={readingAloud}
            onClick={() => onReadAloud?.(readingAloud ? null : editorSource(editor))}
            title={readingAloud ? 'Stop reading aloud' : 'Read aloud from the selection or cursor, or the top of the screen (Ctrl+Shift+U)'} aria-label="Read aloud">
            <Volume2 size={16} strokeWidth={1.8} aria-hidden="true" />
          </button>
        )}
        {headerActions}
      </InChrome>
      {dialog === 'save' && view && (
        <SaveViewDialog
          taken={savedViews.map((saved) => saved.name)}
          onClose={() => setDialog(null)}
          onSave={(name) => {
            storeSaved([...savedViews.filter((saved) => saved.name !== name), { ...view, name }])
            setActiveView(name)
            setDialog(null)
          }}
        />
      )}
      {dialog === 'filter' && view && (
        <FilterDialog
          fields={loaded?.document.fields ?? {}}
          filter={view.filter}
          onClose={() => setDialog(null)}
          onApply={(filter) => {
            changeView((current) => ({ ...current, filter, page: null }))
            setDialog(null)
          }}
        />
      )}
      {dialog === 'article' && loaded?.document.folder && (
        <ArticleDialog
          name={fileName}
          whole={loaded.document.structure === 'whole'}
          draft={articleDraft === null ? null : { name: articleDraft, locked: locked.includes(articleDraft) }}
          busy={layerBusy}
          error={layerError}
          onStart={(lock) => void changeLayers({ article: { lock } }, `“${fileName}” is now one article, with a mark by its name${lock ? ', and its draft is locked' : ''}`)
            .then((done) => done && setDialog(null))}
          onClose={() => {
            setDialog(null)
            setLayerError(null)
          }}
        />
      )}
      {dialog === 'layers' && loaded?.document.layers && view && (
        <LayersDialog
          layers={loaded.document.layers as Layer[]}
          locked={locked}
          onLock={(layer, lock) => void lockLayer(layer, lock)}
          structure={loaded.document.structure ?? 'sections'}
          onStructure={(structure) => void changeLayers({ structure }, structure === 'whole'
            ? 'Each layer is now a text of its own, with its own headings'
            : 'The layers now share the text’s sections')}
          view={view}
          onViewChange={changeView}
          busy={layerBusy}
          error={layerError}
          onChange={(change, label) => void changeLayers(change, label)}
          onClose={() => {
            setDialog(null)
            setLayerError(null)
          }}
        />
      )}
      {editingFields && loaded?.document.fields && (
        <FieldsDialog
          section={editingFields.title}
          fields={loaded.document.fields[editingFields.id] ?? {}}
          known={fieldValues(Object.values(loaded.document.fields))}
          busy={layerBusy}
          error={layerError}
          onSave={(change) => void changeFields(editingFields.id, change)}
          onClose={() => {
            setEditingFields(null)
            setLayerError(null)
          }}
        />
      )}
      {sessionDialog && 'start' in sessionDialog && (
        <StartSessionDialog name={sessionDialog.start.name} next={nextLine(records, sessionDialog.start.name)} records={records}
          onStart={(capacity, minutes) => beginSession(sessionDialog.start, capacity, minutes)} onClose={() => setSessionDialog(null)} />
      )}
      {sessionDialog && 'end' in sessionDialog && session && (
        <EndSessionDialog session={session} size={sessionDialog.end} onEnd={keepSession} onDrop={finishSession} onClose={() => setSessionDialog(null)}
          marks={loaded?.document.fields?.[session.unit] && (
            <UnitChoices name={session.name} fields={loaded.document.fields[session.unit]} onChange={(change) => unitChange.current(session.unit, change)} />
          )} />
      )}
      {sessionDialog && 'record' in sessionDialog && (
        <SessionRecordDialog records={records} unit={sessionDialog.unit} article={loaded?.document.structure === 'whole'} adding={sessionDialog.adding} units={sessionDialog.units}
          onAdd={async (record) => setRecords(await window.verdandi.documents.addSession(path, record))}
          onRemove={async (record) => setRecords(await window.verdandi.documents.removeSession(path, record))}
          onClose={() => setSessionDialog(null)} />
      )}
      {historyOpen && (
        <HistoryDialog
          path={path}
          current={() => editor.current?.getText() ?? ''}
          onRestore={(text) => {
            setHistoryOpen(false)
            // Refused when it would change a locked layer, which the grid says.
            if (editor.current?.replaceAll(text)) setNotice('Restored an earlier version. It saves automatically; Ctrl+Z undoes it.')
          }}
          onClose={() => setHistoryOpen(false)}
        />
      )}

      {saveState === 'conflict' && (
        <div className="banner banner-warn" role="alert">
          <span>This file was changed outside Verdandi Writer while you had unsaved edits.</span>
          <button type="button" onClick={reloadFromDisk}>Load disk version</button>
          <button type="button" onClick={() => void save(true)}>Keep mine</button>
        </div>
      )}
      {saveState === 'error' && saveError && (
        <div className="banner banner-error" role="alert">
          <span>Couldn’t save: {saveError}</span>
          <button type="button" onClick={() => void save()}>Retry</button>
        </div>
      )}
      {notice && (
        <div className="banner banner-info" role="status">
          <span>{notice}</span>
          <button type="button" className="icon-button" onClick={() => setNotice(null)} aria-label="Dismiss"><X size={14} aria-hidden="true" /></button>
        </div>
      )}

      {newCallout && mode === 'edit' && (
        <div className="banner banner-info" role="status">
          <span>Some sections have <code>[!{newCallout}]</code> callouts, which this document doesn’t have as a layer, so they show as text.</span>
          <button type="button" disabled={layerBusy}
            onClick={() => void changeLayers({ add: { name: newCallout, kind: 'prose', anchored: false } }, `Added the ${newCallout} layer`)}>
            Make it a layer
          </button>
          <button type="button" onClick={() => keepCallout(newCallout)}>Keep as text</button>
        </div>
      )}
      {mode === 'read' && (
        <div className="banner banner-info" role="status">
          <span>This is an ordinary note, so it opens read-only. Make it a document to edit it in sections.</span>
          <button type="button" disabled={converting} onClick={() => void convert()}>Make this a document</button>
        </div>
      )}

      {loaded && view && mode !== 'convert' ? (
        <>
        <SelectionBar actions={() => {
          const handle = editor.current
          const place = handle?.place?.()
          if (!handle || !place) return null
          const editable = mode === 'edit' && !reading && !locked.includes(place.kind)
          return {
            text: handle.getSelection(),
            onReadAloud: onReadAloud && (() => onReadAloud(selectedTextSource(editor))),
            onAskAi,
            onDictionary,
            onComment: comments && editable ? addComment : undefined,
            canCut: editable,
          }
        }} />
        <SectionGrid
          key={loaded.generation}
          readOnly={mode === 'read'}
          ref={editor}
          path={path}
          title={fileName.replace(/\.[^.]+$/, '')}
          initialText={loaded.document.text}
          live={live || reading}
          focusMode={focusMode}
          reading={reading}
          layers={loaded.document.layers ?? null}
          locked={locked}
          onLocked={(names) => setNotice(lockedNotice(names))}
          view={shown ?? view}
          onViewChange={changeView}
          heading={(
            <div className="document-title" title={path}>
              <span className="document-name">{fileName.replace(/\.[^.]+$/, '')}</span>
              {!exists && <span className="document-new" title="Created when you start typing">new</span>}
            </div>
          )}
          fields={loaded.document.fields}
          onAddComment={mode === 'edit' && !reading ? addComment : undefined}
          onOpenComment={(layer, id) => {
            if (reading || !comments) return
            setCommentsOpen(true)
            setOpenComment({ layer, id, at: Date.now() })
          }}
          tools={comments && !reading && (
            <button type="button" className="icon-button section-head-button" aria-pressed={commentsOpen} onClick={() => setCommentsOpen((shown) => !shown)}
              onMouseDown={(event) => event.preventDefault()}
              aria-label="Comments" title={commentsOpen ? 'Close the comments' : 'Comments (Ctrl+Alt+M comments on the selected words)'}>
              <MessageSquare size={15} aria-hidden="true" />
              {commentCount > 0 && <span className="section-layers-count">{commentCount}</span>}
            </button>
          )}
          aside={commentsOpen && comments && !reading && (
            <CommentsPanel comments={comments} first={primary} locked={locked} open={openComment}
              onText={writeComment} onRemove={removeComment} onGo={(layer, id) => editor.current?.showComment?.(id, layer)}
              onAdd={mode === 'edit' ? addComment : undefined} onClose={() => setCommentsOpen(false)} />
          )}
          onManageLayers={loaded.document.folder && mode === 'edit' && !reading ? () => setDialog('layers') : undefined}
          onEditFields={loaded.document.folder && mode === 'edit' && !reading ? (id, title) => setEditingFields({ id, title }) : undefined}
          onUnit={trackUnits && mode === 'edit' ? (id, change) => unitChange.current(id, change) : undefined}
          sessions={trackUnits && mode === 'edit' ? {
            menu: sessionMenu,
            start: (key, name) => {
              // One at a time: the one left for later is ended first.
              if (session) askToEnd()
              else setSessionDialog({ start: { key, name } })
            },
            bar: inSession && (
              <SessionBar session={inSession} records={records} hasNotes={(layersNow ?? []).some((layer) => layer.name === 'notes')} hasDraft={draftLayer((layersNow ?? []) as Layer[]) !== null}
                onChange={(change) => setSession((current) => current && { ...current, ...change })}
                onLeave={() => {
                  leaveSession()
                  goToUnit(inSession.unit)
                }}
                onEnd={askToEnd} />
            ),
            sideHead: inSession?.step === 'compare' && (
              <SharedHere getText={currentText} tick={textTick} unit={inSession.unit} layers={(layersNow ?? []) as Layer[]}
                onGo={(phrase) => {
                  const text = editor.current?.getText() ?? ''
                  const start = text.indexOf(phrase, text.split('\n', Math.max(0, (splitSections(text, layerNames.current).find((section) => section.id === inSession.unit)?.line ?? 1) - 1)).join('\n').length)
                  if (start >= 0) editor.current?.focusAt(start)
                }} />
            ),
            next: (name) => {
              const line = nextLine(records, name)
              return line && <NextLine text={line} />
            },
            onLost: leaveSession,
          } : undefined}
          onDocChanged={onDocChanged}
          onSave={() => void save()}
          onBlur={() => void save()}
          onFocus={onFocus}
          onSelectWord={onSelectWord}
        />
        </>
      ) : (
        <div className="document-message">{mode === 'convert' ? 'Making it a document…' : 'Opening…'}</div>
      )}
    </section>
  )
}
