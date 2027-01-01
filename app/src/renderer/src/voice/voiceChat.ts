// Talking with the AI. Two ways of using the microphone: dictating puts what is said in the
// message box, and a conversation sends each thing said, speaks the reply and listens again.
// It can be interrupted: talking over the reply stops it.

import { cleanTranscript, isEcho, onlyStops } from '../../../shared/heard'
import type { TurnTuning } from '../../../shared/turnDetector'
import type { ChatState } from '../chatStore'
import type { Ear } from './ear'

export type VoiceMode = 'dictate' | 'talk'

export interface VoiceState {
  /** Null when the microphone is off. */
  mode: VoiceMode | null
  /**
   * starting: opening the microphone and the models. listening: waiting for someone to talk.
   * hearing: they are. writing: their words are being written down. thinking: the reply is
   * on its way. speaking: it is being said.
   */
  phase: 'starting' | 'listening' | 'hearing' | 'writing' | 'thinking' | 'speaking'
  /** How much of the speech models has downloaded, while it does. */
  progress: number | null
  /** What went wrong; kept after the microphone goes off, until it is next used. */
  error: string | null
}

/** What a conversation needs of the chat (chatStore). */
interface Chat {
  subscribe(listener: () => void): () => void
  snapshot(): Pick<ChatState, 'id' | 'turns' | 'busy'>
  cancel(): void
}

/** What it needs of the voice (ReplyVoice). */
interface Voice {
  say(markdown: string, done: boolean): void
  recent(): string
  pause(): void
  resume(): void
  stop(): void
}

export interface VoiceChatOptions {
  ear: Ear
  chat: Chat
  /** Makes the voice, given what to call as it speaks. */
  voice: (on: { onSpeaking: (speaking: boolean) => void; onEnd: () => void; onError: (code: string) => void }) => Voice
  /** Whether echo cancellation takes the voice back out of the microphone, so it can listen meanwhile. */
  canInterrupt: () => boolean
}

/** A word as short as "stop" is about a fifth of a second of clear speech. */
const DICTATING: TurnTuning = { startAt: 0.5, startMs: 180, endMs: 700 }
const TALKING: TurnTuning = { ...DICTATING, endMs: 1100 }
/**
 * While the reply is spoken, only clear speech counts, not what is left of the voice's own echo.
 * But less of it: taking the echo out takes the edges off a word, and a "wait" keeps about half its
 * length. Being wrong costs little, since the voice goes on with its sentence.
 */
const INTERRUPTING: TurnTuning = { ...TALKING, startAt: 0.7, startMs: 125 }

const OFF: VoiceState = { mode: null, phase: 'starting', progress: null, error: null }

