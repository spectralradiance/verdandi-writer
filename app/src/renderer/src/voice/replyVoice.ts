// Says a reply aloud while it is still being written, a sentence at a time.

import type { SpeechEngine, VoiceLike } from '@norn-apps/speech'

import { replyPieces } from '../../../shared/replySpeech'

export interface ReplyVoiceOptions<V extends VoiceLike> {
  engine: SpeechEngine<V>
  /** The voice and speed to use, looked up for each sentence. */
  settings: () => { voice: V | null; rate: number }
  /** It began to speak, or stopped: between sentences that have come it doesn't stop. */
  onSpeaking: (speaking: boolean) => void
  /** The whole reply has been said. */
  onEnd: () => void
  /** The voice failed; the rest of the reply is left unsaid. */
  onError: (code: string) => void
}

/** Sentences made ahead of the one being said, so a neural voice leaves no gap. */
const AHEAD = 3

export class ReplyVoice<V extends VoiceLike> {
  private pieces: { text: string; pause?: number }[] = []
  /** The piece being said, or to say next. */
  private index = 0
  private from = 0
  private whole = false
  private speaking = false
  private paused = false
  /** Goes up whenever the voice is cut off, so what it says of itself after that is ignored. */
  private run = 0
  private pausing: ReturnType<typeof setTimeout> | undefined
  private readonly options: ReplyVoiceOptions<V>

  constructor(options: ReplyVoiceOptions<V>) {
    this.options = options
  }

  /** The reply as far as it has come, and whether that is all of it. */
  say(markdown: string, done: boolean): void {
    if (this.whole) return
    const { pieces, next } = replyPieces(markdown, this.from, done)
    this.pieces.push(...pieces)
    this.from = next
    this.whole = done
    if (this.paused) return
    if (!this.speaking) this.next()
    else this.prepare()
  }

  /** What is being said and was just said, to tell its echo by. */
  recent(): string {
    return this.pieces.slice(Math.max(0, this.index - 2), this.index + 1).map((piece) => piece.text).join(' ')
  }

  /** Falls silent, keeping its place: the start of the sentence it was in. */
  pause(): void {
    if (this.paused) return
    this.paused = true
    this.cut()
  }

  resume(): void {
    if (!this.paused) return
    this.paused = false
    this.next()
  }

  /** Falls silent and forgets the reply. */
  stop(): void {
    this.cut()
    this.pieces = []
    this.index = 0
    this.from = 0
    this.whole = false
    this.paused = false
  }

  private cut() {
    this.run += 1
    clearTimeout(this.pausing)
    if (!this.speaking) return
    this.options.engine.cancel()
    this.setSpeaking(false)
  }

  private setSpeaking(speaking: boolean) {
    if (speaking === this.speaking) return
    this.speaking = speaking
    this.options.onSpeaking(speaking)
  }

  private utterance(text: string) {
    const { voice, rate } = this.options.settings()
    return { text, voice, lang: voice?.lang ?? '', rate }
  }

  private prepare() {
    for (const { text } of this.pieces.slice(this.index + 1, this.index + 1 + AHEAD)) this.options.engine.prepare?.(this.utterance(text))
  }

  private next() {
    const piece = this.pieces[this.index]
    if (!piece) {
      this.setSpeaking(false)
      if (this.whole) {
        this.stop()
        this.options.onEnd()
      }
      return
    }
    const run = ++this.run
    const utterance = this.utterance(piece.text)
    this.setSpeaking(true)
    this.options.engine.speak(utterance, {
      end: () => {
        if (run !== this.run) return
        this.index += 1
        if (piece.pause) this.pausing = setTimeout(() => this.next(), piece.pause / utterance.rate)
        else this.next()
      },
      error: (code) => {
        if (run !== this.run) return
        this.stop()
        this.options.onError(code)
      },
    })
    this.prepare()
  }
}
