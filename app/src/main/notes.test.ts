import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { answerParts, findQuote, type NotesEvent, type NotesPassage } from '../shared/notesAsk'
import { NotesIndex, passagesOf, questionWords } from './notesIndex'
import { fitPassages, isThisComputer, NotesModel } from './notesModel'
import { sensitiveReason } from './sensitive'

describe('sensitiveReason', () => {
  it('spots passwords, logins, keys and card numbers', () => {
    for (const text of [
      'bank\npassword: Example9x!', 'PW = abc123', 'wifi passcode is: 99887766', 'site\nsomeone@example.com\nExample99',
      'someone@example.com / Example99', 'username: someone\npassword: somethingplain', 'site wifi password\nexample99word\n', 'passwords\n\n\texample', 'sk-ant-abcdefghijklmnopqrstuvwxyz123456',
      'card 4111 1111 1111 1111 exp', '-----BEGIN RSA PRIVATE KEY-----',
    ]) expect(sensitiveReason(text), text).not.toBeNull()
  })

  it('leaves ordinary writing alone', () => {
    for (const text of [
      'The password to the underworld is silence.', 'Love is the key: patience.', 'the secret key: humility', 'In 1999 2000 2001 2002 and after',
      'Write to someone@example.com\nabout the garden', 'pin: the axis of the wheel', 'change password\nnew password\nre-type new password', 'he forgot the password\nand wept', 'https://example.com/4111111111111111/x',
    ]) expect(sensitiveReason(text), text).toBeNull()
  })

  it('never repeats the secret', () => {
    expect(sensitiveReason('password: Example9x!')).not.toContain('Example9x')
  })
})

describe('passagesOf', () => {
  it('keeps short paragraphs together, word for word, and starts afresh at a heading', () => {
    expect(passagesOf('# A\n\none\n\ntwo\n\n# B\nthree')).toEqual([{ line: 1, text: '# A\n\none\n\ntwo' }, { line: 7, text: '# B\nthree' }])
  })

  it('cuts a very long paragraph without losing a word, with the right lines', () => {
    const text = Array.from({ length: 400 }, (_, index) => `line ${index + 1} of it`).join('\n')
    const passages = passagesOf(text)
    expect(passages.length).toBeGreaterThan(1)
    expect(passages.map((passage) => passage.text).join('\n')).toBe(text)
    for (const { line, text: part } of passages) expect(part.startsWith(`line ${line} `)).toBe(true)
  })
})

describe('questionWords', () => {
  it('drops the words that only make it a question', () => {
    expect(questionWords('What did I say about thresholds and the moon?')).toEqual(['thresholds', 'moon'])
    expect(questionWords('what is')).toEqual(['what', 'is'])
  })
})

describe('NotesIndex', () => {
  let folder: string
  let index: NotesIndex
  const notes = () => path.join(folder, 'notes')

  beforeEach(async () => {
    folder = await mkdtemp(path.join(tmpdir(), 'verdandi-notes-'))
    await mkdir(path.join(notes(), 'deep'), { recursive: true })
    await writeFile(path.join(notes(), 'a.md'), 'The threshold is a wound in the wall.\n\nMoon over it.')
    await writeFile(path.join(notes(), 'deep', 'b.txt'), 'Crossing thresholds at night: the moon’s “own door”.')
    await writeFile(path.join(notes(), 'deep', 'copy.txt'), 'Crossing thresholds at night: the moon’s “own door”.')
    await writeFile(path.join(notes(), 'c.txt'), 'threshold account\npassword: Example9x!')
    index = new NotesIndex(path.join(folder, 'notes.db'))
    await index.sync([notes()], [])
  })
  afterEach(async () => {
    index.close()
    await rm(folder, { recursive: true, force: true })
  })

  it('finds other forms of a word, leaves out copies, and returns the text as written', () => {
    const { passages, total } = index.search('What about the threshold?', 'words', [notes()])
    expect(total).toBe(2)
    expect(passages.map((passage) => passage.text)).toContain('The threshold is a wound in the wall.\n\nMoon over it.')
  })

  it('finds an exact string whatever its quotes and case, even inside a word, and nothing looser', () => {
    const count = (query: string) => index.search(query, 'exact', [notes()]).total
    expect(count("THE MOON'S \"own door\"")).toBe(1)
    expect(count('reshold')).toBe(2)
    expect(count('wound the wall')).toBe(0)
    expect(count('%')).toBe(0)
  })

  it('stores nothing from a file with a password until it is let in', async () => {
    expect(index.counts().skipped).toMatchObject([{ path: path.join(notes(), 'c.txt'), sensitive: true }])
    expect(index.search('account', 'words', [notes()]).total).toBe(0)
    await index.sync([notes()], [path.join(notes(), 'c.txt')])
    expect(index.search('account', 'words', [notes()]).total).toBe(1)
    await index.sync([notes()], [])
    expect(index.search('account', 'words', [notes()]).total).toBe(0)
    index.close()
    expect((await readFile(path.join(folder, 'notes.db'))).includes('Example9x')).toBe(false)
    index = new NotesIndex(path.join(folder, 'notes.db'))
  })

  it('searches only the folders that are on, and forgets a folder that is removed', async () => {
    expect(index.search('moon', 'words', [path.join(notes(), 'deep')]).total).toBe(1)
    await index.sync([], [])
    expect(index.counts().files).toBe(0)
    expect(index.search('moon', 'words', [notes()]).total).toBe(0)
  })
})

