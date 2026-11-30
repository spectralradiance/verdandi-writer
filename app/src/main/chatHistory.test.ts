import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { chatTitle, type ChatTurn } from '../shared/chat'
import { ChatHistory } from './chatHistory'

const turns = (message: string): ChatTurn[] => [
  { role: 'user', text: message, parts: [] },
  { role: 'assistant', text: '', parts: [{ type: 'text', text: 'A reply.' }], provenance: 'Ollama · qwen3:14b', status: 'done' },
]

describe('ChatHistory', () => {
  let directory: string
  let history: ChatHistory

  beforeEach(async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'verdandi-chats-'))
    history = new ChatHistory(directory)
  })
  afterEach(() => rm(directory, { recursive: true, force: true }))

  it('saves, lists newest first, loads and deletes chats', async () => {
    await history.save({ id: 'aaaaaaaa-1', createdAt: '2026-11-29T10:00:00Z', turns: turns('First chat'), transcript: [{ role: 'user', content: 'First chat' }] })
    await new Promise((resolve) => setTimeout(resolve, 5))
    const summary = await history.save({ id: 'bbbbbbbb-2', createdAt: '2026-11-30T10:00:00Z', turns: turns('Second chat'), transcript: [] })
    expect(summary).toMatchObject({ id: 'bbbbbbbb-2', title: 'Second chat', messages: 1, model: 'Ollama · qwen3:14b' })
    expect((await history.list()).map((chat) => chat.id)).toEqual(['bbbbbbbb-2', 'aaaaaaaa-1'])
    expect((await history.load('aaaaaaaa-1'))?.transcript).toEqual([{ role: 'user', content: 'First chat' }])
    await history.remove('aaaaaaaa-1')
    expect((await history.list()).map((chat) => chat.id)).toEqual(['bbbbbbbb-2'])
    expect(await history.load('aaaaaaaa-1')).toBeNull()
  })

  it('keeps one entry per chat however often it is saved', async () => {
    const id = 'cccccccc-3'
    await Promise.all([1, 2, 3].map((n) => history.save({ id, createdAt: '2026-11-30T10:00:00Z', turns: turns(`Message ${n}`), transcript: [] })))
    const list = await history.list()
    expect(list).toHaveLength(1)
    expect(list[0].title).toBe('Message 3')
  })

  it('does not keep a chat with no messages', async () => {
    expect(await history.save({ id: 'dddddddd-4', createdAt: '2026-11-30T10:00:00Z', turns: [], transcript: [] })).toBeNull()
    expect(await history.list()).toEqual([])
  })

  it('rebuilds the list when its index is lost', async () => {
    await history.save({ id: 'eeeeeeee-5', createdAt: '2026-11-30T10:00:00Z', turns: turns('Kept'), transcript: [] })
    await writeFile(path.join(directory, 'index.json'), 'not json')
    expect((await new ChatHistory(directory).list()).map((chat) => chat.title)).toEqual(['Kept'])
  })

  it('refuses ids that could reach outside its folder', async () => {
    await expect(history.load('../settings')).rejects.toThrow('Invalid chat id')
    await expect(history.save({ id: '..\\..\\x', createdAt: '', turns: turns('x'), transcript: [] })).rejects.toThrow('Invalid chat id')
    await expect(history.remove('ABC')).rejects.toThrow('Invalid chat id')
  })
})

describe('chatTitle', () => {
  it('uses the first message, cut at a word', () => {
    expect(chatTitle(turns('summarize\n this   book'))).toBe('summarize this book')
    expect(chatTitle(turns('How should the second chapter open, given that the first ends on the night of the flood at the mill?')))
      .toBe('How should the second chapter open, given that the first…')
    expect(chatTitle([])).toBe('New chat')
  })
})
