import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { chatTitle, type ChatTurn, nameFromReply, shortTitle, titleCase } from '../shared/chat'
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
    expect(summary).toMatchObject({ id: 'bbbbbbbb-2', title: 'Second Chat', messages: 1, model: 'Ollama · qwen3:14b' })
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

  it('keeps a chat’s name, and shortens titles listed before chats had names', async () => {
    await history.save({ id: 'ffffffff-6', name: 'Flood Night', createdAt: '2026-11-30T10:00:00Z', turns: turns('How do I end it?'), transcript: [] })
    expect((await history.list())[0].title).toBe('Flood Night')
    expect((await history.load('ffffffff-6'))?.name).toBe('Flood Night')
    await writeFile(path.join(directory, 'index.json'), JSON.stringify([{ id: 'gggggggg-7', title: 'can you check the ending of this for me, and…', updatedAt: '' }]))
    expect((await history.list())[0].title).toBe('Check the Ending of This for Me')
  })

  it('moves chats with their document, or a folder around it, and keeps their dates', async () => {
    const save = (id: string, document: string | null) => history.save({ id, document, createdAt: '2026-11-30T10:00:00Z', turns: turns('Deep?'), transcript: [] })
    await save('hhhhhhhh-8', 'C:\\w\\River')
    await save('iiiiiiii-9', 'C:\\w\\Riverside')
    await save('jjjjjjjj-0', null)
    const dates = (await history.list()).map((chat) => chat.updatedAt)
    void history.moved('c:\\w\\river', 'C:\\w\\Stream')
    const list = await history.list()
    expect(Object.fromEntries(list.map((chat) => [chat.id, chat.document]))).toEqual({ 'hhhhhhhh-8': 'C:\\w\\Stream', 'iiiiiiii-9': 'C:\\w\\Riverside', 'jjjjjjjj-0': null })
    expect(list.map((chat) => chat.updatedAt)).toEqual(dates)
    expect((await history.load('hhhhhhhh-8'))?.document).toBe('C:\\w\\Stream')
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
  it('goes by the first message, shortened and in title case, until it has a name', () => {
    expect(chatTitle(turns('summarize\n this   book'))).toBe('Summarize This Book')
    expect(chatTitle(turns('How should the second chapter open, given that the first ends on the night of the flood at the mill?')))
      .toBe('How Should the Second Chapter Open')
    expect(shortTitle('Hey, can you please tighten the opening of a.md')).toBe('Tighten the Opening of a.md')
    expect(shortTitle('tell me which of the characters in this story feels the least finished to you')).toBe('Tell Me Which of the Characters')
    expect(chatTitle(turns('anything'), 'Flood Night Opening')).toBe('Flood Night Opening')
    expect(chatTitle([])).toBe('New Chat')
  })

  it('puts a title in title case, leaving names as they are', () => {
    expect(titleCase('the end of the well-worn NASA road')).toBe('The End of the Well-Worn NASA Road')
  })

  it('reads a name from the model’s reply, and refuses what is not one', () => {
    expect(nameFromReply('<think>Hmm.</think>\n**Title:** "opening the second chapter."')).toBe('Opening the Second Chapter')
    expect(nameFromReply('')).toBeNull()
    expect(nameFromReply('Sure! The second chapter should open on the river, because the first one ends on the flood.')).toBeNull()
  })
})
