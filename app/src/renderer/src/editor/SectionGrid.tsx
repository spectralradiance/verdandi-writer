import { ChangeSet } from '@codemirror/state'
import type { EditorView, KeyBinding } from '@codemirror/view'
import { BookOpen, ChevronDown, ChevronLeft, ChevronRight, ChevronsDownUp, ChevronsUpDown, Ellipsis, Layers as LayersIcon, Lock, PanelRightClose, PanelRightOpen, PenLine, Rows3, X } from 'lucide-react'
import { type CSSProperties, type DragEvent as ReactDragEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type Ref, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react'

import { suggestEdits } from '../../../shared/diff'
import { unmarkComment } from '../../../shared/comments'
import { WHOLE_ID } from '../../../shared/layerFiles'
import { changedLocked, type Layer, layerLabel } from '../../../shared/layers'
import type { LayerNames } from '../../../shared/notes'
import { draftLayer, levelField, type UnitChange, UNIT_STATUSES, unitKeys, unitState } from '../../../shared/units'
import { besideLayer, type DocumentView, layerShown, matchesFilter, moveLayerTab, orderKinds, placeLayer } from '../../../shared/views'
import { DropdownMenu, type MenuItem } from '../menu'
import { ReadingContents } from '../ReadingContents'
import { readOnFrom } from '../speaker'
import { UnitChoices, UnitMark } from '../UnitMark'
import type { FindQuery, FindResult } from './find'
import { findMatches, type Match, type Place, queryPattern, replacementFor, replaceMatches, stepIndex } from './findAll'
import { GalleryCell } from './GalleryCell'
import { MarkdownEditor, type MarkdownEditorHandle, type WordInContext } from './MarkdownEditor'
import {
  applyChange, type CellKind, changedRun, continuedName, deleteSection, fromSectionOffset, isFolderText, joinSections, mergeIntoPrevious, moveSection, partition,
  project, type Projection, renameSection, sectionText, sectionTitle, setSectionHeading, shownLineNumbers, showsPreamble,
  splitFromLayer, splitSection, toSectionOffset,
} from './sectionModel'

/**
 * The document as rows, one per section, each showing its primary layer: the text,
 * the notes, an outline. With nothing else open the document sits in the middle.
 * A section's other layers open from the button by its name, one section at a
 * time: the document slides into the left column and the layers fill the right
 * one, a tab for each, staying in view as the document scrolls. The tab chosen
 * last opens next time (the view's `beside`). A bar stays over the left column as
 * the rows scroll: a tab for each layer, choosing the one every row shows first,
 * and (when headings in the text name the sections) the section being read, with
 * a menu to jump to another.
 *
 * The view (see shared/views.ts) also decides which sections show: some can be
 * hidden or collapsed to their name, a filter on their fields leaves others out,
 * and one section can have the page to itself, all its layers one under another.
 *
 * A section starts at a heading, or at a `<!-- section: Name -->` marker for one
 * that has a name but no heading. Each row has a menu to rename, move, merge or
 * delete its section, and to switch its name between a heading and a name only.
 *
 * Every panel is its own small editor over a projection of its section (see
 * sectionModel), and the file is the sections joined back together.
 */

interface Row {
  id: number
  /** The section's key in views and preferences: its id in a document folder, else its title. */
  key: string
  /** The section text: the file's lines for this section, joined with \n. */
  text: string
  title: string | null
  named: boolean
  heading: boolean
  cells: Record<CellKind, Projection>
}

interface RowMeta {
  id: number
  key: string
  title: string | null
  named: boolean
  /** A document folder's section whose name is a heading in exports. */
  heading: boolean
  /** The layers with something in them, one per line (compared as a whole). */
  filled: string
  /** The level of the heading the section starts with in the text, or 2. */
  level: number
}

export interface SectionGridProps {
  ref?: Ref<MarkdownEditorHandle>
  path: string
  initialText: string
  /** The document's title (its file name), shown over the left column unless `heading` is given, and above the text in reading mode. */
  title: string
  /** The document's name and save state, over the left column (else its title). */
  heading?: ReactNode
  /** A document folder's layers; null for a one-file document, whose only layer is its notes. */
  layers: readonly Layer[] | null
  /** The layers that can't be edited (`output` is the text). */
  locked?: readonly CellKind[]
  /** A change was refused, since it would have edited these locked layers. */
  onLocked?: (layers: readonly CellKind[]) => void
  /** Which layers show, and which sections. */
  view: DocumentView
  onViewChange: (change: (view: DocumentView) => DocumentView) => void
  /** Each section's fields by id (a document folder's frontmatter), for the view's filter. */
  fields?: Record<string, Record<string, unknown>>
  live: boolean
  focusMode: boolean
  /** Shows the document without letting it be edited (an ordinary note, not a Verdandi document). */
  readOnly?: boolean
  /** Reading mode: like read-only, but switched on and off while the editors stay open. */
  reading?: boolean
  onDocChanged: () => void
  onSave: () => void
  onBlur: () => void
  onFocus?: () => void
  onSelectWord?: (word: WordInContext) => void
  /** Rename, add or delete the document's layers (a document folder only). */
  onManageLayers?: () => void
  /** Opens a section's fields (a document folder's section, by its id) to edit them. */
  onEditFields?: (key: string, title: string) => void
  /** Changes a unit's status or reading mark; given only when the document tracks its units. */
  onUnit?: (key: string, change: UnitChange) => void
  /** Writing sessions; given only when the document tracks its units. */
  sessions?: {
    /** The session menu's choices, for the unit being read. */
    menu: (unit: { key: string; name: string } | null) => MenuItem[]
    start: (key: string, name: string) => void
    /** What stands over a session's page, and over the layers beside it. */
    bar: ReactNode
    sideHead: ReactNode
    /** The writer's line about what comes next in a unit, by its name. */
    next: (name: string) => ReactNode
    /** The session's unit is gone from the document. */
    onLost: () => void
  }
  /** Comments on the selection (Ctrl+Alt+M). */
  onAddComment?: () => void
  /** Words with a comment were clicked. */
  onOpenComment?: (layer: CellKind, id: string) => void
  /** More buttons for the document's bar, before its Layers button. */
  tools?: ReactNode
  /** A column on the right of everything: the comments. */
  aside?: ReactNode
}

const NONE_LOCKED: readonly CellKind[] = []
const NEW_SECTION_NAME = 'New section'
const cellKey = (id: number, kind: CellKind) => `${id}:${kind}`
/** Per-section settings are remembered by key, so they survive reopening the file. */
const titleKey = (title: string | null) => title ?? '\u0000before-first-heading'
const filledKinds = (row: Row) => (Object.keys(row.cells) as CellKind[]).filter((kind) => row.cells[kind].text.trim()).join('\n')
/** The level of the `#` heading on a section's first line, or 2. */
const headingLevel = (text: string) => /^(#{1,6})[ \t]/.exec(text)?.[1].length ?? 2
const metaOf = (row: Row): RowMeta => ({ id: row.id, key: row.key, title: row.title, named: row.named, heading: row.heading, filled: filledKinds(row), level: headingLevel(row.text) })

/** What a layer is called on screen: the text, or the layer's name. */
export function kindLabel(kind: CellKind): string {
  return layerLabel(kind)
}

function placeholderFor(kind: CellKind): string | undefined {
  // An empty section shows only its name (and takes little room) until it is clicked.
  if (kind === 'output') return undefined
  if (kind === 'notes') return 'Notes for this section…'
  return `${kindLabel(kind)} for this section…`
}

/** The document's sections; with a layer that is a text of its own there is always a place before the first, which holds it. */
function partitionWith(text: string, classify: LayerNames, alone: readonly CellKind[]) {
  const sections = partition(text, classify)
  if (alone.length === 0 || sections[0]?.title === null) return sections
  return [{ title: null, named: false, heading: false, id: null, text: '' }, ...sections]
}

/** Whether the text before the first section has a row: not for a layer that is a text of its own, which is only kept there. */
function preambleShows(sections: ReturnType<typeof partition>, rows: readonly Row[], alone: readonly CellKind[]): boolean {
  if (!showsPreamble(sections)) return false
  const first = rows[0]
  return alone.length === 0 || sections.length === 1 || Object.keys(first.cells).some((kind) => !alone.includes(kind) && first.cells[kind].text.trim() !== '')
}

let nextRowId = 1

function makeRow(
  section: { text: string; title: string | null; named: boolean; heading: boolean; id: string | null },
  kinds: readonly CellKind[], classify: LayerNames, id = nextRowId++,
): Row {
  const cells = {} as Record<CellKind, Projection>
  for (const kind of kinds) cells[kind] = project(section.text, kind, classify)
  return {
    id, key: section.id ?? titleKey(section.title), text: section.text, title: section.title, named: section.named, heading: section.heading, cells,
  }
}

export function SectionGrid({
  ref, path, initialText, title, heading, layers, locked = NONE_LOCKED, onLocked, view, onViewChange, fields, live, focusMode, readOnly: fixedReadOnly = false, reading: readingMode = false,
  onDocChanged, onSave, onBlur, onFocus, onSelectWord, onManageLayers, onEditFields, onUnit, sessions, onAddComment, onOpenComment, tools, aside,
}: SectionGridProps) {
  // What can't be edited: an ordinary note, or any document in reading mode.
  const readOnly = fixedReadOnly || readingMode
  // The layers are fixed for the grid's life: changing them reloads the document.
  const [model] = useState(() => {
    const names = layers ? layers.map((layer) => layer.name) : ['notes']
    return {
      kinds: ['output', ...names] as CellKind[], classify: (layers ? names : null) as LayerNames, names,
      gallery: layers ? layers.filter((layer) => layer.kind === 'gallery').map((layer) => layer.name) : [],
      /** Layers whose blocks stay with a section split from its text (a one-file document's notes are anchored). */
      stay: layers ? layers.filter((layer) => !layer.anchored).map((layer) => layer.name) : [],
      /** Layers not linked to the sections: each is one text, kept before the first section and shown whole. */
      alone: (layers ?? []).filter((layer) => layer.whole).map((layer) => layer.name) as readonly CellKind[],
    }
  })
  const { kinds, classify, gallery, alone } = model
  const isAlone = useCallback((kind: CellKind) => alone.includes(kind), [alone])
  // Built once; the model and the rendered rows both start from it.
  const [initial] = useState(() => {
    const sections = partitionWith(initialText, classify, alone)
    const made = sections.map((section) => makeRow(section, kinds, classify))
    return { rows: made, preamble: preambleShows(sections, made, alone) }
  })
  const rows = useRef<Row[]>(initial.rows)
  const [meta, setMeta] = useState<{ rows: RowMeta[]; preamble: boolean }>(() => ({
    rows: initial.rows.map(metaOf),
    preamble: initial.preamble,
  }))
  const [renaming, setRenaming] = useState<number | null>(null)
  const handles = useRef(new Map<string, MarkdownEditorHandle>())
  /** Work for an editor that is not mounted yet (a hidden side being shown). */
  const pending = useRef(new Map<string, (handle: MarkdownEditorHandle) => void>())
  const active = useRef<{ id: number; kind: CellKind } | null>(null)
  /** The section and layer whose sentence is highlighted while reading aloud. */
  const speaking = useRef<{ id: number; kind: CellKind } | null>(null)
  /** While text is set from outside, editors report edits the model already has. */
  const applying = useRef(false)
  const resyncTimer = useRef<number | undefined>(undefined)

  const primary = kinds.includes(view.primary) ? view.primary : 'output'
  const pageMode = view.page !== null
  /** The main layer is a text of its own, so it is all there is to show (a section's page shows it beside that section's other layers). */
  const aloneFirst = isAlone(primary) && !pageMode
  /** A unit's draft on its own page, with the notes beside it (the view given already has the draft first). */
  const readDraft = pageMode && view.readDraft === true && !readingMode
  /** The step of a writing session, on its unit's page. */
  const step = pageMode && !readingMode ? view.session ?? null : null
  const grid = useRef<HTMLDivElement>(null)
  const bar = useRef<HTMLDivElement>(null)
  /** The section (its row id) whose other layers are open in the right column; one at a time. */
  const [openId, setOpenId] = useState<number | null>(null)
  /** The section the right column shows: the open one, or the one closing until the column has slid shut. */
  const [panelId, setPanelId] = useState<number | null>(null)
  const openIdRef = useRef<number | null>(null)
  /** The layers this view shows, in the order of their tabs: a hidden one has no tab, beside a section or over the document. */
  const shownKinds = useMemo(
    () => orderKinds(view.layerOrder, kinds).filter((kind) => kind === primary || !view.hiddenLayers.includes(kind)),
    [kinds, primary, view.hiddenLayers, view.layerOrder],
  )
  // Beside a text of its own there is no section for the linked layers to be of.
  const sideKinds = useMemo(() => shownKinds.filter((kind) => kind !== primary && (!aloneFirst || isAlone(kind))), [shownKinds, primary, aloneFirst, isAlone])
  /** The layer showing beside the open section: the tab chosen last. */
  const beside = besideLayer(view, sideKinds)
  /** On a section's own page its other layers show one under another. */
  const pageSide = step ? (view.side ?? []).filter((kind) => kinds.includes(kind) && kind !== primary) : readDraft ? sideKinds.filter((kind) => kind === 'notes') : pageMode ? sideKinds : []
  // Each step of a session starts at the top of its page, not as far down as the last one was read.
  useLayoutEffect(() => {
    if (step) grid.current?.scrollTo({ top: 0 })
  }, [step, view.page])
  /** The key of the section at the top of the scrolled rows, for the bar. */
  const [reading, setReading] = useState<string | null>(null)


  const parent = useRef({ onDocChanged, onBlur, onFocus, onSelectWord, onViewChange, locked, onLocked, onAddComment, onOpenComment, onLost: sessions?.onLost })
  useLayoutEffect(() => {
    parent.current = { onDocChanged, onBlur, onFocus, onSelectWord, onViewChange, locked, onLocked, onAddComment, onOpenComment, onLost: sessions?.onLost }
  })

  useEffect(() => () => window.clearTimeout(resyncTimer.current), [])

  const getText = useCallback(() => joinSections(rows.current), [])
  const rowById = (id: number) => rows.current.find((row) => row.id === id)

  /** Whether a section shows in the view at all (it may still be collapsed). */
  const inView = useCallback((row: { key: string; title: string | null }, index: number) => {
    if (aloneFirst) return index === 0
    if (index === 0 && row.title === null && !meta.preamble) return false
    if (view.page !== null) return row.key === view.page
    if (view.hidden.includes(row.key)) return false
    // Sections not saved yet have no fields to go by, and stay in view.
    if (!fields || !(row.key in fields)) return true
    return matchesFilter(fields[row.key], view.filter)
  }, [aloneFirst, meta.preamble, view.page, view.hidden, view.filter, fields])

  /**
   * Opens a section's other layers in the right column (null closes it), keeping
   * the section where it is on screen while the document's column narrows or widens.
   */
  const showLayers = useCallback((id: number | null) => {
    const element = grid.current
    const anchorId = id ?? openIdRef.current
    const anchor = anchorId === null ? null : element?.querySelector<HTMLElement>(`.section-main > .section-row[data-row="${anchorId}"]`)
    setOpenId(id)
    if (id !== null) setPanelId(id)
    openIdRef.current = id
    if (!element || !anchor) return
    const top = anchor.getBoundingClientRect().top
    const until = performance.now() + 400
    element.style.overflowAnchor = 'none'
    const hold = () => {
      element.scrollTop += anchor.getBoundingClientRect().top - top
      if (performance.now() < until) requestAnimationFrame(hold)
      else element.style.overflowAnchor = ''
    }
    requestAnimationFrame(hold)
  }, [])

  /**
   * Runs `work` on a row's editor, first making the view show it if needed: the
   * layer, the side of that section, the section itself (or the hidden preamble row).
   */
  const withCell = useCallback((from: number, kind: CellKind, work: (handle: MarkdownEditorHandle) => void) => {
    // A layer that is a text of its own is the same one whichever section it was asked for from.
    const id = isAlone(kind) ? rows.current[0]?.id ?? from : from
    const handle = handles.current.get(cellKey(id, kind))
    if (handle) {
      work(handle)
      return
    }
    pending.current.set(cellKey(id, kind), work)
    if (isAlone(kind)) {
      // It opens beside the section the column is on already, or the first one.
      if (kind !== primary && view.page === null) showLayers(openIdRef.current ?? (aloneFirst ? id : rows.current.find((row) => row.title !== null)?.id ?? id))
      parent.current.onViewChange((current) => {
        const next = kind !== primary && current.page === null && current.beside !== kind ? { ...current, beside: kind } : current
        return layerShown(next, kind) ? next : { ...next, hiddenLayers: next.hiddenLayers.filter((item) => item !== kind) }
      })
      return
    }
    // The sections aren't on screen while a text of its own is: the layer asked for comes first instead.
    if (aloneFirst) {
      parent.current.onViewChange((current) => placeLayer(current, kind, { at: 'primary' }))
      // Once the sections are back, going near this one gives it its editor.
      window.setTimeout(() => document.querySelector(`.section-row[data-row="${id}"]`)?.scrollIntoView({ block: 'nearest' }), 50)
    }
    // A section far from the screen has no editor yet: bringing it near makes one.
    if (kind === primary) document.querySelector(`.section-row[data-row="${id}"]`)?.scrollIntoView({ block: 'nearest' })
    const index = rows.current.findIndex((candidate) => candidate.id === id)
    const row = rows.current[index]
    if (!row) return
    if (index === 0 && row.title === null) setMeta((current) => (current.preamble ? current : { ...current, preamble: true }))
    if (kind !== primary && view.page === null && !aloneFirst) showLayers(id)
    parent.current.onViewChange((current) => {
      let next = current
      if (kind !== primary && !aloneFirst && current.page === null && current.beside !== kind) next = { ...next, beside: kind }
      // A layer left out of the view comes back to show what was asked for in it.
      if (!layerShown(next, kind)) next = { ...next, hiddenLayers: next.hiddenLayers.filter((item) => item !== kind) }
      if (next.collapsed.includes(row.key)) next = { ...next, collapsed: next.collapsed.filter((key) => key !== row.key) }
      if (next.page !== null && next.page !== row.key) next = { ...next, page: row.key }
      if (next.hidden.includes(row.key)) next = { ...next, hidden: next.hidden.filter((key) => key !== row.key) }
      if (fields && row.key in fields && !matchesFilter(fields[row.key], next.filter)) next = { ...next, filter: {} }
      return next
    })
  }, [primary, fields, view.page, showLayers, isAlone, aloneFirst])

  /**
   * Splits the text into sections again and lines the rows up with them. Rows whose
   * section is unchanged keep their editors; their text is refreshed only if the way
   * it is shown changed (a heading or block markers were typed).
   */
  const resync = useCallback((text: string, undoable = false) => {
    window.clearTimeout(resyncTimer.current)
    const sections = partitionWith(text, classify, alone)
    const before = rows.current
    const run = changedRun(before.map((row) => row.text), sections.map((section) => section.text))
    const next: Row[] = sections.map((section, index) => {
      let reused: Row | undefined
      if (index < run.start) reused = before[index]
      else if (index >= run.endAfter) reused = before[index - run.endAfter + run.endBefore]
      else if (index < run.endBefore) reused = before[index]
      return makeRow(section, kinds, classify, reused?.id)
    })
    applying.current = true
    try {
      for (const row of next) {
        for (const kind of kinds) {
          const handle = handles.current.get(cellKey(row.id, kind))
          if (!handle || handle.getText() === row.cells[kind].text) continue
          if (undoable) handle.replaceAll(row.cells[kind].text)
          else handle.sync(row.cells[kind].text)
        }
      }
    } finally {
      applying.current = false
    }
    rows.current = next
    const changed = next.length !== before.length
      || next.some((row, index) => row.id !== before[index].id || row.key !== before[index].key || row.title !== before[index].title
        || row.named !== before[index].named || row.heading !== before[index].heading || filledKinds(row) !== filledKinds(before[index]) || headingLevel(row.text) !== headingLevel(before[index].text))
    const preamble = preambleShows(sections, next, alone)
    setMeta((current) => (changed || current.preamble !== preamble ? { rows: next.map(metaOf), preamble } : current))
  }, [kinds, classify, alone])

  const scheduleResync = useCallback(() => {
    window.clearTimeout(resyncTimer.current)
    resyncTimer.current = window.setTimeout(() => resync(getText()), 0)
  }, [resync, getText])

  /** Whether turning the document into `next` would edit a locked layer; says so when it would. */
  const refused = useCallback((next: string | null) => {
    if (next === null) return false
    const changed = changedLocked(getText(), next, classify ?? null, parent.current.locked)
    if (changed.length > 0) parent.current.onLocked?.(changed)
    return changed.length > 0
  }, [getText, classify])

  /** Applies a section operation's result to the whole document, unless it would edit a locked layer. */
  const applyText = useCallback((next: string | null, undoable = false) => {
    if (next === null || next === getText() || refused(next)) return false
    resync(next, undoable)
    parent.current.onDocChanged()
    return true
  }, [getText, resync, refused])

  const onCellChanges = useCallback((id: number, kind: CellKind, changes: ChangeSet, text: string) => {
    if (applying.current) {
      parent.current.onDocChanged()
      return
    }
    const row = rows.current.find((candidate) => candidate.id === id)
    if (!row) return
    row.cells[kind] = applyChange(row.cells[kind], text, changes)
    row.text = sectionText(row.cells[kind])
    // The section's other layers were projected from the old text: project them again.
    for (const otherKind of kinds) {
      if (otherKind === kind) continue
      const fresh = project(row.text, otherKind, classify)
      if (fresh.text !== row.cells[otherKind].text) handles.current.get(cellKey(id, otherKind))?.sync(fresh.text)
      row.cells[otherKind] = fresh
    }
    const filled = filledKinds(row)
    setMeta((current) => (current.rows.some((item) => item.id === id && item.filled !== filled)
      ? { ...current, rows: current.rows.map((item) => (item.id === id ? { ...item, filled } : item)) }
      : current))
    if (kind === 'output' && row.title !== null && !row.named) {
      const heading = sectionTitle(row.text, classify)
      if (heading !== null && heading !== row.title) {
        row.title = heading
        row.key = titleKey(heading)
        setMeta((current) => ({ ...current, rows: current.rows.map((item) => (item.id === id ? { ...item, title: heading, key: titleKey(heading) } : item)) }))
      }
    }
    parent.current.onDocChanged()
  }, [kinds, classify])

  const register = useCallback((key: string, handle: MarkdownEditorHandle | null) => {
    if (!handle) {
      handles.current.delete(key)
      return
    }
    handles.current.set(key, handle)
    // An editor made while finding (scrolled near) shows the matches too.
    if (findQuery.current && findKind.current && key.endsWith(`:${findKind.current}`)) {
      window.setTimeout(() => handle.find(findQuery.current), 0)
    }
    const work = pending.current.get(key)
    if (work) {
      pending.current.delete(key)
      // The editor view is made just after its handle is attached.
      window.setTimeout(() => work(handle), 0)
    }
  }, [])

  /** The rows on screen with their primary layer open, in order. */
  const shownRows = useCallback(() => rows.current.filter((row) => handles.current.has(cellKey(row.id, primary))), [primary])

  /** Moves the cursor to the same layer of the next or previous section. */
  const moveBetweenRows = useCallback((id: number, kind: CellKind, direction: 1 | -1) => {
    if (isAlone(kind)) return false
    const list = shownRows()
    const index = list.findIndex((row) => row.id === id)
    const target = list[index + direction]
    if (!target) return false
    const handle = handles.current.get(cellKey(target.id, kind))
    if (!handle) return false
    handle.focusAt(direction === 1 ? 0 : handle.getText().length)
    return true
  }, [shownRows, isAlone])

  /**
   * The document as it would be after starting a named section at the cursor: at the
   * line the cursor (or the selection) starts on, or the next line with text if that
   * one is blank. With a selection, the new section holds just the selected lines, and
   * the text after them continues as “Name (continued)”. Null when the cursor is not
   * in the section's text, or the section would be left with only its heading.
   */
  const planSplit = useCallback((id: number, kind: CellKind = 'output'): string | null => {
    const index = rows.current.findIndex((row) => row.id === id)
    const row = rows.current[index]
    const handle = handles.current.get(cellKey(id, kind))
    // A whole document has no sections to split into.
    if (!row || !handle || row.key === WHOLE_ID || model.gallery.includes(kind) || isAlone(kind)) return null
    const text = handle.getText()
    const cursor = handle.cursor()
    const selected = handle.getSelection()
    // The cursor is at one end of the selection: the end if it was made downwards.
    const start = selected && text.slice(cursor - selected.length, cursor) === selected ? cursor - selected.length : cursor
    const end = start + selected.length
    const lines = text.split('\n')
    const lineAt = (offset: number) => text.slice(0, offset).split('\n').length - 1
    const nextText = (line: number) => {
      while (line < lines.length && lines[line].trim() === '') line += 1
      return line
    }
    const first = nextText(lineAt(start))
    if (first >= lines.length) return null
    const shown = shownLineNumbers(row.cells[kind])
    // A selection that ends at the start of a line does not take that line.
    const last = selected ? Math.max(first, lineAt(end) - (end > start && text[end - 1] === '\n' ? 1 : 0)) : lines.length - 1
    if (kind !== 'output') {
      // From a layer: those lines become a section of their own, after this one.
      return splitFromLayer(getText(), index, kind, shown[first], shown[last] + 1, NEW_SECTION_NAME, classify)
    }
    let rest: { line: number; name: string } | undefined
    if (selected) {
      const after = nextText(last + 1)
      if (after < lines.length) rest = { line: shown[after], name: continuedName(row.title) }
    }
    return splitSection(getText(), index, shown[first], NEW_SECTION_NAME, rest, classify, model.stay)
  }, [getText, classify, model, isAlone])

  /**
   * Shows the name box. Deferred, so a menu that is closing has given focus back
   * first: the box would otherwise lose focus at once, which cancels the rename.
   */
  const startRename = useCallback((id: number) => {
    window.setTimeout(() => setRenaming(id), 0)
  }, [])

  /** Starts a named section at the cursor (see `planSplit`), then asks for its name. */
  const splitAtCursor = useCallback((id: number, kind: CellKind = 'output') => {
    if (readOnly) return false
    const index = rows.current.findIndex((row) => row.id === id)
    if (!applyText(planSplit(id, kind))) return false
    const created = rows.current[index + 1]
    if (created) startRename(created.id)
    return true
  }, [applyText, planSplit, startRename, readOnly])

  const keysFor = useCallback((id: number, kind: CellKind): KeyBinding[] => {
    const atEdge = (view: EditorView, forward: boolean) => {
      const range = view.state.selection.main
      return range.empty && view.moveVertically(range, forward).head === range.head
    }
    // Ctrl+Alt+N goes round the section's layers, opening them beside it.
    // Galleries are skipped: they have no text to put the cursor in.
    // In a session, only what its step shows.
    const cycle = (step ? [primary, ...(view.side ?? [])] : [primary, ...sideKinds]).filter((candidate) => candidate === kind || !gallery.includes(candidate))
    const next = cycle[(cycle.indexOf(kind) + 1) % cycle.length] ?? primary
    return [
      { key: 'ArrowDown', run: (view) => atEdge(view, true) && moveBetweenRows(id, kind, 1) },
      { key: 'ArrowUp', run: (view) => atEdge(view, false) && moveBetweenRows(id, kind, -1) },
      {
        key: 'Mod-Alt-n',
        run: () => {
          // From a text of its own, back to the section it is open beside.
          const page = rows.current.find((row) => row.key === view.page)?.id
          withCell(isAlone(kind) ? page ?? openIdRef.current ?? id : id, next, (handle) => handle.focusAt(0))
          return true
        },
      },
      { key: 'Mod-Alt-s', run: () => splitAtCursor(id, kind) },
      {
        key: 'Mod-Alt-m',
        run: () => {
          parent.current.onAddComment?.()
          return true
        },
      },
    ]
  }, [moveBetweenRows, withCell, splitAtCursor, primary, sideKinds, gallery, step, view.side, view.page, isAlone])

  /**
   * Find (Ctrl+F) looks through one layer in every section: the layer of the box that last had the focus,
   * else the main one. Each editor highlights its own matches; the grid counts them all and steps between them.
   */
  const findQuery = useRef<FindQuery | null>(null)
  const findKind = useRef<CellKind | null>(null)
  /** The match the find box last went to. */
  const findAt = useRef<Match | null>(null)
  /** The section and layer where a match was last selected (kept when the query changes, to clear it there). */
  const findSelected = useRef<{ id: number; kind: CellKind; at: number } | null>(null)
  const NO_FIND: FindResult = { total: 0, current: 0, invalid: false }

  const findLayer = (): CellKind => {
    const current = active.current
    return current && !gallery.includes(current.kind) ? current.kind : primary
  }

  /** Each section's text in the layer (null for sections the view's filter or hidden list leaves out). */
  const findTexts = (kind: CellKind) => rows.current.map((row) => {
    if (isAlone(kind)) return row.cells[kind]?.text ?? null
    if (view.hidden.includes(row.key)) return null
    if (fields && row.key in fields && !matchesFilter(fields[row.key], view.filter)) return null
    return row.cells[kind]?.text ?? null
  })

  const findState = (): { kind: CellKind; matches: Match[]; invalid: boolean } => {
    const kind = findKind.current ?? findLayer()
    const pattern = queryPattern(findQuery.current)
    if (!(pattern instanceof RegExp)) return { kind, matches: [], invalid: pattern === 'invalid' }
    return { kind, matches: findMatches(findTexts(kind), pattern), invalid: false }
  }

  const findResultNow = (): FindResult => {
    const { matches, invalid } = findState()
    const at = findAt.current
    const current = at ? matches.findIndex((match) => match.row === at.row && match.from === at.from && match.to === at.to) + 1 : 0
    return { total: matches.length, current, invalid }
  }

  /** Highlights the query in every editor of the layer, and clears it from the others. */
  const highlightFind = () => {
    for (const row of rows.current) {
      for (const kind of kinds) {
        handles.current.get(cellKey(row.id, kind))?.find(kind === findKind.current ? findQuery.current : null)
      }
    }
  }

  /** Where to step from: the match last gone to, else the cursor in the layer, else the top of the screen. */
  const findPlace = (kind: CellKind): Place | null => {
    const at = findAt.current
    if (at) return { row: at.row, offset: at.from }
    const current = active.current
    const handle = current && current.kind === kind ? handles.current.get(cellKey(current.id, kind)) : undefined
    const index = current ? rows.current.findIndex((row) => row.id === current.id) : -1
    if (handle && index >= 0 && cellOnScreen(current!.id, kind)) return { row: index, offset: handle.selectionStart() }
    const first = rows.current.findIndex((row) => cellOnScreen(row.id, primary))
    return first >= 0 ? { row: first, offset: 0 } : null
  }

  /** Goes to a match: shows its section, selects it, and keeps the focus in the find box. */
  const goToMatch = (kind: CellKind, match: Match) => {
    // The section left behind keeps no selection: it would show as a match (and its look-alikes highlighted).
    findAt.current = match
    const row = rows.current[match.row]
    if (!row) return
    const left = findSelected.current
    if (left && (left.id !== row.id || left.kind !== kind)) handles.current.get(cellKey(left.id, left.kind))?.selectRange?.(left.at, left.at)
    findSelected.current = { id: row.id, kind, at: match.from }
    active.current = { id: row.id, kind }
    withCell(row.id, kind, (handle) => {
      handle.find(findQuery.current)
      handle.selectRange?.(match.from, match.to)
    })
  }

  const findStepAll = (direction: 1 | -1, from?: Place, strict = true): FindResult => {
    const { kind, matches, invalid } = findState()
    const index = stepIndex(matches, from ?? findPlace(kind), direction, from ? false : strict && findAt.current !== null)
    if (index < 0) return { total: 0, current: 0, invalid }
    goToMatch(kind, matches[index])
    return { total: matches.length, current: index + 1, invalid }
  }

  /** Writes new text into some sections of the layer, as one undoable change. */
  const replaceInRows = (kind: CellKind, edits: Map<number, string>) => {
    const next = rows.current.map((row, index) => {
      const text = edits.get(index)
      if (text === undefined) return row
      const cell = row.cells[kind]
      const changes = ChangeSet.of({ from: 0, to: cell.text.length, insert: text }, cell.text.length)
      return { ...row, text: sectionText(applyChange(cell, text, changes)) }
    })
    applyText(joinSections(next), true)
  }

  const activeHandle = () => {
    const current = active.current
    const found = current ? handles.current.get(cellKey(current.id, current.kind)) : undefined
    if (found) return found
    const first = shownRows()[0]
    return first ? handles.current.get(cellKey(first.id, primary)) : undefined
  }

  /** The 1-based file line each row starts on. */
  const rowStarts = () => {
    const starts: number[] = []
    let line = 1
    for (const row of rows.current) {
      starts.push(line)
      line += row.text.split('\n').length
    }
    return starts
  }

  /** The layers in the order to look for something in: what the view shows first, then the layers it leaves out (shown again if found there). */
  const searchOrder = (): CellKind[] => [
    primary, ...(beside ? [beside] : []), ...sideKinds.filter((kind) => kind !== beside), ...kinds.filter((kind) => !shownKinds.includes(kind)),
  ]

  /** Shows `next` (the whole file) as suggestions in the editors whose text it changes. */
  const proposeFile = (next: string, label: string, additive: boolean): number => {
    if (refused(next)) return 0
    const sections = partitionWith(next, classify, alone)
    const before = rows.current
    let { start, endBefore, endAfter } = changedRun(before.map((row) => row.text), sections.map((section) => section.text))
    if (start === endBefore && start === endAfter) return 0
    // New sections with nothing to replace join the row before them (or after, at the top).
    if (start === endBefore) {
      if (start > 0) start -= 1
      else {
        endBefore += 1
        endAfter += 1
      }
    }
    let count = 0
    for (let index = start; index < endBefore; index += 1) {
      const row = before[index]
      const last = index === endBefore - 1
      const target = last ? joinSections(sections.slice(index, endAfter)) : (sections[index] && index < endAfter ? sections[index].text : '')
      for (const kind of kinds) {
        const current = row.cells[kind].text
        const wanted = project(target, kind, classify).text
        // A text of its own takes no part of a section.
        if (wanted === current || (isAlone(kind) && index > 0)) continue
        count += suggestEdits(current, wanted).length
        withCell(row.id, kind, (handle) => {
          if (!additive) {
            handle.propose(wanted, label)
            return
          }
          let from = 0
          while (from < current.length && from < wanted.length && current[from] === wanted[from]) from += 1
          let end = 0
          while (end < current.length - from && end < wanted.length - from && current[current.length - 1 - end] === wanted[wanted.length - 1 - end]) end += 1
          handle.proposeRange(from, current.length - end, wanted.slice(from, wanted.length - end), label)
        })
      }
    }
    return count
  }

  /** An offset in the focused editor, as an offset in the whole file. */
  function fileOffset(inCell: (handle: MarkdownEditorHandle) => number): number {
    const current = active.current
    const handle = current ? handles.current.get(cellKey(current.id, current.kind)) : undefined
    const index = current ? rows.current.findIndex((row) => row.id === current.id) : -1
    if (!current || !handle || index < 0) return 0
    return joinSections(rows.current.slice(0, index)).length + (index > 0 ? 1 : 0) + toSectionOffset(rows.current[index].cells[current.kind], inCell(handle))
  }

  /**
   * Whether a section's layer is on screen: its row, for the main layer; for another layer,
   * whether its editor is showing (beside the open section, or under it on its page).
   */
  function cellOnScreen(id: number, kind: CellKind): boolean {
    if (kind !== primary || isAlone(kind)) return handles.current.has(cellKey(id, kind))
    const box = grid.current?.getBoundingClientRect()
    const rect = grid.current?.querySelector<HTMLElement>(`.section-main > .section-row[data-row="${id}"]`)?.getBoundingClientRect()
    return box && rect ? rect.bottom > box.top && rect.top < box.bottom : false
  }

  useImperativeHandle(ref, () => ({
    getText,
    focus: () => activeHandle()?.focus(),
    revealLine: (line) => {
      const starts = rowStarts()
      let index = starts.length - 1
      while (index > 0 && starts[index] > line) index -= 1
      const row = rows.current[index]
      if (!row) return
      const offset = line - starts[index]
      const reveal = (kind: CellKind, at: number) => withCell(row.id, kind, (handle) => handle.revealLine(at + 1))
      for (const kind of searchOrder()) {
        const at = shownLineNumbers(row.cells[kind]).indexOf(offset)
        if (at >= 0) return reveal(kind, at)
      }
      if (isAlone(primary) && row.title !== null) {
        // A section is not in a text of its own: its page if one is open, else its text.
        if (pageMode) parent.current.onViewChange((current) => ({ ...current, page: row.key }))
        else reveal('output', Math.max(0, shownLineNumbers(row.cells.output).filter((number) => number <= offset).length - 1))
        return
      }
      const before = shownLineNumbers(row.cells[primary]).filter((number) => number <= offset).length
      reveal(primary, Math.max(0, before - 1))
    },
    currentWord: () => activeHandle()?.currentWord() ?? null,
    replaceWord: (replacement) => {
      const handle = activeHandle()
      const current = active.current
      const kind = current && handles.current.get(cellKey(current.id, current.kind)) === handle ? current.kind : primary
      if (locked.includes(kind)) {
        onLocked?.([kind])
        return false
      }
      return handle?.replaceWord(replacement) ?? false
    },
    getSelection: () => activeHandle()?.getSelection() ?? '',
    replaceAll: (text) => {
      if (refused(text)) return false
      applyText(text, true)
      return true
    },
    cursorLine: () => {
      const current = active.current
      const handle = current ? handles.current.get(cellKey(current.id, current.kind)) : undefined
      const index = current ? rows.current.findIndex((row) => row.id === current.id) : -1
      if (!current || !handle || index < 0) return 1
      const row = rows.current[index]
      const offset = toSectionOffset(row.cells[current.kind], handle.cursor())
      return rowStarts()[index] + row.text.slice(0, offset).split('\n').length - 1
    },
    propose: (text, label) => proposeFile(text, label, false),
    proposeRange: (from, to, insert, label) => {
      const text = getText()
      return proposeFile(text.slice(0, from) + insert + text.slice(to), label, true)
    },
    pendingSuggestions: () => [...handles.current.values()].reduce((sum, handle) => sum + handle.pendingSuggestions(), 0),
    sync: (text) => resync(text),
    cursor: () => fileOffset((handle) => handle.cursor()),
    selectionStart: () => fileOffset((handle) => handle.selectionStart()),
    focusAt: (offset) => {
      let start = 0
      for (const row of rows.current) {
        if (offset <= start + row.text.length) {
          const inside = offset - start
          for (const kind of searchOrder()) {
            const at = fromSectionOffset(row.cells[kind], inside)
            if (at !== null) return withCell(row.id, kind, (handle) => handle.focusAt(at))
          }
          return withCell(row.id, isAlone(primary) && !pageMode && row.title !== null ? 'output' : primary, (handle) => handle.focusAt(0))
        }
        start += row.text.length + 1
      }
    },
    hasFocus: () => [...handles.current.values()].some((handle) => handle.hasFocus()),
    // Find looks through the whole document (one layer, every section); see findState.
    find: (query) => {
      const next = query && query.text ? query : null
      // The find box sends the query again before each step: the same query keeps its place.
      if (next && findQuery.current && JSON.stringify(next) === JSON.stringify(findQuery.current) && findKind.current === findLayer()) {
        return findResultNow()
      }
      findQuery.current = next
      findAt.current = null
      findKind.current = findQuery.current ? findLayer() : null
      highlightFind()
      return findQuery.current ? findResultNow() : NO_FIND
    },
    findStep: (direction) => (findQuery.current ? findStepAll(direction) : NO_FIND),
    replaceStep: (query, replacement) => {
      if (!findQuery.current) return NO_FIND
      const { kind, matches } = findState()
      if (locked.includes(kind)) {
        onLocked?.([kind])
        return findResultNow()
      }
      const at = findAt.current
      const match = at ? matches.find((item) => item.row === at.row && item.from === at.from && item.to === at.to) : undefined
      // Nothing selected yet: the first press goes to the match, the next replaces it.
      if (!match) return findStepAll(1)
      const text = rows.current[match.row].cells[kind].text
      const insert = replacementFor(text, match, query, replacement)
      findAt.current = null
      replaceInRows(kind, new Map([[match.row, text.slice(0, match.from) + insert + text.slice(match.to)]]))
      highlightFind()
      return findStepAll(1, { row: match.row, offset: match.from + insert.length })
    },
    replaceEvery: (query, replacement) => {
      if (!findQuery.current) return 0
      const { kind, matches } = findState()
      if (locked.includes(kind)) {
        onLocked?.([kind])
        return 0
      }
      const byRow = new Map<number, Match[]>()
      for (const match of matches) byRow.set(match.row, [...(byRow.get(match.row) ?? []), match])
      const edits = new Map<number, string>()
      for (const [row, list] of byRow) edits.set(row, replaceMatches(rows.current[row].cells[kind].text, list, query, replacement))
      findAt.current = null
      if (edits.size) replaceInRows(kind, edits)
      highlightFind()
      return matches.length
    },
    addComment: (id) => {
      const current = active.current
      const handle = current ? handles.current.get(cellKey(current.id, current.kind)) : undefined
      if (!current || !handle || gallery.includes(current.kind)) return { error: 'Select the words to comment on first.' }
      if (locked.includes(current.kind)) return { error: `${kindLabel(current.kind)} is locked. Unlock it in Layers to comment on it.` }
      const added = handle.addComment?.(typeof id === 'string' ? id : id(current.kind))
      return !added || 'error' in added ? added ?? { error: 'This text can’t have comments.' } : { ...added, layer: current.kind }
    },
    unmarkComment: (layer, id) => {
      const edits = new Map<number, string>()
      rows.current.forEach((row, index) => {
        const text = row.cells[layer]?.text ?? ''
        const next = unmarkComment(text, id)
        if (next !== text) edits.set(index, next)
      })
      if (edits.size) replaceInRows(layer, edits)
    },
    showComment: (id, layer = primary) => {
      const row = rows.current.find((item) => item.cells[layer]?.text.includes(`==[${id}]`))
      if (row) withCell(row.id, layer, (handle) => handle.showComment?.(id))
    },
    markSpeech: (range) => activeHandle()?.markSpeech(range),
    markSpokenWord: (word) => activeHandle()?.markSpokenWord(word),
    // Reading aloud: one layer of the sections in view (not collapsed ones), to the end. It
    // starts at the selection (or cursor) in the focused layer if that is on screen, so any
    // layer can be read, else at the section at the top of the screen in the main layer.
    speechRows: (from) => {
      const list = rows.current.filter((row, index) => inView(row, index) && (pageMode || !view.collapsed.includes(row.key)))
      const readable = (kind: CellKind) => kinds.includes(kind) && !gallery.includes(kind)
      const text = (kind: CellKind) => (isAlone(kind) ? rows.current.slice(0, 1) : list).map((row) => ({ id: row.id, text: row.cells[kind]?.text ?? '' }))
      if (from && readable(from.kind)) return { kind: from.kind, rows: text(from.kind), start: { id: from.id, offset: from.offset } }
      const current = active.current
      const handle = current ? handles.current.get(cellKey(current.id, current.kind)) : undefined
      if (current && handle && readable(current.kind) && (isAlone(current.kind) || list.some((row) => row.id === current.id)) && cellOnScreen(current.id, current.kind)) {
        const offset = handle.selectionStart()
        return { kind: current.kind, rows: text(current.kind), start: { id: current.id, offset, end: offset + handle.getSelection().length } }
      }
      const first = isAlone(primary) ? rows.current[0] : list.find((row) => cellOnScreen(row.id, primary))
      return { kind: primary, rows: text(primary), start: first ? { id: first.id, offset: 0 } : null }
    },
    place: () => {
      const current = active.current
      // The cursor's layer, unless its editor is gone (another tab was chosen since): then the main one.
      const kind = current && handles.current.has(cellKey(current.id, current.kind)) ? current.kind : primary
      const row = (isAlone(kind) ? rows.current[0] : current && rowById(current.id)) ?? rows.current.find((item) => cellOnScreen(item.id, primary)) ?? rows.current[0]
      if (!row) return null
      return {
        kind,
        title: row.title,
        ...(row.key === WHOLE_ID || isAlone(kind) ? { entire: true } : {}),
        cells: kinds.map((item) => ({ kind: item, text: row.cells[item].text })).filter((cell) => cell.text.trim()),
        whole: rows.current.filter((item) => item.cells[kind].text.trim()).map((item) => {
          const text = item.cells[kind].text
          // A heading in the text already names its section there.
          return item.title === null || item.key === WHOLE_ID || (kind === 'output' && !item.named) ? text : `## ${item.title}\n\n${text}`
        }).join('\n\n'),
      }
    },
    markSpeechIn: (place, range) => {
      const previous = speaking.current
      if (previous && (previous.id !== place?.id || previous.kind !== place.kind)) {
        handles.current.get(cellKey(previous.id, previous.kind))?.markSpeech(null)
      }
      speaking.current = place
      if (place) withCell(place.id, place.kind, (handle) => handle.markSpeech(range))
    },
    markSpokenWordIn: (place, word) => handles.current.get(cellKey(place.id, place.kind))?.markSpokenWord(word),
  }))

  const changeView = (change: (current: DocumentView) => DocumentView) => parent.current.onViewChange(change)

  // The document beside its layers column: how the width is shared, kept with the view.
  const columns = useRef<HTMLDivElement>(null)
  const sideShare = view.columns[0]?.width ?? 1
  const setSideShare = (main: number, side: number) => changeView((current) => ({
    ...current,
    primaryWidth: main,
    columns: current.columns.length > 0 ? current.columns.map((column, index) => (index === 0 ? { ...column, width: side } : column)) : current.columns,
  }))
  /** Drags the layers column's edge: the grid follows at once, and the view keeps the share when the drag ends. */
  const resizeColumns = (event: ReactPointerEvent<HTMLDivElement>) => {
    const element = columns.current
    if (event.button !== 0 || !element) return
    event.preventDefault()
    element.classList.add('resizing')
    document.body.classList.add('resizing')
    const box = element.getBoundingClientRect()
    // The side column's share of the width, from a fifth to four fifths.
    let fraction = (box.right - event.clientX) / box.width
    const shares = () => {
      const side = view.columns.length > 0 ? 1 : sideShare
      const main = Math.round((side * (1 - fraction) / fraction) * 100) / 100
      return { main, side }
    }
    const move = (moveEvent: PointerEvent) => {
      fraction = Math.min(0.8, Math.max(0.2, (box.right - moveEvent.clientX) / box.width))
      const { main, side } = shares()
      element.style.setProperty('--main-share', `${main}fr`)
      element.style.setProperty('--side-share', `${side}fr`)
    }
    // The window's events, not the handle's: pointer capture can be lost mid-drag, and the release with it.
    const stop = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', stop)
      window.removeEventListener('pointercancel', stop)
      element.classList.remove('resizing')
      document.body.classList.remove('resizing')
      const { main, side } = shares()
      element.style.removeProperty('--main-share')
      element.style.removeProperty('--side-share')
      setSideShare(main, side)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', stop)
    window.addEventListener('pointercancel', stop)
  }
  const toggleIn = (list: string[], key: string, on: boolean) => (on ? [...list.filter((item) => item !== key), key] : list.filter((item) => item !== key))

  /** The section menu for row `index` of `meta.rows`. */
  const menuFor = (index: number): MenuItem[] => {
    const rowMeta = meta.rows[index]
    const titled = rowMeta.title !== null
    const previous = meta.rows[index - 1]
    const nextRow = meta.rows[index + 1]
    const firstTitled = meta.rows[0]?.title === null ? 1 : 0
    const withText = (change: (text: string) => string | null, undoable = false) => () => applyText(change(getText()), undoable)
    // In a document folder every section is a file with a name; a heading is a setting of the file.
    const folder = isFolderText(getText(), classify)
    const asHeading = !rowMeta.named || rowMeta.heading
    const collapsed = view.collapsed.includes(rowMeta.key)
    const items: MenuItem[] = []
    if (titled) {
      items.push(
        { label: 'Rename section', onClick: () => startRename(rowMeta.id) },
        {
          label: 'Show name as a heading',
          checked: asHeading,
          title: folder
            ? 'Exports show the name as a heading. Without one, the name only labels the section here.'
            : 'A heading is part of the text (and of exports). Without one, the name only labels the section here.',
          // Not undoable in the editor: undoing there would drop the heading line and the section with it.
          onClick: withText((text) => setSectionHeading(text, index, !asHeading, classify)),
        },
        'separator',
        { label: 'Move up', disabled: index <= firstTitled, onClick: withText((text) => moveSection(text, index, -1, classify)) },
        { label: 'Move down', disabled: !nextRow, onClick: withText((text) => moveSection(text, index, 1, classify)) },
        {
          label: `Merge into ${previous?.title ? `“${previous.title}”` : 'the text above'}`,
          disabled: !previous || (previous.title === null && !meta.preamble),
          title: asHeading ? 'The heading becomes a subheading' : 'The name is removed',
          onClick: withText((text) => mergeIntoPrevious(text, index, classify)),
        },
      )
    }
    items.push({
      label: nextRow ? `Merge “${nextRow.title}” into this` : 'Merge the next section into this',
      disabled: !nextRow,
      onClick: withText((text) => mergeIntoPrevious(text, index + 1, classify)),
    })
    {
      // The split starts from the layer the cursor is in: the text, or another layer.
      const cell = active.current?.id === rowMeta.id && !gallery.includes(active.current.kind) ? active.current.kind : null
      const kind = cell ?? primary
      const possible = cell !== null && planSplit(rowMeta.id, cell) !== null
      const selection = cell !== null && (handles.current.get(cellKey(rowMeta.id, cell))?.getSelection() ?? '') !== ''
      const fromText = kind === 'output'
      const layerName = kindLabel(kind).toLowerCase()
      items.push({
        label: selection ? 'New section from the selection' : fromText ? 'New section from this paragraph' : `New section from here in the ${layerName}`,
        hint: 'Ctrl+Alt+S',
        disabled: !possible,
        title: possible
          ? fromText
            ? selection
              ? 'The selected paragraphs become a named section; the text after them continues the current section'
              : 'Starts a named section at the paragraph the cursor is in'
            : selection
              ? `The selected lines leave this section’s ${layerName} and become a new section after it, with blank text`
              : `The ${layerName} from the cursor down becomes a new section after this one, with blank text`
          : cell === null
            ? 'Put the cursor in this section’s text or one of its layers first'
            : fromText
              ? 'The section would be left with nothing but its heading: put the cursor in a later paragraph'
              : `Put the cursor on a line of the ${layerName}`,
        onClick: () => splitAtCursor(rowMeta.id, kind),
      })
    }
    items.push('separator')
    if (onUnit && !readDraft && draftLayer(layers ?? []) && units.includes(rowMeta.key)) {
      items.push({ label: 'Read the draft', title: 'The draft on a page of its own, with your notes beside it', onClick: () => changeView((current) => ({ ...current, page: rowMeta.key, readDraft: true })) })
    }
    if (sessions && !step && units.includes(rowMeta.key)) {
      items.push({ label: 'Start a writing session…', title: 'Read the draft, write without it, then compare the two', disabled: !(fields && rowMeta.key in fields), onClick: () => sessions.start(rowMeta.key, rowMeta.title ?? '') })
    }
    if (!pageMode) {
      items.push(
        { label: 'Open on its own page', title: 'This section alone, with all its layers', onClick: () => changeView((current) => ({ ...current, page: rowMeta.key })) },
        { label: collapsed ? 'Expand' : 'Collapse', onClick: () => changeView((current) => ({ ...current, collapsed: toggleIn(current.collapsed, rowMeta.key, !collapsed) })) },
        { label: 'Hide from this view', onClick: () => changeView((current) => ({ ...current, hidden: toggleIn(current.hidden, rowMeta.key, true) })) },
      )
    }
    if (onEditFields && titled) {
      const saved = fields !== undefined && rowMeta.key in fields
      items.push({
        label: 'Fields…',
        disabled: !saved,
        title: saved ? 'Status, tags and other fields, kept in the main file’s frontmatter' : 'The section isn’t saved yet: it can have fields once it saves, in a moment',
        onClick: () => onEditFields(rowMeta.key, rowMeta.title ?? ''),
      })
    }
    if (onManageLayers) items.push({ label: 'Layers…', title: 'Add, rename, delete or lock this document’s layers', onClick: onManageLayers })
    if (titled) {
      items.push('separator', {
        label: 'Delete section…',
        onClick: () => {
          const text = getText()
          const next = deleteSection(text, index, classify)
          if (refused(next)) return
          const what = model.names.length === 1 ? `its text and its ${model.names[0]}` : 'its text and all its layers'
          if (!window.confirm(`Delete “${rowMeta.title}”, ${what}? An earlier version is kept in History.`)) return
          void window.verdandi.history.snapshot(path, text, `Before deleting “${rowMeta.title}”`).catch(() => {})
          applyText(next)
        },
      })
    }
    return items
  }

  const visible = meta.rows.map((rowMeta, index) => inView(rowMeta, index))
  const shownCount = visible.filter(Boolean).length
  const pageIndex = pageMode ? meta.rows.findIndex((rowMeta) => rowMeta.key === view.page) : -1
  // A page whose section is gone (deleted, or renamed in a one-file document) goes back to all the sections.
  const lostPage = pageMode && pageIndex < 0
  useEffect(() => {
    if (!lostPage) return
    if (step) parent.current.onLost?.()
    else parent.current.onViewChange((current) => ({ ...current, page: null }))
  }, [lostPage, step])
  const titledRows = meta.rows.filter((rowMeta) => rowMeta.title !== null || meta.preamble)
  /** A section's heading level: its `level` field (a document folder's), else its heading's in the text, else 2. */
  const levelOf = (rowMeta: RowMeta) => levelField(fields?.[rowMeta.key]?.level) ?? rowMeta.level
  /** The sections that are units: with no deeper section under them. */
  const units = onUnit ? unitKeys(meta.rows.filter((rowMeta) => rowMeta.title !== null).map((rowMeta) => ({ key: rowMeta.key, level: levelOf(rowMeta) }))) : []
  /** What the page's arrows go through: the units while drafts are read, else every section. */
  const pageRows = readDraft ? titledRows.filter((rowMeta) => units.includes(rowMeta.key) || rowMeta.key === view.page) : titledRows
  const pagePosition = pageMode ? pageRows.findIndex((rowMeta) => rowMeta.key === view.page) : -1
  const goToPage = (offset: number) => {
    const target = pageRows[pagePosition + offset]
    if (!target) return
    changeView((current) => ({ ...current, page: target.key }))
    // The next draft starts at its beginning, not as far down as the last one was read.
    if (readDraft) grid.current?.scrollTo({ top: 0 })
  }
  const left = meta.rows.length - shownCount - (meta.rows[0]?.title === null && !meta.preamble ? 1 : 0)
  // Sections with a name line keep it at the top as they scroll, and it opens the list of
  // sections; a section named by a heading in its text has none, so the bar does that instead.
  const headingInText = (rowMeta: RowMeta) => rowMeta.title !== null && primary === 'output' && !rowMeta.named
  const showBar = !pageMode && meta.rows.some((rowMeta, index) => visible[index] && headingInText(rowMeta))

  // Which section is at the top, under the bar, as the rows scroll (or change).
  useEffect(() => {
    const element = grid.current
    if (!element) return
    let frame = 0
    const update = () => {
      frame = 0
      element.style.setProperty('--bar-height', `${bar.current?.offsetHeight ?? 0}px`)
      element.style.setProperty('--view-height', `${element.clientHeight}px`)
      const line = (bar.current?.getBoundingClientRect().bottom ?? element.getBoundingClientRect().top) + 4
      let found: string | null = null
      for (const row of element.querySelectorAll<HTMLElement>('.section-main > .section-row')) {
        if (row.getBoundingClientRect().top > line) break
        found = row.dataset.key ?? null
      }
      setReading(found)
    }
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update)
    }
    update()
    element.addEventListener('scroll', schedule, { passive: true })
    // Resize callbacks already come once a frame: measure at once (a frame may never come while the window is hidden).
    const observer = new ResizeObserver(() => update())
    observer.observe(element)
    return () => {
      element.removeEventListener('scroll', schedule)
      observer.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [meta.rows, pageMode, view, showBar])

  /**
   * Scrolls a section's row up to just under the bar, and keeps it there while the sections
   * near it are drawn and take their real heights (until the reader scrolls).
   */
  const scrollToSection = (key: string) => {
    const element = grid.current
    const row = element?.querySelector<HTMLElement>(`.section-main > .section-row[data-key="${CSS.escape(key)}"]`)
    if (!element || !row) return
    const place = () => {
      const offset = row.getBoundingClientRect().top - element.getBoundingClientRect().top - (bar.current?.offsetHeight ?? 0)
      if (Math.abs(offset) >= 1) element.scrollTo({ top: element.scrollTop + offset })
    }
    const until = performance.now() + 600
    const released = new AbortController()
    for (const type of ['wheel', 'pointerdown', 'keydown']) window.addEventListener(type, () => released.abort(), { signal: released.signal, passive: true })
    const hold = () => {
      if (released.signal.aborted || !row.isConnected) return
      place()
      if (performance.now() < until) requestAnimationFrame(hold)
      else released.abort()
    }
    place()
    requestAnimationFrame(hold)
  }
  const readingRow = meta.rows.find((rowMeta) => rowMeta.key === reading)
  // In reading mode the text before the first section goes by the document's name.
  const readingTitle = readingRow ? readingRow.title ?? (readingMode ? title : 'Before the first section') : title
  const jumpItems: MenuItem[] = meta.rows.flatMap((rowMeta, index): MenuItem[] => (
    visible[index] ? [{ label: rowMeta.title ?? 'Before the first section', checked: rowMeta.key === reading, onClick: () => scrollToSection(rowMeta.key) }] : []
  ))
  /** Makes `kind` the layer every section shows first; the one that was takes its place beside. */
  const choosePrimary = (kind: CellKind) => {
    const other = isAlone(kind) !== isAlone(primary)
    if (other) showLayers(null)
    // A text of its own is not a section's, so choosing it leaves the section's page.
    changeView((current) => placeLayer(other && isAlone(kind) ? { ...current, page: null } : current, kind, { at: 'primary' }))
  }
  /** Shows `kind` for the open section, and remembers it for the next one opened. */
  const chooseTab =(kind: CellKind) => changeView((current) => (current.beside === kind ? current : { ...current, beside: kind }))
  /** Moves `kind`'s tab before (or `after`) `target`'s, over the document and beside a section alike. */
  const moveTab = (kind: CellKind, target: CellKind, after: boolean) => changeView((current) => moveLayerTab(current, kinds, kind, target, after))
  /** The tab being dragged, and where it would land. */
  const dragged = useRef<CellKind | null>(null)
  const [dropAt, setDropAt] = useState<{ kind: CellKind; after: boolean } | null>(null)
  /** A layer's tab can be dragged to another place among its tabs. */
  const tabDrag = (kind: CellKind) => {
    const side = (event: ReactDragEvent<HTMLElement>) => {
      const box = event.currentTarget.getBoundingClientRect()
      return event.clientX > box.left + box.width / 2
    }
    return {
      draggable: true,
      'data-kind': kind,
      onDragStart: (event: ReactDragEvent<HTMLElement>) => {
        dragged.current = kind
        event.dataTransfer.effectAllowed = 'move'
        event.dataTransfer.setData('text/plain', kindLabel(kind))
      },
      onDragOver: (event: ReactDragEvent<HTMLElement>) => {
        if (dragged.current === null || dragged.current === kind || !sameGroup(dragged.current, kind)) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'move'
        const after = side(event)
        setDropAt((current) => (current?.kind === kind && current.after === after ? current : { kind, after }))
      },
      onDragLeave: () => setDropAt((current) => (current?.kind === kind ? null : current)),
      onDrop: (event: ReactDragEvent<HTMLElement>) => {
        event.preventDefault()
        if (dragged.current !== null && dragged.current !== kind && sameGroup(dragged.current, kind)) moveTab(dragged.current, kind, side(event))
        dragged.current = null
        setDropAt(null)
      },
      onDragEnd: () => {
        dragged.current = null
        setDropAt(null)
      },
    }
  }
  const lockedNote = (kind: CellKind) => (locked.includes(kind) ? ' · locked' : '')
  /** The tabs in their order, with the locked layers' together after the rest, behind one lock. */
  const groupTabs = (shown: readonly CellKind[], tab: (kind: CellKind) => ReactNode) => {
    const held = shown.filter((kind) => locked.includes(kind))
    return (
      <>
        {shown.filter((kind) => !locked.includes(kind)).map(tab)}
        {held.length > 0 && (
          <span className="section-tabs-locked" role="presentation">
            <Lock className="section-tab-lock" size={11} aria-hidden="true" />
            {held.map(tab)}
          </span>
        )}
      </>
    )
  }
  /** Tabs move within their group: an editable layer's can't go among the locked ones, nor the other way. */
  const sameGroup = (kind: string, other: string) => locked.includes(kind) === locked.includes(other)
  const dropClass = (kind: CellKind) => (dropAt?.kind === kind ? (dropAt.after ? ' drop-after' : ' drop-before') : '')
  /**
   * Arrow keys, Home and End move between the panel's tabs, choosing each as they go
   * (one tab stop); with Ctrl and Shift, the arrows move the tab itself.
   */
  const tabKeys = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const tabs = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
    const at = tabs.indexOf(document.activeElement as HTMLButtonElement)
    if (at < 0) return
    if (event.ctrlKey && event.shiftKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      const next = tabs[at + (event.key === 'ArrowRight' ? 1 : -1)]
      const kind = tabs[at].dataset.kind
      if (next?.dataset.kind && kind) {
        event.preventDefault()
        if (sameGroup(kind, next.dataset.kind)) moveTab(kind, next.dataset.kind, event.key === 'ArrowRight')
      }
      return
    }
    const target = event.key === 'ArrowRight' ? (at + 1) % tabs.length
      : event.key === 'ArrowLeft' ? (at - 1 + tabs.length) % tabs.length
        : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : -1
    if (target < 0) return
    event.preventDefault()
    tabs[target].focus()
    tabs[target].click()
  }
  /** The layers with something in them for a row, for its button and tabs. */
  const filledOf = (rowMeta: RowMeta) => {
    const filled = rowMeta.filled.split('\n')
    return sideKinds.filter((kind) => !isAlone(kind) && filled.includes(kind))
  }
  // Reading mode shows the text alone: no layers column, no layers beside it.
  const open = openId !== null && !pageMode && !readingMode && meta.rows.some((rowMeta) => rowMeta.id === openId)
  /** Opens the layers column on the section being read (or the first one in view), or closes it. */
  const toggleSide = () => {
    if (open) {
      showLayers(null)
      return
    }
    const target = meta.rows.find((rowMeta, index) => visible[index] && rowMeta.key === reading)
      ?? meta.rows.find((rowMeta, index) => visible[index] && rowMeta.title !== null)
      ?? meta.rows.find((_, index) => visible[index])
    if (target) showLayers(target.id)
  }
  const panelRow = meta.rows.find((rowMeta) => rowMeta.id === panelId) ?? null
  const aloneFilled = alone.filter((kind) => meta.rows[0]?.filled.split('\n').includes(kind))
  const panelFilled = panelRow ? [...filledOf(panelRow), ...aloneFilled] : []
  /** The row a layer's editor belongs to: a text of its own has one, whichever section it is shown beside. */
  const rowOf = (rowMeta: RowMeta, kind: CellKind) => (isAlone(kind) ? meta.rows[0] : rowMeta)
  /** Opens the drafts to read: at the section being read if it is a unit with no mark yet, else the first unit without one. */
  const startReading = () => {
    const unread = (key: string) => unitState(fields?.[key]).reading === null
    const target = reading !== null && units.includes(reading) && unread(reading) ? reading : units.find(unread) ?? units[0]
    if (!target) return
    changeView((current) => ({ ...current, page: target, readDraft: true }))
    grid.current?.scrollTo({ top: 0 })
  }
  /** The unit a session starts on: the one being read, else the first still to write, else the first. */
  const sessionUnit = () => {
    const saved = (key: string) => fields !== undefined && key in fields
    const here = view.page ?? reading
    const key = here !== null && units.includes(here) && saved(here) ? here : units.find((unit) => saved(unit) && unitState(fields?.[unit]).status === UNIT_STATUSES[0]) ?? units.find(saved)
    const found = meta.rows.find((rowMeta) => rowMeta.key === key)
    return found ? { key: found.key, name: found.title ?? '' } : null
  }
  /** What a unit's mark shows and changes; null for a section that isn't one, or in reading mode. */
  const unitOf = (rowMeta: RowMeta) => (onUnit && !readingMode && units.includes(rowMeta.key) ? {
    name: rowMeta.title ?? '',
    fields: fields?.[rowMeta.key],
    onChange: fields && rowMeta.key in fields ? (change: UnitChange) => onUnit(rowMeta.key, change) : null,
  } : null)
  /** A whole document that tracks its status is one unit. It has no name line, so its mark is by the document's name. */
  const whole = meta.rows[0]?.key === WHOLE_ID
  const articleUnit = whole ? unitOf(meta.rows[0]) : null
  /** Reading mode's table of contents: the sections in view (all of them when reading one on its page). */
  const contents = readingMode ? meta.rows.flatMap((rowMeta, index) => (
    (pageMode ? titledRows.includes(rowMeta) : visible[index]) && (rowMeta.title !== null || primary === 'output' || rowMeta.filled.split('\n').includes(primary))
      ? [{ key: rowMeta.key, title: rowMeta.title ?? title, level: rowMeta.title === null ? 1 : levelOf(rowMeta) }] : []
  )) : []
  const goToSection = (key: string) => {
    if (pageMode) changeView((current) => ({ ...current, page: key }))
    else scrollToSection(key)
    // Reading aloud goes along: it would scroll back to its own sentence otherwise.
    const row = meta.rows.find((rowMeta) => rowMeta.key === key)
    if (row) readOnFrom(row.id)
  }
  const cellProps = (section: RowMeta, kind: CellKind): CellProps => propsOf(rowOf(section, kind), kind)
  const propsOf = (rowMeta: RowMeta, kind: CellKind): CellProps => ({
    whole: rowMeta.key === WHOLE_ID || isAlone(kind),
    onOpenComment: (id: string) => parent.current.onOpenComment?.(kind, id),
    path,
    imageFolder: layers ? path : undefined,
    gallery,
    sectionName: isAlone(kind) ? 'the document' : rowMeta.title ?? 'the text before the first section',
    preface: rowMeta.title === null && !isAlone(kind),
    live,
    focusMode,
    readOnly: fixedReadOnly,
    reading: readingMode,
    // A draft being read is only read, locked or not.
    locked: locked.includes(kind) || (readDraft && kind === primary) || (step !== null && kind === draftLayer(layers ?? [])),
    register,
    keys: keysFor(rowMeta.id, kind),
    onChanges: (changes: ChangeSet, text: string) => onCellChanges(rowMeta.id, kind, changes, text),
    onSave,
    onFocus: () => {
      active.current = { id: rowMeta.id, kind }
      parent.current.onFocus?.()
    },
    onBlur: () => {
      scheduleResync()
      parent.current.onBlur()
    },
    onSelectWord: (word: WordInContext) => parent.current.onSelectWord?.(word),
  })

  const classes = [
    'section-grid', live ? 'section-grid-live' : '', readingMode ? 'section-grid-reading' : '', `primary-${primary === 'output' ? 'output' : 'layer'}`, pageMode && !readingMode && sideKinds.length ? '' : 'secondary-off',
    step ? `read-draft session-${step}` : readDraft ? 'read-draft' : pageMode ? 'page-mode' : '',
    // A list layer first reads as one outline of the whole document.
    layers?.find((layer) => layer.name === primary)?.kind === 'list' ? 'primary-list' : '',
  ].filter(Boolean).join(' ')

  return (
    <div className="section-frame">
    {readingMode && contents.length > 1 && <ReadingContents entries={contents} current={pageMode ? view.page : reading} onGo={goToSection} />}
    <div className={classes} ref={grid}>
      <div ref={columns} className={`section-columns${open ? ' side-open' : ''}`}
        style={{ '--main-share': `${view.primaryWidth}fr`, '--side-share': `${sideShare}fr` } as CSSProperties}
        onTransitionEnd={(event) => {
          if (event.target === event.currentTarget && !open) setPanelId(null)
        }}>
      <div className="section-main">
      <div className="section-bar" ref={bar}>
        {/* As the right column has its section's name over its tabs, this one has the document's. */}
        <div className="section-side-head section-main-head">
          <div className={`section-side-name section-main-name${articleUnit ? ' section-article-name' : ''}`}>
            {heading ?? title}
            {articleUnit && <UnitMark {...articleUnit} />}
          </div>
          {!pageMode && !readingMode && sideKinds.length > 0 && (
            <button type="button" className="icon-button section-head-button" onClick={toggleSide} aria-pressed={open}
              aria-label={open ? 'Close the layers column' : 'Open the layers column'}
              title={open ? 'Close the layers column' : whole || aloneFirst ? 'Open another layer beside this one' : 'Open the layers of the section you are reading, in a column on the right (Ctrl+Alt+N from a section)'}>
              {open ? <PanelRightClose size={15} aria-hidden="true" /> : <PanelRightOpen size={15} aria-hidden="true" />}
            </button>
          )}
          {onUnit && !pageMode && !readingMode && units.length > 0 && draftLayer(layers ?? []) && (
            <button type="button" className="icon-button section-head-button" onClick={startReading} aria-label={whole ? 'Read the draft' : 'Read the drafts'}
              title={whole ? 'The draft on a page of its own, with your notes beside it' : 'Read the drafts, one unit at a time, with your notes beside them'}>
              <BookOpen size={15} aria-hidden="true" />
            </button>
          )}
          {sessions && !step && !readingMode && units.length > 0 && (
            <DropdownMenu items={() => sessions.menu(sessionUnit())} trigger={(
              <button type="button" className="icon-button section-head-button" aria-label="Writing sessions" title="Writing sessions: start one, log one done on paper, or see the record">
                <PenLine size={15} aria-hidden="true" />
              </button>
            )} />
          )}
          {tools}
          {onManageLayers && !readOnly && (
            <button type="button" className="icon-button section-head-button" onClick={onManageLayers}
              aria-label="Manage layers" title="Layers: add, rename, delete or lock them, or hide them in this view">
              <LayersIcon size={15} aria-hidden="true" />
            </button>
          )}
        </div>
        {!readingMode && !readDraft && !step && <div className="section-side-tabs section-main-tabs" role="tablist" aria-label="Focus layer: the one each section shows first" onKeyDown={tabKeys}>
          {groupTabs(shownKinds, (kind) => (
            <button key={kind} type="button" role="tab" aria-label={locked.includes(kind) ? `${kindLabel(kind)}, locked` : undefined} className={`section-tab${dropClass(kind)}`} {...tabDrag(kind)}
              aria-selected={kind === primary} tabIndex={kind === primary ? 0 : -1}
              title={`${whole ? `Show the ${kindLabel(kind).toLowerCase()}` : isAlone(kind) ? `Show the ${kindLabel(kind).toLowerCase()}, a text of its own` : `Each section’s ${kindLabel(kind).toLowerCase()} first`}${lockedNote(kind)} · drag to reorder`}
              onClick={() => choosePrimary(kind)}>
              {kindLabel(kind)}
            </button>
          ))}
        </div>}
        {showBar && meta.rows[0]?.key !== WHOLE_ID && (
          <div className="section-bar-reading">
            {jumpItems.length > 0 ? (
              <DropdownMenu items={jumpItems} trigger={(
                <button type="button" className="section-bar-title" title="The section you are reading · choose one to go to it" aria-label={`Reading ${readingTitle}. Go to another section`}>
                  <span>{readingTitle}</span>
                  <ChevronDown size={13} aria-hidden="true" />
                </button>
              )} />
            ) : (
              <span className="section-bar-title">{readingTitle}</span>
            )}
          </div>
        )}
      </div>
      {step && pageIndex >= 0 ? sessions?.bar : pageMode && pageIndex >= 0 ? (
        <nav className="section-page-nav" aria-label="Section page">
          <button type="button" className="link-button" onClick={() => changeView((current) => ({ ...current, page: null, readDraft: false }))}
            title={whole ? 'Back to the document' : 'Back to all the sections'}>
            <Rows3 size={14} aria-hidden="true" /> {whole ? 'Back to the document' : 'All sections'}
          </button>
          <span className="section-page-count">{whole ? (readDraft ? 'Reading the draft' : '') : readDraft ? `Reading the draft · unit ${pagePosition + 1} of ${pageRows.length}` : `${pagePosition + 1} of ${titledRows.length}`}</span>
          {!whole && <><button type="button" className="icon-button" disabled={pagePosition <= 0} onClick={() => goToPage(-1)} aria-label={readDraft ? 'Previous unit' : 'Previous section'} title={readDraft ? 'Previous unit' : 'Previous section'}>
            <ChevronLeft size={15} aria-hidden="true" />
          </button>
          <button type="button" className="icon-button" disabled={pagePosition >= pageRows.length - 1} onClick={() => goToPage(1)} aria-label={readDraft ? 'Next unit' : 'Next section'} title={readDraft ? 'Next unit' : 'Next section'}>
            <ChevronRight size={15} aria-hidden="true" />
          </button></>}
        </nav>
      ) : (
        // Elsewhere the bar shows it; in reading mode the bar has no name.
        readingMode && title && <h1 className="section-doc-title">{title}</h1>
      )}
      {pageMode && !readingMode && pageIndex >= 0 && sessions?.next(meta.rows[pageIndex].title ?? '')}
      {meta.rows.map((rowMeta, index) => {
        if (!visible[index]) return null
        const key = rowMeta.key
        const collapsed = !pageMode && !aloneFirst && view.collapsed.includes(key)
        const unit = unitOf(rowMeta)
        return (
          <SectionRow
            key={rowMeta.id}
            id={rowMeta.id}
            sectionKey={key}
            whole={key === WHOLE_ID || aloneFirst}
            cellId={(kind) => rowOf(rowMeta, kind).id}
            title={rowMeta.title}
            named={rowMeta.named}
            heading={rowMeta.heading}
            primary={primary}
            side={readingMode ? [] : pageSide}
            mark={unit && <UnitMark {...unit} />}
            sideHead={step && step !== 'read' ? sessions?.sideHead : unit && readDraft && <UnitChoices {...unit} />}
            layers={pageMode || readingMode || sideKinds.length === 0 ? null : {
              open: openId === rowMeta.id,
              filled: filledOf(rowMeta),
              onToggle: () => showLayers(openId === rowMeta.id ? null : rowMeta.id),
            }}
            level={levelOf(rowMeta)}
            jump={pageMode ? null : jumpItems}
            collapsed={collapsed}
            onCollapse={pageMode ? null : (value) => changeView((current) => ({ ...current, collapsed: toggleIn(current.collapsed, key, value) }))}
            renaming={renaming === rowMeta.id}
            menu={readOnly ? null : () => menuFor(index)}
            onRename={(name) => {
              setRenaming(null)
              if (name !== null) applyText(renameSection(getText(), index, name, classify), true)
              withCell(rowMeta.id, primary, (handle) => handle.focus())
            }}
            initialText={(kind) => rowById(rowOf(rowMeta, kind).id)?.cells[kind]?.text ?? ''}
            cell={(kind) => cellProps(rowMeta, kind)}
          />
        )
      })}
      {!pageMode && !aloneFirst && left > 0 && (
        <p className="section-grid-left-out">
          {left === 1 ? 'One section is' : `${left} sections are`} not in this view.{' '}
          <button type="button" className="link-button" onClick={() => changeView((current) => ({ ...current, hidden: [], filter: {} }))}>Show all</button>
        </p>
      )}
      </div>
      {!pageMode && sideKinds.length > 0 && (
        <aside className="section-side" aria-hidden={!open} inert={!open}>
          {open && (
            <div className="section-side-resize" role="separator" aria-orientation="vertical" aria-label="Width of the layers column"
              title="Drag to change the width of the document and of its layers; double-click to share it evenly"
              onPointerDown={resizeColumns} onDoubleClick={() => setSideShare(1, 1)} />
          )}
          {panelRow && beside !== null && (
            <div className="section-side-inner">
              <div className="section-side-head">
                <span className="section-side-name" title={isAlone(beside) ? 'Not linked to the sections: it stays as you go from one to another' : panelRow.title ?? undefined}>{isAlone(beside) ? title : panelRow.title ?? 'Before the first section'}</span>
                <button type="button" className="icon-button section-side-close" onClick={() => showLayers(null)} aria-label="Close the other layers" title="Close">
                  <X size={14} aria-hidden="true" />
                </button>
              </div>
              <div className="section-side-tabs" role="tablist" aria-label={`Layers of ${panelRow.title ?? 'the text before the first section'}`} onKeyDown={tabKeys}>
                {groupTabs(sideKinds, (kind) => {
                  const filled = panelFilled.includes(kind)
                  return (
                    <button key={kind} type="button" role="tab" aria-label={locked.includes(kind) ? `${kindLabel(kind)}, locked` : undefined} className={`section-tab${filled ? '' : ' empty'}${dropClass(kind)}`} {...tabDrag(kind)}
                      aria-selected={kind === beside} tabIndex={kind === beside ? 0 : -1}
                      title={`${isAlone(kind) ? `The ${kindLabel(kind).toLowerCase()}, a text of its own` : filled ? `This section’s ${kindLabel(kind).toLowerCase()}` : `Nothing in the ${kindLabel(kind).toLowerCase()} for this section yet`}${lockedNote(kind)}`}
                      onClick={() => chooseTab(kind)}>
                      {kindLabel(kind)}
                    </button>
                  )
                })}
              </div>
              <div className="section-side-body">
                <SideCell key={cellKey(rowOf(panelRow, beside).id, beside)} id={rowOf(panelRow, beside).id} kind={beside} initialText={() => rowById(rowOf(panelRow, beside).id)?.cells[beside]?.text ?? ''} cell={(kind) => cellProps(panelRow, kind)} />
              </div>
            </div>
          )}
        </aside>
      )}
      </div>
    </div>
    {aside}
    </div>
  )
}

interface CellProps {
  /** The document is one text, not sections. */
  whole: boolean
  onOpenComment: (id: string) => void
  path: string
  /** A document folder's path, where its images are; unset for a one-file document. */
  imageFolder?: string
  /** The layers shown as a gallery of images. */
  gallery: readonly CellKind[]
  /** The section's name, for labels. */
  sectionName: string
  /** The text before the first section, which needs no prompt to write in it. */
  preface: boolean
  live: boolean
  focusMode: boolean
  /** Fixed when the editors are made (an ordinary note). */
  readOnly: boolean
  /** Reading mode, switched on and off in place. */
  reading: boolean
  /** The layer is locked, switched on and off in place. */
  locked: boolean
  register: (key: string, handle: MarkdownEditorHandle | null) => void
  keys: KeyBinding[]
  onChanges: (changes: ChangeSet, text: string) => void
  onSave: () => void
  onFocus: () => void
  onBlur: () => void
  onSelectWord: (word: WordInContext) => void
}

function Cell({ id, kind, initialText, props }: { id: number; kind: CellKind; initialText: () => string; props: CellProps }) {
  // The editor is made once with the text of the moment; later changes reach it through its handle.
  const [initial] = useState(initialText)
  const { register } = props
  const key = cellKey(id, kind)
  const attach = useCallback((handle: MarkdownEditorHandle | null) => register(key, handle), [register, key])
  const editor = (ref: (handle: MarkdownEditorHandle | null) => void, onText?: (text: string) => void) => (
    <MarkdownEditor
      ref={ref}
      variant="cell"
      path={props.path}
      imageFolder={props.imageFolder}
      initialText={initial}
      placeholder={props.reading || props.locked || props.preface ? undefined : props.whole ? `${kindLabel(kind)}…` : placeholderFor(kind)}
      live={props.live}
      focusMode={props.focusMode}
      readOnly={props.readOnly}
      reading={props.reading}
      locked={props.locked}
      extraKeys={props.keys}
      onChanges={onText ? (changes, text) => {
        props.onChanges(changes, text)
        onText(text)
      } : props.onChanges}
      onDocChanged={noop}
      onSave={props.onSave}
      onBlur={props.onBlur}
      onFocus={props.onFocus}
      onSelectWord={props.onSelectWord}
      onOpenComment={props.onOpenComment}
    />
  )
  if (props.gallery.includes(kind) && props.imageFolder) {
    return (
      <GalleryCell folder={props.imageFolder} readOnly={props.readOnly || props.reading || props.locked} initialText={initial} register={attach} editor={editor}
        label={`${kindLabel(kind)} of ${props.sectionName}`} />
    )
  }
  return editor(attach)
}

const noop = () => {}

/** An editor whose text is empty: CodeMirror draws one line holding only a <br>. */
function emptyEditor(content: Element): boolean {
  const lines = content.querySelectorAll('.cm-line')
  return lines.length === 1 && !lines[0].textContent
}

/** The open section's layer in the right column. */
function SideCell({ id, kind, initialText, cell }: { id: number; kind: CellKind; initialText: () => string; cell: (kind: CellKind) => CellProps }) {
  return <Cell id={id} kind={kind} initialText={initialText} props={cell(kind)} />
}

/** The section's name, editable in place. */
function NameInput({ initial, onDone }: { initial: string; onDone: (name: string | null) => void }) {
  const [value, setValue] = useState(initial)
  const done = useRef(false)
  const finish = (name: string | null) => {
    if (done.current) return
    done.current = true
    onDone(name)
  }
  return (
    <input
      className="section-name-input"
      autoFocus
      value={value}
      aria-label="Section name"
      onChange={(event) => setValue(event.target.value)}
      onFocus={(event) => event.target.select()}
      onKeyDown={(event) => {
        if (event.key === 'Enter') finish(value.trim() && value.trim() !== initial ? value : null)
        if (event.key === 'Escape') finish(null)
      }}
      onBlur={() => finish(value.trim() && value.trim() !== initial ? value : null)}
    />
  )
}

/** A row's button that opens its other layers in the right column. */
interface RowLayers {
  open: boolean
  /** The layers with something in them for this section. */
  filled: readonly CellKind[]
  onToggle: () => void
}

function SectionRow({
  id, cellId, sectionKey, whole, title, named, heading, primary, side, mark, sideHead, layers, collapsed, onCollapse, renaming, menu, onRename, initialText, cell, level, jump,
}: {
  id: number
  /** The row a layer's editor belongs to: this one, unless the layer is a text of its own. */
  cellId: (kind: CellKind) => number
  /** The section's key in the view, for finding its row. */
  sectionKey: string
  /** The document (or the layer shown) is one text: no name of its own, and no section buttons. */
  whole: boolean
  title: string | null
  named: boolean
  heading: boolean
  primary: CellKind
  /** On a section's own page, its other layers, one under another; else none. */
  side: readonly CellKind[]
  /** A unit's mark, by its name. */
  mark: ReactNode
  /** Over the layers beside a draft being read. */
  sideHead: ReactNode
  /** The layers button; null on a section's own page, or with no other layers. */
  layers: RowLayers | null
  /** Only the name shows. */
  collapsed: boolean
  onCollapse: ((collapsed: boolean) => void) | null
  renaming: boolean
  /** The section menu's items, or null for a document that cannot be edited. */
  menu: (() => MenuItem[]) | null
  /** The section's heading level (1 to 6): its name shows as that heading, sized as the text's headings are. */
  level: number
  /** The document's sections, to go to one from this section's name; null on a section's own page. */
  jump: MenuItem[] | null
  onRename: (name: string | null) => void
  initialText: (kind: CellKind) => string
  cell: (kind: CellKind) => CellProps
}) {
  const row = useRef<HTMLDivElement>(null)
  const primaryBody = useRef<HTMLDivElement>(null)
  const [, setMenuOpen] = useState(0)
  // Far from the screen a section shows its text plainly, and gets its editor as it comes
  // near (keeping it from then on): an editor for every section of a long document made
  // opening it, and every change to the view, take seconds.
  const [awake, setAwake] = useState(false)
  useEffect(() => {
    const element = row.current
    if (awake || !element) return
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setAwake(true)
    }, { root: element.closest('.section-grid'), rootMargin: '1500px 0px' })
    observer.observe(element)
    return () => observer.disconnect()
  }, [awake])
  const sectionName = title ?? 'Before the first section'
  /**
   * An empty section shrinks to its name (styles.css, "An empty section"); a click
   * on the name or the space under it puts the cursor in its text, which opens it for typing. Whether
   * it is empty is read from the editor itself, so text arriving any way (typing, undo, an AI draft,
   * a change on disk) opens it.
   */
  const openEmpty = (event: ReactMouseEvent) => {
    const body = primaryBody.current
    if (!body || (event.target as Element).closest('button, input, a, [role="menu"], .cm-editor')) return
    const content = body.querySelector<HTMLElement>('.cm-content')
    if (content ? !emptyEditor(content) : body.textContent?.trim()) return
    event.preventDefault()
    if (content) content.focus()
    else setAwake(true)
  }

  // How tall the primary side's text is, for the secondary side when the two are stacked.
  useLayoutEffect(() => {
    const body = primaryBody.current
    const element = row.current
    if (!body || !element) return
    const observer = new ResizeObserver(() => element.style.setProperty('--fit-height', `${body.scrollHeight}px`))
    observer.observe(body.firstElementChild ?? body)
    return () => observer.disconnect()
  }, [collapsed, awake])

  const menuButton = menu && (
    <DropdownMenu
      items={menu}
      trigger={(
        <button type="button" className="icon-button section-menu-button" aria-label={`Section menu for ${sectionName}`} title="Section menu"
          onPointerDown={() => setMenuOpen((count) => count + 1)}>
          <Ellipsis size={15} aria-hidden="true" />
        </button>
      )}
    />
  )

  const filledNames = layers?.filled.map((kind) => kindLabel(kind).toLowerCase()).join(', ')
  const layersButton = layers && (
    <button type="button" className={`icon-button section-layers-button${layers.open ? ' open' : ''}${layers.filled.length ? ' filled' : ''}`}
      onClick={layers.onToggle} aria-pressed={layers.open} aria-label={layers.open ? `Close the other layers of ${sectionName}` : `Open the other layers of ${sectionName}`}
      title={layers.open ? 'Close this section’s other layers' : `This section’s other layers, in the right column${filledNames ? ` · has ${filledNames}` : ''} (Ctrl+Alt+N)`}>
      {layers.open ? <PanelRightClose size={14} aria-hidden="true" /> : <PanelRightOpen size={14} aria-hidden="true" />}
      {layers.filled.length > 0 && <span className="section-layers-count">{layers.filled.length}</span>}
    </button>
  )

  const collapseButton = onCollapse && (
    <button type="button" className="icon-button section-collapse" onClick={() => onCollapse(!collapsed)}
      aria-expanded={!collapsed} aria-label={collapsed ? `Expand ${sectionName}` : `Collapse ${sectionName}`}
      title={collapsed ? 'Expand this section' : 'Collapse this section to its name'}>
      {collapsed ? <ChevronsUpDown size={13} aria-hidden="true" /> : <ChevronsDownUp size={13} aria-hidden="true" />}
    </button>
  )

  // A heading in the text already names the section there; otherwise the name gets a line of its own.
  const nameLine = !whole && (renaming || collapsed || primary !== 'output' || named)
  const Heading = `h${Math.min(6, Math.max(1, Math.round(level)))}` as 'h1'
  const style = { '--layer-count': Math.max(1, side.length) } as CSSProperties
  const sideShown = side.length > 0 && !collapsed
  const frame = (kind: CellKind, caption: boolean) => (
    <div className="cell-frame" key={kind}>
      {caption && (
        <div className="cell-caption">
          <span>{kindLabel(kind)}</span>
        </div>
      )}
      <div className="cell-body">
        <Cell key={kind} id={cellId(kind)} kind={kind} initialText={() => initialText(kind)} props={cell(kind)} />
      </div>
    </div>
  )

  return (
    <div
      ref={row}
      className={[
        'section-row', sideShown ? '' : 'secondary-hidden', layers?.open ? 'layers-open' : '', title === null ? 'section-preamble' : '', whole ? 'section-whole' : '',
        nameLine ? 'has-name-line' : '', collapsed ? 'collapsed' : '',
      ].filter(Boolean).join(' ')}
      onMouseDown={collapsed ? undefined : openEmpty}
      style={style}
      data-section={sectionName}
      data-row={id}
      data-key={sectionKey}
    >
      {nameLine && (
        <div className={`section-name-line${named && !heading ? ' named' : ''}`}>
          {renaming && title !== null ? (
            <NameInput initial={title} onDone={onRename} />
          ) : (
            <Heading className="section-name" title={named && !heading ? 'Section name (not a heading in the text)' : 'Section heading'}
              onDoubleClick={collapsed && onCollapse ? () => onCollapse(false) : undefined}>
              {jump && jump.length > 1 ? (
                <DropdownMenu items={jump} trigger={(
                  <button type="button" className="section-name-jump" title="Go to another section" aria-label={`${sectionName}. Go to another section`}>
                    {sectionName}
                    <ChevronDown className="section-name-chevron" size={14} aria-hidden="true" />
                  </button>
                )} />
              ) : sectionName}
            </Heading>
          )}
          {mark}
          <span className="section-buttons">
            {collapseButton}
            {layersButton}
            {menuButton}
          </span>
        </div>
      )}
      {!collapsed && (
        <div className="section-cell section-primary">
          {!nameLine && !whole && <div className="section-menu-float section-buttons">{collapseButton}{layersButton}{menuButton}</div>}
          <div className="cell-body" ref={primaryBody}>
            {awake
              ? <Cell key={primary} id={cellId(primary)} kind={primary} initialText={() => initialText(primary)} props={cell(primary)} />
              : <div className="cell-asleep">{initialText(primary)}</div>}
          </div>
        </div>
      )}
      {sideShown && (
        <div className="section-cell section-secondary">
          <div className="cell-stack">
            <div className="cell-sticky">
              {sideHead}
              {/* On a section's own page each layer has its caption. */}
              {side.map((kind) => frame(kind, true))}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
