import type { SpeechEngine, UtteranceEvents } from '@norn-apps/speech'
import { beforeEach, describe, expect, it } from 'vitest'

import type { ChatTurn } from '../../../shared/chat'
import type { TurnTuning } from '../../../shared/turnDetector'
import type { Ear, EarEvents } from './ear'
import { ReplyVoice } from './replyVoice'
import { createVoiceChat, type VoiceChat } from './voiceChat'

interface Voice { lang: string }

/** A microphone, chat and voice that do what the test says. */
function setup({ canInterrupt = true, hasModel = true } = {}) {
  const ear = { on: null as EarEvents | null, tuning: null as TurnTuning | null, deaf: false, open: false, fail: null as Error | null }
  const fakeEar: Ear = {
    async open(tuning, on) {
      if (ear.fail) throw ear.fail
      Object.assign(ear, { on, tuning, open: true, deaf: false })
    },
    tune: (tuning) => void (ear.tuning = tuning),
    setDeaf: (deaf) => void (ear.deaf = deaf),
    finish: () => void (ear.open = false),
    close: () => void Object.assign(ear, { open: false, on: null }),
  }

  let state = { id: 'chat-1', turns: [] as ChatTurn[], busy: false }
  const listeners = new Set<() => void>()
  const set = (next: Partial<typeof state>) => {
    state = { ...state, ...next }
    for (const listener of listeners) listener()
  }
  const last = (change: Partial<ChatTurn>) => set({ turns: state.turns.with(-1, { ...state.turns.at(-1)!, ...change }) })
  const sent: string[] = []
  const chat = {
    subscribe: (listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener) },
    snapshot: () => state,
    // As in the app, the run ends a moment after it is asked to.
    cancel: () => void setTimeout(() => { last({ status: 'cancelled' }); set({ busy: false }) }, 1),
  }
  const send = (text: string) => {
    if (state.busy || !hasModel) return false
    sent.push(text)
    set({ busy: true, turns: [...state.turns, { role: 'user', text, parts: [] }, { role: 'assistant', text: '', parts: [], status: 'running' }] })
    return true
  }
  const reply = (text: string, done = false) => {
    last({ parts: [{ type: 'text', text }], ...(done ? { status: 'done' as const } : {}) })
    if (done) set({ busy: false })
  }

  const said: string[] = []
  let saying: UtteranceEvents | null = null
  const engine: SpeechEngine<Voice> = {
    speak: ({ text }, on) => { said.push(text); saying = on },
    cancel: () => { saying = null },
  }
  const voiceChat: VoiceChat = createVoiceChat({
    ear: fakeEar, chat, canInterrupt: () => canInterrupt,
    voice: (on) => new ReplyVoice<Voice>({ engine, settings: () => ({ voice: null, rate: 1 }), ...on }),
  })
  const talk = async () => { await voiceChat.start('talk', send); ear.on!.ready() }
  const hear = (text: string) => { ear.on!.speech(); ear.on!.ended(); ear.on!.text(text) }
  return { ear, said, sent, set, reply, last, talk, hear, send, voiceChat, phase: () => voiceChat.snapshot().phase, sayNext: () => { const now = saying; saying = null; now?.end() }, fail: () => saying?.error('synthesis-failed'), silent: () => saying === null }
}
const wait = () => new Promise((resolve) => setTimeout(resolve, 5))

const FIRST = 'The opening paragraph works very well as it is.'
const SECOND = 'The lighthouse could come a little later, though.'

