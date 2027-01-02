import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { AiEvent } from '../../shared/ai'
import type { SavedChat } from '../../shared/chat'
import { summarize } from '../../shared/chat'
import { documentPath, movedPath } from '../../shared/paths'
import type { chatStore as ChatStore } from './chatStore'

const RIVER = 'C:\\w\\River'
const HILL = 'C:\\w\\Hill.md'

describe('chats by document', () => {
  let saved: Map<string, SavedChat>
  let prefs: Map<string, string>
  let listener: (runId: string, event: AiEvent) => void
  let store: typeof ChatStore
  let runs: string[]
  const said = () => store.snapshot().turns.filter((turn) => turn.role === 'user').map((turn) => turn.text)
  const tick = () => vi.advanceTimersByTimeAsync(5)
  const answer = async () => {
    listener(runs.at(-1)!, { type: 'text', text: 'Yes.' })
    listener(runs.at(-1)!, { type: 'done', stop_reason: 'end_turn' })
    await tick()
  }
  const ask = async (message: string) => {
    const sent = store.send(message, {}, {})
    await tick()
    await answer()
    await sent
    await vi.advanceTimersByTimeAsync(1500)
  }
  const go = async (path: string | null) => {
    store.setDocument(path)
    await tick()
  }
  /** As the window loading again: the store starts over, with what was saved. */
  const load = async () => {
    vi.resetModules()
    store = (await import('./chatStore')).chatStore
    store.subscribe(() => {})
    store.setProfile('local')
  }

  beforeEach(async () => {
    vi.useFakeTimers({ now: new Date('2026-12-27T10:00:00Z') })
    saved = new Map()
    prefs = new Map()
    runs = []
    const verdandi = {
      ai: {
        onEvent: (next: typeof listener) => { listener = next; return () => {} },
        render: async (_task: string, variables: Record<string, string>) => ({ system: '', messages: [{ role: 'user', content: variables.message }] }),
        run: async () => { runs.push(`run-${runs.length}`); return runs.at(-1)! },
        cancel: async () => {},
        keep: async () => {},
      },
      chats: {
        list: async () => [...saved.values()].map(summarize).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
        load: async (id: string) => structuredClone(saved.get(id) ?? null),
        save: async (chat: SavedChat) => { saved.set(chat.id, structuredClone({ ...chat, updatedAt: new Date().toISOString() })); return null },
        moved: async (from: string, to: string) => { for (const chat of saved.values()) if (chat.document) chat.document = movedPath(chat.document, from, to) },
        remove: async (id: string) => { saved.delete(id) },
      },
    }
    vi.stubGlobal('window', {
      verdandi,
      localStorage: { getItem: (key: string) => prefs.get(key) ?? null, setItem: (key: string, value: string) => prefs.set(key, value), removeItem: (key: string) => prefs.delete(key) },
    })
    await load()
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('come back with their document, also after a restart, without a new date', async () => {
    await go(RIVER)
    await ask('Is it deep?')
    const date = [...saved.values()][0].updatedAt
    await go(HILL)
    expect(said()).toEqual([])
    await ask('Is it high?')
    await go('C:\\w\\River\\River.md')
    expect(said()).toEqual(['Is it deep?'])
    await load()
    await go(HILL)
    expect(said()).toEqual(['Is it high?'])
    await go(RIVER)
    await vi.advanceTimersByTimeAsync(3000)
    expect([...saved.values()].find((chat) => chat.document === RIVER)?.updatedAt).toBe(date)
  })

  it('stay on a new chat when that was open, and open the newest when nothing is remembered', async () => {
    await go(RIVER)
    await ask('First?')
    store.clear()
    await ask('Second?')
    store.clear()
    await go(HILL)
    await go(RIVER)
    expect(said()).toEqual([])
    prefs.clear()
    await load()
    await go(RIVER)
    expect(said()).toEqual(['Second?'])
  })

  it('let a running reply finish before going to the next document’s', async () => {
    await go(RIVER)
    const sent = store.send('Deep?', {}, {})
    await tick()
    await go(HILL)
    expect(said()).toEqual(['Deep?'])
    await answer()
    await sent
    await vi.advanceTimersByTimeAsync(1500)
    expect(said()).toEqual([])
    expect(store.snapshot().document).toBe(HILL)
    const [chat] = saved.values()
    expect(chat).toMatchObject({ document: RIVER })
    expect(chat.turns[1]).toMatchObject({ status: 'done', parts: [{ type: 'text', text: 'Yes.' }] })
    await go(RIVER)
    expect(said()).toEqual(['Deep?'])
  })

  it('follow a renamed document', async () => {
    await go(RIVER)
    await ask('Deep?')
    const now = 'C:\\w\\Stream'
    store.moved(RIVER, now)
    await go(now)
    expect(said()).toEqual(['Deep?'])
    expect([...saved.values()][0].document).toBe(now)
  })

  it('take in an old chat with no document when it goes on there', async () => {
    const old = { id: 'aaaaaaaa-1', name: null, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z', profileId: 'local', turns: [{ role: 'user' as const, text: 'Old', parts: [] }], transcript: [] }
    saved.set(old.id, old as unknown as SavedChat)
    prefs.set('verdandi.aiChat', old.id)
    await go(RIVER)
    expect(said()).toEqual(['Old'])
    expect(store.snapshot().document).toBeNull()
    await ask('More')
    expect(saved.get(old.id)?.document).toBe(RIVER)
  })
})

describe('documentPath', () => {
  it('is the folder for a document folder’s main file, and the file for any other', () => {
    expect(documentPath('C:\\w\\River\\River.md')).toBe(RIVER)
    expect(documentPath(HILL)).toBe(HILL)
    expect(documentPath(RIVER)).toBe(RIVER)
    expect(documentPath('C:\\w\\River\\River - Notes.md')).toBe('C:\\w\\River\\River - Notes.md')
  })
})
