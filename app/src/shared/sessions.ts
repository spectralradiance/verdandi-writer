// Writing sessions: one unit on a page of its own, in three steps the writer moves
// between freely (read the draft, write without it, compare the two). The session in
// progress is kept in the app's preferences, so it survives a restart; what each one
// came to is kept with the document, in `.verdandi/sessions.yaml`.
//
// Any session is a whole one. Nothing here counts days in a row, days missed, or how
// far a session fell short of anything, and nothing should.

import { parse, stringify } from 'yaml'

import { splitSections } from './document'
import type { Layer } from './layers'
import type { LayerNames } from './notes'
import { countWords } from './text'
import { draftLayer } from './units'
import type { DocumentView, ViewKind } from './views'

export const SESSIONS_FILE = 'sessions.yaml'

export const SESSION_STEPS = ['read', 'write', 'compare'] as const
export type SessionStep = (typeof SESSION_STEPS)[number]

/** How much the writer has in them today, by their own word. */
export const CAPACITIES = ['a little', 'some', 'plenty'] as const
export type Capacity = (typeof CAPACITIES)[number]

export interface UnitSize {
  words: number
  /** Lines with something on them, which is how verse is counted. */
  lines: number
}

/** The session in progress in a document. */
export interface ActiveSession {
  /** The section's id, and its name when the session started. */
  unit: string
  name: string
  step: SessionStep
  /** Whether its page is showing; a session left for later keeps its place, and its clock stops. */
  open: boolean
  /** When it started, by the clock on the wall (`2027-01-25T07:10`). */
  started: string
  /** Time with its page showing. */
  seconds: number
  /** What the text has grown by in the stretches before this one, and its size when this one began. */
  added: UnitSize
  base: UnitSize
  capacity: Capacity | null
  /** The minutes the writer has in mind; null for none. */
  minutes: number | null
  /** The notes show while writing. */
  notes: boolean
  /** The draft shows while writing, and whether the writer was asked about it. */
  draft: boolean
  asked: boolean
}

/** One session as kept in the document's record. */
export interface SessionRecord {
  /** The day (`2027-01-25`), and the time it started if known (`07:10`). */
  date: string
  time?: string
  unit: string
  minutes?: number
  /** What the unit's text grew (or shrank) by. */
  words?: number
  lines?: number
  /** Written by hand. */
  paper?: boolean
  capacity?: Capacity
  /** The writer's line about what comes next. */
  next?: string
}

const isStep = (value: unknown): value is SessionStep => (SESSION_STEPS as readonly unknown[]).includes(value)
const isCapacity = (value: unknown): value is Capacity => (CAPACITIES as readonly unknown[]).includes(value)
const finite = (value: unknown, fallback = 0) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback)

/** The size of a section's text; nothing for a section that isn't there. */
export function unitSize(text: string, names: LayerNames, unit: string): UnitSize {
  const output = splitSections(text, names).find((section) => section.id === unit)?.output ?? ''
  return { words: countWords(output), lines: output.split('\n').filter((line) => line.trim()).length }
}

export function startSession(unit: string, name: string, started: string, base: UnitSize, capacity: Capacity | null, minutes: number | null): ActiveSession {
  return { unit, name, step: 'read', open: true, started, seconds: 0, added: { words: 0, lines: 0 }, base, capacity, minutes, notes: true, draft: false, asked: false }
}

/** What the session has added to the text so far. */
export function grownBy(session: ActiveSession, now: UnitSize): UnitSize {
  if (!session.open) return session.added
  return { words: session.added.words + now.words - session.base.words, lines: session.added.lines + now.lines - session.base.lines }
}

/** Leaves the session for later: what was written between now and then isn't counted in it. */
export const pauseSession = (session: ActiveSession, now: UnitSize): ActiveSession => ({ ...session, open: false, added: grownBy(session, now) })
export const resumeSession = (session: ActiveSession, now: UnitSize): ActiveSession => ({ ...session, open: true, base: now })

/** The longest wait between two ticks of the clock that still counts: longer, the computer slept or the app was shut. */
const LONGEST_TICK = 5 * 60

export function addTime(session: ActiveSession, seconds: number): ActiveSession {
  return !session.open || seconds <= 0 || seconds > LONGEST_TICK ? session : { ...session, seconds: session.seconds + seconds }
}

/** The session as kept in preferences; null when there is none, or it can't be read. */
export function readActive(stored: string | null): ActiveSession | null {
  if (stored === null) return null
  try {
    const raw = JSON.parse(stored) as Partial<ActiveSession> | null
    if (!raw || typeof raw.unit !== 'string' || typeof raw.name !== 'string' || typeof raw.started !== 'string') return null
    const size = (value: Partial<UnitSize> | undefined): UnitSize => ({ words: finite(value?.words), lines: finite(value?.lines) })
    return {
      unit: raw.unit, name: raw.name, started: raw.started, step: isStep(raw.step) ? raw.step : 'read', open: raw.open === true,
      seconds: Math.max(0, finite(raw.seconds)), added: size(raw.added), base: size(raw.base),
      capacity: isCapacity(raw.capacity) ? raw.capacity : null, minutes: finite(raw.minutes) > 0 ? finite(raw.minutes) : null,
      notes: raw.notes !== false, draft: raw.draft === true, asked: raw.asked === true,
    }
  } catch {
    return null
  }
}