describe('a spoken conversation', () => {
  let t: ReturnType<typeof setup>
  beforeEach(async () => {
    t = setup()
    await t.talk()
  })

  it('sends what was said, speaks the reply as it comes, and listens again', () => {
    expect(t.phase()).toBe('listening')
    t.hear(' How is the opening?')
    expect(t.sent).toEqual(['How is the opening?'])
    expect(t.phase()).toBe('thinking')
    t.reply(`${FIRST} ${SECOND.slice(0, 20)}`)
    expect(t.said).toEqual([FIRST])
    expect(t.phase()).toBe('speaking')
    t.sayNext()
    // The rest hasn't come yet.
    expect(t.phase()).toBe('thinking')
    t.reply(`${FIRST} ${SECOND}`, true)
    expect(t.said).toEqual([FIRST, SECOND])
    t.sayNext()
    expect(t.phase()).toBe('listening')
  })

  it('stops for an interruption, and answers it once the running reply has ended', async () => {
    t.hear('How is the opening?')
    t.reply(`${FIRST} ${SECOND}`)
    expect(t.ear.tuning!.startAt).toBeGreaterThan(0.5)
    t.ear.on!.speech()
    expect(t.silent()).toBe(true)
    expect(t.phase()).toBe('hearing')
    t.ear.on!.ended()
    t.ear.on!.text('What about the second stanza?')
    expect(t.sent).toHaveLength(1)
    await wait()
    expect(t.sent).toEqual(['How is the opening?', 'What about the second stanza?'])
    expect(t.phase()).toBe('thinking')
    t.reply('The second stanza is slower than the first one.', true)
    expect(t.said.at(-1)).toBe('The second stanza is slower than the first one.')
  })

  it('goes on with the sentence it was in after a noise or its own echo', () => {
    t.hear('How is the opening?')
    t.reply(`${FIRST} ${SECOND}`, true)
    t.hear('[BLANK_AUDIO]')
    t.hear('opening paragraph works very well')
    expect(t.said).toEqual([FIRST, FIRST, FIRST])
    expect(t.phase()).toBe('speaking')
    expect(t.sent).toHaveLength(1)
  })

  it('falls silent at “stop” without sending it', async () => {
    t.hear('How is the opening?')
    t.reply(`${FIRST} ${SECOND}`)
    t.hear('Wait, stop.')
    await wait()
    expect(t.sent).toHaveLength(1)
    expect(t.silent()).toBe(true)
    expect(t.phase()).toBe('listening')
  })

  it('doesn’t send a “stop” that comes just after the reply has ended', () => {
    t.hear('Stop.')
    expect([t.sent, t.phase()]).toEqual([[], 'listening'])
  })

  it('joins what is said while it is still thinking into a new message', async () => {
    t.hear('How is the opening?')
    t.hear('I mean the first line.')
    t.hear('And the second.')
    await wait()
    expect(t.sent).toEqual(['How is the opening?', 'I mean the first line. And the second.'])
  })

  it('stops speaking when the reply is stopped, fails, or gives way to another chat', async () => {
    t.hear('How is the opening?')
    t.reply(`${FIRST} ${SECOND}`)
    t.last({ status: 'error' })
    expect([t.silent(), t.phase()]).toEqual([true, 'listening'])
    t.set({ busy: false })
    t.hear('Again?')
    t.reply(`${FIRST} ${SECOND}`, true)
    expect(t.silent()).toBe(false)
    t.set({ id: 'chat-2', turns: [] })
    expect([t.silent(), t.phase()]).toEqual([true, 'listening'])
    t.hear('Once more?')
    t.reply(`${FIRST} ${SECOND}`)
    t.voiceChat.hush()
    await wait()
    expect([t.silent(), t.phase()]).toEqual([true, 'listening'])
  })

  it('doesn’t speak the reply to a typed message, or anything once it is off', () => {
    t.send('Typed.')
    t.reply(`${FIRST} ${SECOND}`, true)
    expect(t.said).toEqual([])
    t.hear('Spoken.')
    t.reply(`${FIRST} ${SECOND}`)
    t.voiceChat.finish()
    expect([t.silent(), t.ear.open, t.voiceChat.snapshot().mode]).toEqual([true, false, null])
    t.reply(`${FIRST} ${SECOND}`, true)
    expect(t.said).toEqual([FIRST])
  })

  it('says so when the voice fails, and listens', () => {
    t.hear('How is the opening?')
    t.reply(`${FIRST} ${SECOND}`, true)
    t.fail()
    expect(t.voiceChat.snapshot()).toMatchObject({ mode: 'talk', phase: 'listening', error: expect.stringContaining('could not be spoken') })
  })
})

it('covers its ears while a voice it can’t tell from the writer speaks', async () => {
  const t = setup({ canInterrupt: false })
  await t.talk()
  t.hear('How is the opening?')
  t.reply(FIRST, true)
  expect(t.ear.deaf).toBe(true)
  t.sayNext()
  expect([t.ear.deaf, t.phase()]).toEqual([false, 'listening'])
})

it('goes on listening when a message can’t be sent', async () => {
  const t = setup({ hasModel: false })
  await t.talk()
  t.hear('How is the opening?')
  expect(t.phase()).toBe('listening')
})

describe('dictating', () => {
  it('passes on each phrase, and the last one after it is turned off', async () => {
    const t = setup()
    const words: string[] = []
    await t.voiceChat.start('dictate', (text) => words.push(text) > 0)
    t.ear.on!.ready()
    t.hear(' The tide is out.')
    expect(t.phase()).toBe('listening')
    t.ear.on!.speech()
    const on = t.ear.on!
    t.voiceChat.finish()
    expect([t.ear.open, t.phase()]).toEqual([false, 'writing'])
    on.text(' The fog is in.')
    on.flushed()
    expect(words).toEqual(['The tide is out.', 'The fog is in.'])
    expect(t.voiceChat.snapshot().mode).toBeNull()
    expect(t.sent).toEqual([])
  })

  it('says why the microphone wouldn’t open', async () => {
    const t = setup()
    t.ear.fail = new Error('No microphone was found.')
    await t.voiceChat.start('dictate', () => true)
    expect(t.voiceChat.snapshot()).toMatchObject({ mode: null, error: 'No microphone was found.' })
  })
})
