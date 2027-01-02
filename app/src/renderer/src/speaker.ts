// Reading aloud: there's one speech engine per app, so there's one Speaker. It speaks with
// the computer's own voices (Web Speech) or with Kokoro, neural voices made on this computer
// (on the GPU where it can), chosen by the voice. The Speaker and the voice helpers come from
// @norn-apps/speech, shared with Urdr Reader.

import { type SpeechEngine, Speaker, type Utterance, webSpeechEngine } from '@norn-apps/speech'
import { isKokoroVoice, KOKORO_ASSETS, kokoroEngine, type KokoroStatus, type KokoroVoice } from '@norn-apps/speech-kokoro'

import { pronounceable } from '../../shared/pronounce'
import { wordPlaces } from '../../shared/spokenWords'
import { isWeb } from './phone'
import type { Piece } from './readingSources'
import SpeakWorker from './voice/speakWorker?worker'

/** A voice of either kind. */
export type Voice = SpeechSynthesisVoice | KokoroVoice

export const isKokoro = (voice: Voice | null): voice is KokoroVoice => Boolean(voice && isKokoroVoice(voice.voiceURI))

// Kokoro's status (downloading, ready, failed), as a tiny store for React.
let kokoroStatus: KokoroStatus = { state: 'idle' }
const statusListeners = new Set<() => void>()
export const kokoroStatusStore = {
  subscribe: (listener: () => void) => {
    statusListeners.add(listener)
    return () => void statusListeners.delete(listener)
  },
  getSnapshot: () => kokoroStatus,
}

export const kokoro = kokoroEngine({
  createWorker: () => new SpeakWorker(isWeb() ? {} : { name: 'desktop' }),
  assets: new URL(KOKORO_ASSETS, document.baseURI).href,
  // Kokoro's own rate. Resampled to the usual 48 kHz, about one clip length in ten makes Chromium
  // report the clip's end after twice its length, and the next sentence waits for that.
  createAudioContext: () => new AudioContext({ sampleRate: 24000 }),
  onStatus: (status) => {
    kokoroStatus = status
    for (const listener of statusListeners) listener()
  },
})

/** How many sentences Kokoro makes ahead of the one being said. */
const AHEAD = 3

/** The utterance with its Greek and the like spelled as a voice can say them. */
const sayable = (utterance: Utterance<Voice>, text = utterance.text): Utterance<Voice> => ({ ...utterance, text: pronounceable(text) })

/** Says one thing in its voice, apart from the Speaker and its pieces: the AI's spoken replies. Both use the same voices, so only one speaks at a time. */
export const replyEngine: SpeechEngine<Voice> = {
  speak(utterance, on) {
    if (isKokoro(utterance.voice)) kokoro.speak(sayable(utterance) as Utterance<KokoroVoice>, on)
    else if (webSpeechEngine()) webSpeechEngine()?.speak(sayable(utterance) as Utterance<SpeechSynthesisVoice>, on)
    else on.error('no-voice')
  },
  cancel() {
    kokoro.cancel()
    webSpeechEngine()?.cancel()
  },
  prepare(utterance) {
    if (isKokoro(utterance.voice)) kokoro.prepare?.(sayable(utterance) as Utterance<KokoroVoice>)
  },
}

/** The pause after a piece that asks for one, while it lasts. */
let pausing: ReturnType<typeof setTimeout> | undefined

/** Passes each sentence to Kokoro or to Web Speech, by its voice. */
const engine: SpeechEngine<Voice> = {
  speak(piece, events) {
    const utterance = sayable(piece)
    const pause = speaker.segment()?.pause
    // Words are reported by their place in what the voice was given: found again in the piece's own text.
    const place = wordPlaces(piece.text, utterance.text)
    const on = {
      ...events,
      word: (start: number, end: number) => {
        const found = place(start, end)
        if (found) events.word?.(...found)
      },
      ...(pause ? { end: () => { pausing = setTimeout(events.end, pause / piece.rate) } } : {}),
    }
    if (isKokoro(utterance.voice)) kokoro.speak(utterance as Utterance<KokoroVoice>, on)
    else webSpeechEngine()?.speak(utterance as Utterance<SpeechSynthesisVoice>, on)
  },
  cancel() {
    clearTimeout(pausing)
    kokoro.cancel()
    webSpeechEngine()?.cancel()
  },
  prepare(utterance) {
    if (!isKokoro(utterance.voice)) return
    kokoro.prepare?.(sayable(utterance) as Utterance<KokoroVoice>)
    // And the ones after it: a long sentence can take longer to make than a short one before it lasts.
    const { index } = speaker.getSnapshot()
    for (let ahead = 2; ahead <= AHEAD; ahead += 1) {
      const piece = speaker.segment(index + ahead)
      if (piece) kokoro.prepare?.(sayable(utterance, piece.text) as Utterance<KokoroVoice>)
    }
  },
}

export const speaker = new Speaker<Piece, Voice>({ engine: () => engine })

/** While the document is being read aloud, goes on from the start of a section's row instead. */
export function readOnFrom(row: number): void {
  if (!speaker.getSnapshot().playing) return
  const inRow = (piece: Piece) => 'row' in piece && piece.row === row
  const index = speaker.findIndex(inRow)
  const found = speaker.segment(index)
  if (found && inRow(found)) speaker.play(index)
}
