// Units: the pieces a long work is written in, one at a time. A unit is a section
// with no deeper section under it. Each can carry a status (how far the writing of
// it has come) and a reading mark (what to do with its draft), as ordinary fields
// under `sections` in the main file, so Obsidian and the view filters can use them.
// A document shows them only when its main file says `track-units: true`. An article
// (`structure: whole`) is one unit, with its marks at the top of the frontmatter.

import type { FieldChange, Layer } from './layers'
import type { DocumentView } from './views'

export const TRACK_UNITS_KEY = 'track-units'
/** `my-words-only: true`: the AI can’t put words into the document. */
export const OWN_WORDS_KEY = 'my-words-only'

/** How far a unit has come. The first is where every unit starts, and isn't written down. */
export const UNIT_STATUSES = ['to write', 'written', 'compared', 'done'] as const
export type UnitStatus = (typeof UNIT_STATUSES)[number]

/** What reading the draft of a unit decided. */
export const READING_MARKS = ['keep', 'reduce', 'rethink'] as const
export type ReadingMark = (typeof READING_MARKS)[number]

export type SectionFields = Record<string, unknown>

/** One change to a unit: its status, or its reading mark (null takes the mark off). */
export type UnitChange = { status: UnitStatus } | { reading: ReadingMark | null }

export interface UnitState {
  /** One of `UNIT_STATUSES`, or whatever else the field says. */
  status: string
  reading: ReadingMark | null
  /** The day it became done, as written (`2027-02-03`). */
  done: string | null
}

const word = (value: unknown) => (typeof value === 'string' ? value.trim() : '')

export function isUnitStatus(value: string): value is UnitStatus {
  return (UNIT_STATUSES as readonly string[]).includes(value)
}

/** A section's `level` field (1 to 6), if it has one. */
export function levelField(value: unknown): number | null {
  const number = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN
  return Number.isInteger(number) && number >= 1 && number <= 6 ? number : null
}

/** The keys of the sections with no deeper section under them, in order. */
export function unitKeys(sections: readonly { key: string; level: number }[]): string[] {
  return sections.filter((section, index) => !(sections[index + 1]?.level > section.level)).map((section) => section.key)
}

export function unitState(fields: SectionFields | undefined): UnitState {
  const status = word(fields?.status)
  const known = status.toLowerCase()
  const reading = word(fields?.reading).toLowerCase()
  return {
    status: isUnitStatus(known) ? known : status || UNIT_STATUSES[0],
    reading: (READING_MARKS as readonly string[]).includes(reading) ? (reading as ReadingMark) : null,
    done: word(fields?.done) || null,
  }
}

/**
 * What a change to a unit writes in its fields. The day a unit is done is kept
 * beside its status, and goes when the unit is taken up again; `today` is `2027-02-03`.
 */
export function unitFieldChange(change: UnitChange, today: string): FieldChange {
  if ('reading' in change) return change.reading ? { set: { reading: change.reading }, remove: [] } : { set: {}, remove: ['reading'] }
  if (change.status === 'done') return { set: { status: 'done', done: today }, remove: [] }
  if (change.status === UNIT_STATUSES[0]) return { set: {}, remove: ['status', 'done'] }
  return { set: { status: change.status }, remove: ['done'] }
}

/** Whether a change would leave the unit as it is (a done unit keeps its day). */
export function sameUnit(fields: SectionFields | undefined, change: UnitChange): boolean {
  const state = unitState(fields)
  return 'reading' in change ? state.reading === change.reading : state.status === change.status
}

export interface UnitProgress {
  units: number
  /** Units with a reading mark. */
  read: number
  done: number
}

export function unitProgress(keys: readonly string[], fields: Record<string, SectionFields>): UnitProgress {
  const states = keys.map((key) => unitState(fields[key]))
  return {
    units: keys.length,
    read: states.filter((state) => state.reading !== null).length,
    done: states.filter((state) => state.status === 'done').length,
  }
}

/** The layer holding the draft to read: `draft`, else the first text layer whose name starts with it. */
export function draftLayer(layers: readonly Layer[]): string | null {
  const texts = layers.filter((layer) => layer.kind === 'prose')
  return (texts.find((layer) => layer.name === 'draft') ?? texts.find((layer) => /^draft\b/.test(layer.name)))?.name ?? null
}

/**
 * The view as it is shown: while a unit's draft is being read (`readDraft`, on a
 * section's own page) the draft comes first. The view itself is left as it was, to go back to.
 */
export function shownView(view: DocumentView, layers: readonly Layer[], tracking: boolean): DocumentView {
  if (!view.readDraft) return view
  const draft = tracking && view.page !== null ? draftLayer(layers) : null
  return draft ? { ...view, primary: draft, under: view.under.filter((kind) => kind !== draft) } : { ...view, readDraft: false }
}

/** The marks an article (a whole document) keeps at the top of its main file’s frontmatter. */
const MARK_FIELDS = ['status', 'reading', 'done'] as const
export const isMarkField = (key: string) => (MARK_FIELDS as readonly string[]).includes(key)
export function markFields(values: SectionFields): SectionFields {
  return Object.fromEntries(MARK_FIELDS.flatMap((key) => (key in values ? [[key, values[key]]] : [])))
}

/** Today by the clock on the wall, as `2027-02-03`. */
export function dayOf(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}