describe('quotes', () => {
  const passages = ['The *threshold* is a wound,\nin the wall.', 'He said ‘the moon’ — twice.']

  it('are found whatever their line breaks, emphasis and quote marks', () => {
    expect(findQuote('threshold is a wound, in the wall', passages)).toBe(0)
    expect(findQuote("said 'the moon' - twice", passages)).toBe(1)
    expect(findQuote('The threshold … the wall.', passages)).toBe(0)
    expect(findQuote('is a wound in the wall', passages)).toBe(0)
  })

  it('are not found when a word is changed, cut or out of order', () => {
    for (const quote of ['threshold is a door', 'hreshold is a wound', 'the wall … threshold', '…']) expect(findQuote(quote, passages), quote).toBeNull()
  })

  it('are picked out of an answer with their citations', () => {
    expect(answerParts('You call it “a wound” [1], not “a door” [7].', passages)).toEqual([
      { kind: 'text', text: 'You call it ' }, { kind: 'quote', text: '“a wound”', passage: 0 }, { kind: 'text', text: ' ' },
      { kind: 'cite', text: '1', passage: 0 }, { kind: 'text', text: ', not ' }, { kind: 'quote', text: '“a door”', passage: null },
      { kind: 'text', text: ' ' }, { kind: 'cite', text: '7', passage: null }, { kind: 'text', text: '.' },
    ])
  })
})

describe('NotesModel', () => {
  const passage: NotesPassage = { id: 1, path: 'C:\\n\\a.md', line: 1, text: 'private words' }
  const run = async (url: string, show: object, stream = '') => {
    const calls: string[] = []
    const events: NotesEvent[] = []
    const fetcher = (async (input: string, init?: RequestInit) => {
      calls.push(`${input} ${String(init?.body ?? '')}`)
      return input.endsWith('/api/show') ? Response.json(show) : new Response(stream)
    }) as unknown as typeof fetch
    await new NotesModel(() => url, fetcher).summarize('qwen3:14b', 'q', false, [passage], (event) => events.push(event))
    return { calls, events }
  }

  it('sends notes only to a model running on this computer', async () => {
    for (const [url, show] of [
      ['http://192.168.1.9:11434', {}], ['https://ollama.com', {}], ['http://127.0.0.1.example.com', {}],
      ['http://127.0.0.1:11434', { remote_host: 'https://ollama.com:443' }],
    ] as const) {
      const { calls, events } = await run(url, show)
      expect(calls.some((call) => call.includes('private words')), url).toBe(false)
      expect(events.at(-1)?.type).toBe('error')
    }
    expect(isThisComputer('http://localhost:11434')).toBe(true)
  })

  it('streams the answer, and says when it was cut short', async () => {
    const { events } = await run('http://127.0.0.1:11434', { capabilities: ['completion'] },
      '{"message":{"content":"Yes"}}\n{"message":{"content":"."},"done":true,"done_reason":"length"}\n')
    expect(events).toEqual([{ type: 'start', model: 'qwen3:14b', used: [1] }, { type: 'text', text: 'Yes' }, { type: 'text', text: '.' }, { type: 'done', cut: true }])
    expect((await run('http://127.0.0.1:11434', {}, '{"message":{"content":"Yes"}}\n')).events.at(-1)?.type).toBe('error')
  })

  it('fits whole passages', () => {
    expect(fitPassages([passage, passage, passage], 30)).toHaveLength(2)
  })
})
