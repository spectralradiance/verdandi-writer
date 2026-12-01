// Reading aloud: there's one speech engine per app, so there's one Speaker. It speaks with
// the computer's own voices (Web Speech) or with Kokoro, neural voices made on this computer
// (on the GPU where it can), chosen by the voice. The Speaker and the voice helpers come from
// @norn-apps/speech, shared with Urdr Reader.

import { type SpeechEngine, Speaker, type Utterance, webSpeechEngine } from '@norn-apps/speech'
import { isKokoroVoice, KOKORO_ASSETS, kokoroEngine, type KokoroStatus, type KokoroVoice } from '@norn-apps/speech-kokoro'
import KokoroWorker from '@norn-apps/speech-kokoro/worker?worker'

import type { Piece } from './readingSources'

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
  createWorker: () => new KokoroWorker(),
  assets: new URL(KOKORO_ASSETS, document.baseURI).href,
  onStatus: (status) => {
    kokoroStatus = status
    for (const listener of statusListeners) listener()
  },
})

/** Passes each sentence to Kokoro or to Web Speech, by its voice. */
const engine: SpeechEngine<Voice> = {
  speak(utterance, on) {
    if (isKokoro(utterance.voice)) kokoro.speak(utterance as Utterance<KokoroVoice>, on)
    else webSpeechEngine()?.speak(utterance as Utterance<SpeechSynthesisVoice>, on)
  },
  cancel() {
    kokoro.cancel()
    webSpeechEngine()?.cancel()
  },
  prepare(utterance) {
    if (isKokoro(utterance.voice)) kokoro.prepare?.(utterance as Utterance<KokoroVoice>)
  },
}

export const speaker = new Speaker<Piece, Voice>({ engine: () => engine })
