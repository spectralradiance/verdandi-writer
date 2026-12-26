import { useSyncExternalStore } from 'react'

import type { NotesMode, NotesPassage, NotesResults } from '../../shared/notesAsk'
import { errorMessage } from './target'

/** The last question and its answer. Kept while the app runs, so changing panels doesn't lose it; never saved. */
export interface NotesAsk {
  query: string
  mode: NotesMode
  phase: 'idle' | 'searching' | 'found' | 'reading' | 'writing' | 'done'
  results: NotesResults | null
  /** The passages the model was given, in the order it numbers them. */
  used: NotesPassage[]
  model: string | null
  answer: string
  cut: boolean
  error: string | null
}

const EMPTY: NotesAsk = { query: '', mode: 'words', phase: 'idle', results: null, used: [], model: null, answer: '', cut: false, error: null }
let ask = EMPTY
let runId = ''
const listeners = new Set<() => void>()

function set(patch: Partial<NotesAsk>): void {
  ask = { ...ask, ...patch }
  listeners.forEach((listener) => listener())
}

let listening = false
function listen(): void {
  if (listening) return
  listening = true
  window.verdandi.notes.onEvent((id, event) => {
    if (id !== runId) return
    if (event.type === 'start') {
      const found = new Map((ask.results?.passages ?? []).map((passage) => [passage.id, passage]))
      set({ model: event.model, used: event.used.map((used) => found.get(used)).filter((passage) => passage !== undefined) })
    } else if (event.type === 'text') set({ phase: 'writing', answer: ask.answer + event.text })
    else if (event.type === 'done') set({ phase: 'done', cut: event.cut })
    else set({ phase: 'done', error: event.message })
  })
}

export async function askNotes(query: string, mode: NotesMode, summarize: boolean): Promise<void> {
  listen()
  const id = crypto.randomUUID()
  runId = id
  void window.verdandi.notes.cancel()
  set({ ...EMPTY, query, mode, phase: 'searching' })
  try {
    const results = await window.verdandi.notes.search(query, mode)
    if (id !== runId) return
    const go = summarize && results.passages.length > 0
    set({ results, phase: go ? 'reading' : 'found' })
    if (go) await window.verdandi.notes.summarize(id, query, mode, results.passages.map((passage) => passage.id))
  } catch (error) {
    if (id === runId) set({ phase: 'done', error: errorMessage(error) })
  }
}

export function stopNotes(): void {
  void window.verdandi.notes.cancel()
  if (ask.phase === 'searching') {
    runId = ''
    set({ phase: 'idle' })
  }
}

export function clearNotes(): void {
  runId = ''
  void window.verdandi.notes.cancel()
  set(EMPTY)
}

export function useNotesAsk(): NotesAsk {
  return useSyncExternalStore((listener) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }, () => ask)
}
