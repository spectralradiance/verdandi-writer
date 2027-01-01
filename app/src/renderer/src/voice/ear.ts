// The microphone and the listening worker, as one thing that reports what it hears.

import { KOKORO_ASSETS, hasWebGpu } from '@norn-apps/speech-kokoro'

import { RATE, type TurnTuning } from '../../../shared/turnDetector'
import ListenWorker from './listenWorker?worker'
import micWorklet from './micWorklet.js?url&no-inline'
import type { FromWorker, ToWorker } from './protocol'

export interface EarEvents {
  /** Downloading the models (the fraction done) or starting them (null). */
  progress: (fraction: number | null) => void
  ready: () => void
  /** How loud the microphone is, 0 to 1, about 30 times a second. */
  level: (level: number) => void
  speech: () => void
  ended: () => void
  text: (text: string) => void
  /** What had been said when listening was finished has all been written down. */
  flushed: () => void
  error: (message: string, fatal: boolean) => void
}

/** What the voice conversation needs of an ear; the tests have one of their own. */
export interface Ear {
  /** Opens the microphone and loads the models. Rejects, in words for the writer, if it can't. */
  open(tuning: TurnTuning, on: EarEvents): Promise<void>
  tune(tuning: TurnTuning): void
  /** Stops passing on sound, as while a voice the microphone would pick up is speaking; what was half heard is dropped. */
  setDeaf(deaf: boolean): void
  /** Closes the microphone, but writes down what has been said: 'flushed' follows. */
  finish(): void
  /** Closes the microphone and drops what was half heard. */
  close(): void
}

/** The models stay loaded this long after listening stops, then give back the graphics memory. */
const KEEP_MS = 5 * 60_000

/** Why the microphone couldn't be opened, in words for the writer. */
function microphoneProblem(error: unknown): string {
  const name = error instanceof DOMException ? error.name : ''
  if (name === 'NotAllowedError') return 'The microphone is blocked. In Windows, allow it under Settings → Privacy & security → Microphone, for desktop apps.'
  if (name === 'NotFoundError') return 'No microphone was found. Connect one and try again.'
  if (name === 'NotReadableError') return 'The microphone could not be opened. Another app may be using it.'
  return `The microphone could not be opened${error instanceof Error && error.message ? `: ${error.message}` : '.'}`
}

export function createEar(): Ear {
  let worker: Worker | null = null
  let ready = false
  let events: EarEvents | null = null
  let microphone: { stream: MediaStream; context: AudioContext } | null = null
  let deaf = false
  let unload: ReturnType<typeof setTimeout> | undefined
  /** Goes up with each open and close, so an open still waiting for the microphone gives way. */
  let session = 0
  /** Goes up each time what was half heard is forgotten. */
  let heardIn = 0

  const send = (message: ToWorker, transfer: Transferable[] = []) => worker?.postMessage(message, transfer)

  const drop = () => {
    worker?.terminate()
    worker = null
    ready = false
  }

  /** Forgets what was half heard; anything the worker still says about it is ignored. */
  const reset = () => {
    heardIn += 1
    send({ type: 'reset', session: heardIn })
  }

  const hear = (message: FromWorker) => {
    if (message.type === 'progress') events?.progress(message.fraction)
    else if (message.type === 'ready') {
      ready = true
      events?.ready()
    } else if (message.type === 'failed') {
      drop()
      events?.error(message.message, true)
    } else if (message.session === heardIn) {
      const { heard } = message
      if (heard.type === 'text') events?.text(heard.text)
      else if (heard.type === 'error') events?.error(heard.message, false)
      else events?.[heard.type]()
    }
  }

  const closeMicrophone = () => {
    session += 1
    for (const track of microphone?.stream.getTracks() ?? []) track.stop()
    void microphone?.context.close()
    microphone = null
    clearTimeout(unload)
    unload = setTimeout(drop, KEEP_MS)
  }

  async function load(tuning: TurnTuning) {
    if (worker) return
    const made = new ListenWorker()
    worker = made
    made.addEventListener('message', (event: MessageEvent<FromWorker>) => { if (worker === made) hear(event.data) })
    made.addEventListener('error', (event) => { if (worker === made) hear({ type: 'failed', message: event.message || 'The listening worker stopped' }) })
    const device = (await hasWebGpu()) ? 'webgpu' : 'wasm'
    const assets = new URL(KOKORO_ASSETS, document.baseURI).href
    if (worker === made) send({ type: 'load', assets, device, language: navigator.language.split('-')[0] || 'en', tuning })
  }

  return {
    async open(tuning, on) {
      closeMicrophone()
      const mine = session
      clearTimeout(unload)
      events = on
      deaf = false
      let stream: MediaStream
      try {
        if (!navigator.mediaDevices) throw new DOMException('', 'NotFoundError')
        // Echo cancellation takes the app's own voice back out, so it can be interrupted while it speaks.
        stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
      } catch (error) {
        throw new Error(microphoneProblem(error), { cause: error })
      }
      const context = new AudioContext({ sampleRate: RATE })
      const release = () => {
        for (const track of stream.getTracks()) track.stop()
        void context.close()
      }
      if (mine !== session) return release()
      try {
        await context.audioWorklet.addModule(micWorklet)
      } catch (error) {
        release()
        throw new Error(microphoneProblem(error), { cause: error })
      }
      if (mine !== session) return release()
      const mic = new AudioWorkletNode(context, 'verdandi-mic', { numberOfOutputs: 0 })
      mic.port.onmessage = ({ data }: MessageEvent<Float32Array>) => {
        if (mine !== session || !ready) return
        events?.level(deaf ? 0 : Math.min(1, Math.sqrt(data.reduce((sum, value) => sum + value * value, 0) / data.length) * 8))
        if (!deaf) send({ type: 'sound', samples: data }, [data.buffer])
      }
      context.createMediaStreamSource(stream).connect(mic)
      for (const track of stream.getAudioTracks()) {
        track.onended = () => { if (mine === session) events?.error('The microphone was disconnected.', true) }
      }
      microphone = { stream, context }
      reset()
      if (worker && ready) {
        send({ type: 'tune', tuning })
        on.ready()
      } else {
        on.progress(null)
        await load(tuning)
        if (mine === session) reset()
      }
    },

    tune: (tuning) => send({ type: 'tune', tuning }),

    setDeaf(next) {
      if (next && !deaf) reset()
      deaf = next
    },

    finish() {
      closeMicrophone()
      if (ready) send({ type: 'flush' })
      else events?.flushed()
    },

    close() {
      closeMicrophone()
      events = null
      reset()
    },
  }
}
