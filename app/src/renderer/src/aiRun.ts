import { useEffect, useRef, useState } from 'react'

import type { AiEvent, AiRunRequest } from '../../shared/ai'
import { errorMessage } from './target'

/** One AI run as a view shows it: its streamed text, where it ran, and how it ended. */
export interface AiRunView {
  id: string
  task: AiRunRequest['task']
  status: 'running' | 'done' | 'error' | 'cancelled'
  text: string
  /** Provider · model, once the run has started (with "fallback" when the first choice failed). */
  provenance: string | null
  notices: string[]
  error: string | null
  usage: { input: number | null; output: number | null } | null
}

function reduce(state: AiRunView, event: AiEvent): AiRunView {
  switch (event.type) {
    case 'start':
      return { ...state, text: '', provenance: `${event.provider_label} · ${event.model || 'default model'}${event.fallback ? ' · fallback' : ''}` }
    case 'text':
      return { ...state, text: state.text + event.text }
    case 'usage':
      return { ...state, usage: { input: event.input_tokens, output: event.output_tokens } }
    case 'done':
      return { ...state, status: 'done' }
    case 'notice':
      return { ...state, notices: [...state.notices, event.message] }
    case 'error':
      return { ...state, status: event.kind === 'cancelled' ? 'cancelled' : 'error', error: event.message }
    default:
      return state
  }
}

/**
 * Runs one AI task at a time and follows its events. A new run replaces the last;
 * a run still going when the view closes is cancelled.
 */
export function useAiRun() {
  const [run, setRun] = useState<AiRunView | null>(null)
  const current = useRef<string | null>(null)
  // Events can arrive before run() resolves with the id, so every run's events are kept until then.
  const early = useRef(new Map<string, AiEvent[]>())

  useEffect(() => {
    const stop = window.verdandi.ai.onEvent((runId, event) => {
      if (runId === current.current) {
        setRun((state) => (state && state.id === runId ? reduce(state, event) : state))
      } else {
        early.current.set(runId, [...(early.current.get(runId) ?? []), event])
      }
    })
    return () => {
      stop()
      if (current.current) void window.verdandi.ai.cancel(current.current)
    }
  }, [])

  const start = async (task: AiRunRequest['task'], variables: Record<string, string>) => {
    if (current.current) void window.verdandi.ai.cancel(current.current)
    try {
      const id = await window.verdandi.ai.run({ task, variables })
      current.current = id
      const initial: AiRunView = { id, task, status: 'running', text: '', provenance: null, notices: [], error: null, usage: null }
      setRun((early.current.get(id) ?? []).reduce(reduce, initial))
      early.current.clear()
    } catch (error) {
      current.current = null
      setRun({ id: '', task, status: 'error', text: '', provenance: null, notices: [], error: errorMessage(error), usage: null })
    }
  }

  const cancel = () => {
    if (current.current) void window.verdandi.ai.cancel(current.current)
  }

  return { run, start, cancel }
}