export function createVoiceChat({ ear, chat, voice: makeVoice, canInterrupt }: VoiceChatOptions) {
  let state = OFF
  const listeners = new Set<() => void>()
  const levels = new Set<(level: number) => void>()
  /** Takes what was said: puts it in the message box, or sends it (false if it couldn't). */
  let take: (text: string) => boolean = () => false
  /** The chat whose last reply is being followed, to speak it. */
  let following: string | null = null
  /** Said while a reply was still running: sent once that has stopped. */
  let waiting: string | null = null
  /** The reply was being spoken when the writer began to talk. */
  let interrupted = false
  let speaking = false
  /** Goes up with each start and stop, so a start still waiting gives way. */
  let session = 0

  const set = (next: Partial<VoiceState>) => {
    state = { ...state, ...next }
    for (const listener of listeners) listener()
  }

  const voice = makeVoice({
    onSpeaking(now) {
      speaking = now
      if (state.mode !== 'talk') return
      ear.tune(now ? INTERRUPTING : TALKING)
      ear.setDeaf(now && !canInterrupt())
      if (state.phase !== 'hearing' && state.phase !== 'writing') rest()
    },
    onEnd() {
      following = null
      if (state.phase === 'speaking' || state.phase === 'thinking') rest()
    },
    onError(code) {
      following = null
      if (!state.mode) return
      set({ error: `The reply could not be spoken (${code}).` })
      rest()
    },
  })

  /** The phase it is in when nobody is talking. */
  function rest() {
    if (state.mode) set({ phase: speaking ? 'speaking' : waiting !== null || following ? 'thinking' : 'listening' })
  }

  function quiet() {
    following = null
    interrupted = false
    voice.stop()
  }

  function send(text: string) {
    waiting = null
    const before = chat.snapshot().turns.length
    const sent = take(text)
    // The store adds the message and its empty reply at once.
    const now = chat.snapshot()
    following = sent && now.turns.length > before ? now.id : null
    rest()
    if (following) follow()
  }

  /** Speaks the reply as it comes, and sends what has been waiting for the last one to stop. */
  function follow() {
    if (state.mode !== 'talk') return
    const { id, turns, busy } = chat.snapshot()
    if (waiting !== null) {
      // Not from inside the store's own change.
      if (!busy) queueMicrotask(() => { if (waiting !== null && state.mode === 'talk' && !chat.snapshot().busy) send(waiting) })
      return
    }
    if (!following) return
    const turn = turns.at(-1)
    if (id !== following || turn?.role !== 'assistant' || turn.status === 'error' || turn.status === 'cancelled') {
      // Another chat is open, the reply failed, or Stop was pressed.
      quiet()
      if (state.phase === 'speaking' || state.phase === 'thinking') rest()
      return
    }
    voice.say(turn.parts.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n\n'), turn.status === 'done')
  }
  chat.subscribe(follow)

  function heard(raw: string) {
    const text = cleanTranscript(raw)
    if (state.mode === 'dictate') {
      if (text) take(text)
      if (state.phase === 'writing') set({ phase: 'listening' })
      return
    }
    if (!text || (interrupted && isEcho(text, voice.recent()))) {
      // A noise, or the voice itself: the reply goes on from the sentence it was in.
      interrupted = false
      voice.resume()
      rest()
      return
    }
    // Said a moment after the reply has ended, it still isn't a message.
    const stops = onlyStops(text)
    quiet()
    if (chat.snapshot().busy) chat.cancel()
    if (stops) {
      waiting = null
      rest()
      return
    }
    waiting = waiting === null ? text : `${waiting} ${text}`
    if (chat.snapshot().busy) rest()
    else send(waiting)
  }

  function stop(error: string | null = null) {
    session += 1
    ear.close()
    waiting = null
    set({ ...OFF, error })
    quiet()
    for (const level of levels) level(0)
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    snapshot: () => state,

    /** How loud the microphone is, 0 to 1, as it changes. Apart from the state, since it always does. */
    onLevel(listener: (level: number) => void) {
      levels.add(listener)
      return () => void levels.delete(listener)
    },

    async start(mode: VoiceMode, taking: (text: string) => boolean) {
      if (state.mode) stop()
      const mine = ++session
      take = taking
      set({ mode, phase: 'starting', progress: null, error: null })
      try {
        await ear.open(mode === 'talk' ? TALKING : DICTATING, {
          progress: (progress) => set({ progress }),
          ready: () => set({ phase: 'listening', progress: null }),
          level: (level) => { for (const listener of levels) listener(level) },
          speech() {
            interrupted = speaking
            voice.pause()
            set({ phase: 'hearing', error: null })
          },
          ended: () => set({ phase: 'writing' }),
          text: heard,
          flushed: () => stop(),
          error(message, fatal) {
            if (fatal) {
              stop(message)
              return
            }
            set({ error: `That could not be written down: ${message}` })
            voice.resume()
            rest()
          },
        })
      } catch (error) {
        if (mine === session) stop(error instanceof Error ? error.message : String(error))
      }
    },

    /** Turns the microphone off. What has been dictated so far is still written down. */
    finish() {
      if (state.mode === 'dictate' && (state.phase === 'hearing' || state.phase === 'writing')) {
        set({ phase: 'writing' })
        ear.finish()
      } else stop()
    },

    /** Stops the reply, in words and in sound, and listens again. */
    hush() {
      if (chat.snapshot().busy) chat.cancel()
      quiet()
      rest()
    },

    /** Turns everything off at once. */
    stop: () => { if (state.mode) stop() },
  }
}

export type VoiceChat = ReturnType<typeof createVoiceChat>