/** The view a session shows: its unit's page, with what its step needs beside it. The view itself is left as it was. */
export function sessionView(view: DocumentView, session: ActiveSession, layers: readonly Layer[]): DocumentView {
  const draft = draftLayer(layers)
  const notes: ViewKind[] = layers.some((layer) => layer.name === 'notes') ? ['notes'] : []
  const page = { ...view, page: session.unit, under: [], session: session.step }
  if (session.step === 'read' && draft) return { ...page, primary: draft, readDraft: true, side: notes }
  const beside = session.step === 'compare' || (session.step === 'write' && session.draft)
  return {
    ...page, primary: 'output', readDraft: false,
    side: [...(draft && beside ? [draft] : []), ...(session.step === 'read' || (session.step === 'write' && session.notes) ? notes : [])],
  }
}

// ---------------------------------------------------------------------------
// What to have in mind for the day

/** Where each starts from, before there are sessions to go by. */
const FIRST_MINUTES: Record<Capacity, number> = { 'a little': 20, some: 45, plenty: 75 }
const LEAST_MINUTES = 5
/** How many of the latest sessions of a kind it goes by, and the fewest that say anything. */
const RECENT = 5
const ENOUGH = 3

/**
 * Minutes to suggest for the capacity chosen. It follows the writer down, never up: when
 * the latest sessions of the same kind were shorter, so is the suggestion; when they
 * were longer, it stays where it was, since a long day is no reason to ask for another.
 */
export function suggestedMinutes(capacity: Capacity, records: readonly SessionRecord[]): number {
  const recent = records.filter((record) => record.capacity === capacity && record.minutes).slice(-RECENT).map((record) => record.minutes!)
  if (recent.length < ENOUGH) return FIRST_MINUTES[capacity]
  const middle = recent.sort((left, right) => left - right)[Math.floor((recent.length - 1) / 2)]
  return Math.min(FIRST_MINUTES[capacity], Math.max(LEAST_MINUTES, Math.round(middle / 5) * 5))
}

// ---------------------------------------------------------------------------
// The record

/** The writer's last line about what comes next in a unit; none once a later session there left none. */
export function nextLine(records: readonly SessionRecord[], unit: string): string | null {
  return records.filter((record) => record.unit === unit).at(-1)?.next ?? null
}

const DAY = /^\d{4}-\d{2}-\d{2}$/

/** A record made safe to write: what it doesn't know left out. Throws without a day and a unit. */
export function cleanRecord(value: unknown): SessionRecord {
  const raw = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>
  if (typeof raw.date !== 'string' || !DAY.test(raw.date) || typeof raw.unit !== 'string' || !raw.unit.trim()) throw new TypeError('A session needs a day and a unit.')
  const next = typeof raw.next === 'string' ? raw.next.replace(/\s+/g, ' ').trim() : ''
  const minutes = Math.round(finite(raw.minutes))
  const words = Math.round(finite(raw.words))
  const lines = Math.round(finite(raw.lines))
  return {
    date: raw.date,
    ...(typeof raw.time === 'string' && /^\d{2}:\d{2}$/.test(raw.time) ? { time: raw.time } : {}),
    unit: raw.unit.trim(),
    ...(minutes > 0 ? { minutes } : {}),
    ...(words ? { words } : {}),
    ...(lines ? { lines } : {}),
    ...(raw.paper === true ? { paper: true } : {}),
    ...(isCapacity(raw.capacity) ? { capacity: raw.capacity } : {}),
    ...(next ? { next } : {}),
  }
}

/** The file's sessions as written, for changing it without losing what this version doesn't know. Throws if it can't be read. */
export function rawSessions(text: string): unknown[] {
  if (!text.trim()) return []
  const value: unknown = parse(text)
  const list = value && typeof value === 'object' && !Array.isArray(value) ? (value as { sessions?: unknown }).sessions : undefined
  if (list === null || list === undefined) return []
  if (!Array.isArray(list)) throw new Error('its sessions are not a list')
  return list
}

/** The sessions that can be shown, oldest first as they were kept, each with its place in the file. */
export function parseSessions(text: string): (SessionRecord & { at: number })[] {
  return rawSessions(text).flatMap((value, at) => {
    try {
      return [{ ...cleanRecord(value), at }]
    } catch {
      return []
    }
  })
}

export const writeSessions = (list: readonly unknown[]): string => stringify({ sessions: list }, { lineWidth: 0 })

/** The record with a session put in by its day and time, so one logged later still falls in its place. */
export function withSession(list: readonly unknown[], record: SessionRecord): unknown[] {
  const when = (value: unknown) => {
    const { date, time } = (value ?? {}) as Partial<SessionRecord>
    return typeof date === 'string' ? `${date} ${time ?? ''}` : ''
  }
  let at = list.length
  // A session without a time goes after the others of its day.
  const own = record.time ? when(record) : `${record.date} ~`
  while (at > 0 && when(list[at - 1]) > own) at -= 1
  return [...list.slice(0, at), record, ...list.slice(at)]
}

/** `1 h 5 min`, `40 min`. */
export function timeSpent(minutes: number): string {
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return [hours ? `${hours} h` : '', rest || !hours ? `${rest} min` : ''].filter(Boolean).join(' ')
}
