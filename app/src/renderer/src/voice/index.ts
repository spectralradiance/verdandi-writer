// The app's one voice conversation, with the real microphone, chat and voices.

import { KOKORO_ASSETS, KOKORO_VOICES } from '@norn-apps/speech-kokoro'
import { createEar } from '@norn-apps/speech-listen'
import mic from '@norn-apps/speech-listen/mic?url&no-inline'

import { chatStore } from '../chatStore'
import { isWeb } from '../phone'
import { readPref } from '../prefs'
import { isKokoro, kokoro, replyEngine, speaker, type Voice } from '../speaker'
import { findVoice } from '../VoiceSelect'
import ListenWorker from './listenWorker?worker'
import { ReplyVoice } from './replyVoice'
import { createVoiceChat, type VoiceMode } from './voiceChat'

/**
 * The voice replies are spoken in: the one chosen for reading aloud, else Kokoro's. Talking
 * downloads a model anyway, and only Kokoro's voice can be talked over: the app plays it
 * itself, so echo cancellation knows it. The computer's own voices are played by the system.
 */
export function replyVoiceNow(): Voice | null {
  return findVoice(window.speechSynthesis?.getVoices() ?? [], readPref('speechVoice'))
    ?? KOKORO_VOICES.find((voice) => voice.default) ?? null
}

const conversation = createVoiceChat({
  ear: createEar({
    createWorker: () => new ListenWorker(isWeb() ? {} : { name: 'desktop' }),
    mic,
    assets: new URL(KOKORO_ASSETS, document.baseURI).href,
  }),
  chat: chatStore,
  voice: (on) => new ReplyVoice<Voice>({
    engine: replyEngine,
    settings: () => ({ voice: replyVoiceNow(), rate: Number(readPref('speechRate')) || 1 }),
    ...on,
  }),
  canInterrupt: () => isKokoro(replyVoiceNow()),
})

/** Gets the voice's model ready, so the first reply doesn't wait for it. */
export function prepareReplyVoice(): void {
  if (isKokoro(replyVoiceNow())) kokoro.load()
}

export const voiceChat = {
  ...conversation,
  start(mode: VoiceMode, take: (text: string) => boolean) {
    // Reading aloud would be heard by the microphone.
    speaker.stop()
    if (mode === 'talk') prepareReplyVoice()
    return conversation.start(mode, take)
  },
}

// Reading something aloud takes the voices over, and ends the conversation.
speaker.subscribe(() => { if (speaker.getSnapshot().playing) conversation.stop() })

/** Goes with each message that was spoken, among what the model is told about the document. */
export const SPOKEN_NOTE = `The writer is talking with you by voice. Their message was transcribed from speech, so a word, or a name from their piece, may have been misheard: go by what they most likely meant. Your reply will be read aloud. Answer as in conversation, in a few short sentences, without headings, lists, tables or other formatting, unless they ask for something longer.`
