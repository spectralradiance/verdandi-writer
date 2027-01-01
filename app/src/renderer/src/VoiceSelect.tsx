import { useEffect, useState } from 'react'

import { loadVoices, speechSupported, voicesFor } from '@norn-apps/speech'
import { KOKORO_VOICES } from '@norn-apps/speech-kokoro'

import type { Voice } from './speaker'

/** The computer's own voices. */
export function useComputerVoices(): SpeechSynthesisVoice[] {
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([])
  useEffect(() => {
    void loadVoices().then(setVoices)
    // Windows can list its voices late, or add some while the app is open.
    if (!speechSupported()) return
    const refresh = () => setVoices(speechSynthesis.getVoices())
    speechSynthesis.addEventListener('voiceschanged', refresh)
    return () => speechSynthesis.removeEventListener('voiceschanged', refresh)
  }, [])
  return voices
}

/** The voice of either kind that was chosen, if it is still there. */
export function findVoice(voices: SpeechSynthesisVoice[], uri: string | null): Voice | null {
  return KOKORO_VOICES.find((item) => item.voiceURI === uri) ?? voices.find((item) => item.voiceURI === uri) ?? null
}

/** Chooses a voice: the computer's, or Kokoro's. */
export function VoiceSelect({ voices, value, onChange }: { voices: SpeechSynthesisVoice[]; value: string; onChange: (uri: string) => void }) {
  const computerVoices = voicesFor(voices)
  const kokoroVoices = voicesFor([...KOKORO_VOICES])
  return (
    <select className="read-aloud-voice" value={value} onChange={(event) => onChange(event.target.value)} aria-label="Voice"
      title="Kokoro voices are made on this computer, on the graphics card where it can; the first one downloads a voice model once">
      {computerVoices.length > 0 && (
        <optgroup label="This computer’s voices">
          {computerVoices.map((item) => <option key={item.voiceURI} value={item.voiceURI}>{item.name}</option>)}
        </optgroup>
      )}
      {kokoroVoices.length > 0 && (
        <optgroup label="Kokoro (neural, made on this computer)">
          {kokoroVoices.map((item) => <option key={item.voiceURI} value={item.voiceURI}>{item.name}</option>)}
        </optgroup>
      )}
    </select>
  )
}
