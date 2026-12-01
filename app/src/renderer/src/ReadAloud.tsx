import { Pause, Play, SkipBack, SkipForward, X } from 'lucide-react'
import { type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from 'react'

import { loadVoices, pickVoice, speechSupported, voicesFor } from '@norn-apps/speech'

import { readPref, writePref } from './prefs'
import { ContextMenu } from './menu'
import { pointSource, READ_ROOT, type ReadingSource } from './readingSources'
import { speaker } from './speaker'

const RATES = [0.75, 1, 1.25, 1.5, 1.75, 2]

interface ReadAloudProps {
  /** What to read; a new source starts reading it from its own starting place. */
  source: ReadingSource
  onClose: () => void
}

/**
 * Reads text aloud, sentence by sentence, from where the source starts to the end of the
 * text it holds: the sentence being said is highlighted and kept in view. Floating controls
 * go back or on a sentence, pause, and set the speed and voice, kept on this computer.
 */
export function ReadAloud({ source, onClose }: ReadAloudProps) {
  const state = useSyncExternalStore(speaker.subscribe, speaker.getSnapshot)
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([])
  const [voiceUri, setVoiceUri] = useState(() => readPref('speechVoice'))
  const [rate, setRate] = useState(() => Number(readPref('speechRate')) || 1)
  const [finished, setFinished] = useState(false)
  const voice = pickVoice(voices, { preferred: voiceUri })

  useEffect(() => {
    void loadVoices().then(setVoices)
  }, [])

  useEffect(() => {
    speaker.configure({ voice, rate })
  }, [voice, rate])

  // Start when opened; stop, and clear the highlight, when closed.
  useEffect(() => {
    speaker.setEvents({
      onSegment: (piece) => {
        source.show(piece)
        setFinished(false)
      },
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
    speaker.configure({ voice: voices.find((item) => item.voiceURI === uri) ?? null }, { restart: true })
  }

  const choices = voicesFor(voices)

  return (
    <div className="read-aloud" role="region" aria-label="Read aloud">
      {!speechSupported() ? <span className="lexical-hint">Reading aloud is not available here.</span> : (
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
          {choices.length > 1 && (
            <select className="read-aloud-voice" value={voice?.voiceURI ?? ''} onChange={(event) => chooseVoice(event.target.value)} aria-label="Voice">
              {choices.map((item) => <option key={item.voiceURI} value={item.voiceURI}>{item.name}</option>)}
            </select>
          )}
          {state.error && <span className="status-error">{state.error}</span>}
        </>
      )}
      <button type="button" className="icon-button" onClick={onClose} aria-label="Stop reading aloud" title="Stop reading aloud"><X size={14} aria-hidden="true" /></button>
    </div>
  )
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
