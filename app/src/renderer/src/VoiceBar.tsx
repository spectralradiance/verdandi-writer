import { Square, X } from 'lucide-react'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'

import { writePref } from './prefs'
import { isKokoro, kokoroStatusStore } from './speaker'
import { prepareReplyVoice, replyVoiceNow, voiceChat } from './voice'
import type { VoiceState } from './voice/voiceChat'
import { useComputerVoices, VoiceSelect } from './VoiceSelect'

/** What the microphone is doing, in a few words. */
function describe({ mode, phase, progress }: VoiceState, canInterrupt: boolean): string {
  switch (phase) {
    case 'starting': return progress === null ? 'Starting…' : `Downloading speech recognition, once: ${Math.round(progress * 100)}%`
    case 'listening': return mode === 'talk' ? 'Listening' : 'Dictating'
    case 'hearing': return 'Hearing you…'
    case 'writing': return 'Writing it down…'
    case 'thinking': return 'Thinking…'
    case 'speaking': return canInterrupt ? 'Speaking: talk to interrupt' : 'Speaking'
  }
}

/** Over the message box while the microphone is on: how loud it is, what it is doing, the voice, and how to stop. Or what went wrong. */
export function VoiceBar() {
  const state = useSyncExternalStore(voiceChat.subscribe, voiceChat.snapshot)
  const kokoro = useSyncExternalStore(kokoroStatusStore.subscribe, kokoroStatusStore.getSnapshot)
  const voices = useComputerVoices()
  const [, setChosen] = useState('')
  const meter = useRef<HTMLSpanElement>(null)
  useEffect(() => voiceChat.onLevel((level) => meter.current?.style.setProperty('--level', level.toFixed(2))), [])

  const voice = replyVoiceNow()
  const talking = state.mode === 'talk'
  const replying = talking && (state.phase === 'thinking' || state.phase === 'speaking')
  if (!state.mode) return state.error && <p className="lexical-message status-error" role="alert">{state.error}</p>
  return (
    <div className="voice-bar" role="region" aria-label="Voice">
      <div className="voice-bar-line">
        <span ref={meter} className={`voice-meter voice-${state.phase}`} aria-hidden="true" />
        <span className="voice-phase" role="status">{describe(state, isKokoro(voice))}</span>
        {replying && (
          <button type="button" className="icon-button" onClick={() => voiceChat.hush()} aria-label="Stop the reply" title="Stop the reply and listen">
            <Square size={13} aria-hidden="true" />
          </button>
        )}
        {talking && (
          <VoiceSelect voices={voices} value={voice?.voiceURI ?? ''} onChange={(uri) => {
            writePref('speechVoice', uri)
            setChosen(uri)
            prepareReplyVoice()
          }} />
        )}
        <button type="button" className="icon-button" onClick={() => voiceChat.finish()} aria-label="Turn the microphone off" title="Turn the microphone off (Esc)">
          <X size={14} aria-hidden="true" />
        </button>
      </div>
      {talking && isKokoro(voice) && kokoro.state === 'loading' && kokoro.fraction !== null && kokoro.fraction < 1
        && <span className="voice-note">Downloading the voice, once: {Math.round(kokoro.fraction * 100)}%</span>}
      {talking && isKokoro(voice) && kokoro.state === 'error' && <span className="voice-note status-error">The voice could not be loaded: {kokoro.message}</span>}
      {state.error && <span className="voice-note status-error" role="alert">{state.error}</span>}
    </div>
  )
}
