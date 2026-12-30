import { Pause, Play, SkipBack, SkipForward, X } from 'lucide-react'
import { type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from 'react'

import { loadVoices, pickVoice, speechSupported, voicesFor } from '@norn-apps/speech'
import { KOKORO_VOICES, type KokoroStatus } from '@norn-apps/speech-kokoro'

import { readPref, writePref } from './prefs'
import { ContextMenu } from './menu'
import { pointSource, READ_ROOT, type ReadingSource } from './readingSources'
import { isKokoro, kokoro, kokoroStatusStore, speaker, type Voice } from './speaker'

const RATES = [0.75, 1, 1.25, 1.5, 1.75, 2]

interface ReadAloudProps {
  /** What to read; a new source starts reading it from its own starting place. */
  source: ReadingSource
  onClose: () => void
}

/**
 * Reads text aloud, sentence by sentence, from where the source starts to the end of the
 * text it holds: the sentence being said is highlighted and kept in view, and in it the word. Floating controls
 * go back or on a sentence, pause, and set the speed and voice, kept on this computer.
 */
export function ReadAloud({ source, onClose }: ReadAloudProps) {
  const state = useSyncExternalStore(speaker.subscribe, speaker.getSnapshot)
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([])
  const [voiceUri, setVoiceUri] = useState(() => readPref('speechVoice'))
  const [rate, setRate] = useState(() => Number(readPref('speechRate')) || 1)
  const [finished, setFinished] = useState(false)
  const kokoroStatus = useSyncExternalStore(kokoroStatusStore.subscribe, kokoroStatusStore.getSnapshot)
  // A Kokoro voice only when chosen: the first use downloads its model.
  const chosenKokoro = KOKORO_VOICES.find((item) => item.voiceURI === voiceUri) ?? null
  const voice: Voice | null = chosenKokoro ?? pickVoice(voices, { preferred: voiceUri })

  useEffect(() => {
    void loadVoices().then(setVoices)
    // Windows can list its voices late, or add some while the app is open.
    if (!speechSupported()) return
    const refresh = () => setVoices(speechSynthesis.getVoices())
    speechSynthesis.addEventListener('voiceschanged', refresh)
    return () => speechSynthesis.removeEventListener('voiceschanged', refresh)
  }, [])

  useEffect(() => {
    speaker.configure({ voice, rate })
    if (isKokoro(voice)) kokoro.load()
  }, [voice, rate])

  // Start when opened; stop, and clear the highlight, when closed.
  useEffect(() => {
    speaker.setEvents({
      onSegment: (piece) => {
        source.show(piece)
        setFinished(false)
      },
      // Only some voices say which word they are at; with the others the sentence is all that is marked.
      onWord: (piece, start, end) => source.showWord(piece, start, end),
      onEnd: () => {
        source.show(null)
        setFinished(true)
      },
    })
    const { pieces, index } = source.gather(null)
    speaker.load(pieces, index)
    speaker.play(index)
    return () => {
      speaker.setEvents({})
      speaker.stop()
      source.show(null)
    }
  }, [source])

  // Playing again reads the text as it is now: from the sentence it stopped at, or, once
  // it has finished, from the source's starting place again.
  const resume = () => {
    const current = finished ? undefined : speaker.segment()
    const { pieces, index } = source.gather(current ?? null)
    speaker.load(pieces, index)
    setFinished(false)
    speaker.play()
  }

  const chooseRate = (next: number) => {
    setRate(next)
    writePref('speechRate', String(next))
    speaker.configure({ rate: next }, { restart: true })
  }
  const chooseVoice = (uri: string) => {
    setVoiceUri(uri)
    writePref('speechVoice', uri)
    const next: Voice | null = KOKORO_VOICES.find((item) => item.voiceURI === uri) ?? voices.find((item) => item.voiceURI === uri) ?? null
    speaker.configure({ voice: next }, { restart: true })
  }

  const computerVoices = voicesFor(voices)
  const kokoroVoices = voicesFor([...KOKORO_VOICES])

  return (
    <div className="read-aloud" role="region" aria-label="Read aloud">
      {!speechSupported() && kokoroVoices.length === 0 ? <span className="lexical-hint">Reading aloud is not available here.</span> : (
        <>
          <button type="button" className="icon-button" onClick={() => speaker.skip(-1)} aria-label="Previous sentence" title="Previous sentence">
            <SkipBack size={14} aria-hidden="true" />
          </button>
          <button type="button" className="read-aloud-play" onClick={() => (state.playing ? speaker.stop() : resume())}
            aria-label={state.playing ? 'Pause' : 'Read aloud'} title={state.playing ? 'Pause' : finished ? 'Read again from the cursor' : 'Go on reading'}>
            {state.playing ? <Pause size={16} aria-hidden="true" /> : <Play size={16} aria-hidden="true" />}
          </button>
          <button type="button" className="icon-button" onClick={() => speaker.skip(1)} aria-label="Next sentence" title="Next sentence">
            <SkipForward size={14} aria-hidden="true" />
          </button>
          <span className="read-aloud-place" title="Sentence">
            {state.length ? `${Math.min(state.index + 1, state.length).toLocaleString()} / ${state.length.toLocaleString()}` : 'Nothing to read'}
          </span>
          <select value={rate} onChange={(event) => chooseRate(Number(event.target.value))} aria-label="Speed">
            {RATES.map((value) => <option key={value} value={value}>{value}×</option>)}
          </select>
          <select className="read-aloud-voice" value={voice?.voiceURI ?? ''} onChange={(event) => chooseVoice(event.target.value)} aria-label="Voice"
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
          {isKokoro(voice) && <KokoroState status={kokoroStatus} />}
          {state.error && <span className="status-error">{state.error}</span>}
        </>
      )}
      <button type="button" className="icon-button" onClick={onClose} aria-label="Stop reading aloud" title="Stop reading aloud"><X size={14} aria-hidden="true" /></button>
    </div>
  )
}

/** Where Kokoro's model is: downloading, starting, on the GPU or the CPU, or failed. */
function KokoroState({ status }: { status: KokoroStatus }) {
  if (status.state === 'loading') {
    const percent = status.fraction === null ? null : Math.round(status.fraction * 100)
    return <span className="read-aloud-status" title="The Kokoro voice model downloads once, then stays on this computer">{percent === null || percent >= 100 ? 'Starting the voice…' : `Downloading the voice ${percent}%`}</span>
  }
  if (status.state === 'ready') return <span className="read-aloud-status" title={status.device === 'webgpu' ? 'Kokoro runs on the graphics card (WebGPU)' : 'Kokoro runs on the processor: no WebGPU here'}>{status.device === 'webgpu' ? 'GPU' : 'CPU'}</span>
  if (status.state === 'error') return <span className="status-error" title={status.message}>Kokoro failed to load</span>
  return null
}

/**
 * Adds "Read aloud from here" to the right-click menu of rendered text (marked with
 * READ_ROOT): it reads from the selection there, or from the point clicked, to the end.
 */
export function ReadAloudMenu({ onReadAloud, children }: { onReadAloud?: (source: ReadingSource) => void; children: ReactNode }) {
  const clicked = useRef<{ x: number; y: number; target: EventTarget } | null>(null)
  if (!onReadAloud) return children
  const readFromHere = () => {
    const point = clicked.current
    const root = point?.target instanceof Element ? point.target.closest(`[${READ_ROOT}]`) : null
    if (point && root) onReadAloud(pointSource(root, point.x, point.y))
  }
  return (
    <ContextMenu items={[{ label: 'Read aloud from here', hint: 'Ctrl+Shift+U', onClick: readFromHere }]}>
      <div className="contents" onContextMenuCapture={(event) => { clicked.current = { x: event.clientX, y: event.clientY, target: event.target } }}>
        {children}
      </div>
    </ContextMenu>
  )
}
