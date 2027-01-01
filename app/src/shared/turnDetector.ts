// Finds where someone starts and stops talking, from a voice detector's reading of each short
// frame of sound, and hands over the sound between.

/** Samples a second the speech models take. */
export const RATE = 16000
/** Samples in a frame: what the voice detector (Silero) reads at a time. */
export const FRAME = 512

const frames = (ms: number) => Math.round((ms * RATE) / 1000 / FRAME)

export interface TurnTuning {
  /** How sure the detector must be (0 to 1) that a frame is speech, to begin. */
  startAt: number
  /** Speech this long begins a turn; a cough or a key press is shorter. */
  startMs: number
  /** Quiet this long ends it: longer than a breath or a pause for a word. */
  endMs: number
}

/** Below this a frame is quiet. Lower than `startAt`, so a soft word doesn't end the turn. */
const QUIET_BELOW = 0.35
/** Sound kept from before the turn was noticed: room for a short first word that wasn't. */
const LEAD = frames(700)
/** Sound kept after the last word, so its end isn't clipped. */
const TAIL = frames(350)
/** Quiet this long may be the end of the turn: soon enough to get ahead on writing it down. */
const PAUSE = frames(400)
/** A turn is handed over at this length even without a pause. */
const LONGEST = frames(5 * 60_000)

export type TurnEvent =
  | { type: 'start' }
  /** A pause, which may turn out to be the end: what has been said so far. */
  | { type: 'pause'; samples: Float32Array<ArrayBuffer> }
  /** The turn is over. With `paused`, nothing was said after the last 'pause', which had it all. */
  | { type: 'end'; samples: Float32Array<ArrayBuffer>; paused: boolean }

export class TurnDetector {
  private kept: Float32Array[] = []
  private talking = false
  /** Frames of speech so far, before the turn begins. */
  private speech = 0
  /** Frames of quiet since the last speech. */
  private quiet = 0
  private tuning: TurnTuning

  constructor(tuning: TurnTuning) {
    this.tuning = tuning
  }

  /** From the next frame on; a turn under way goes on. */
  tune(tuning: TurnTuning): void {
    this.tuning = tuning
  }

  /** One frame, and how sure the detector is that it is speech. */
  push(frame: Float32Array, probability: number): TurnEvent | null {
    this.kept.push(frame)
    if (!this.talking) {
      if (probability >= this.tuning.startAt) this.speech += 1
      else if (probability < QUIET_BELOW) this.speech = 0
      if (this.speech === 0) {
        if (this.kept.length > LEAD) this.kept.shift()
        return null
      }
      if (this.speech < frames(this.tuning.startMs)) return null
      this.talking = true
      this.quiet = 0
      return { type: 'start' }
    }
    this.quiet = probability < QUIET_BELOW ? this.quiet + 1 : 0
    if (this.quiet >= frames(this.tuning.endMs) || this.kept.length >= LONGEST) {
      const paused = this.quiet >= PAUSE
      return { type: 'end', samples: this.take(), paused }
    }
    return this.quiet === PAUSE ? { type: 'pause', samples: this.said() } : null
  }

  /** What has been said of a turn not yet ended, ending it; null if there is none. */
  flush(): Float32Array<ArrayBuffer> | null {
    if (this.talking) return this.take()
    this.reset()
    return null
  }

  reset(): void {
    this.kept = []
    this.talking = false
    this.speech = 0
    this.quiet = 0
  }

  private take(): Float32Array<ArrayBuffer> {
    const samples = this.said()
    this.reset()
    return samples
  }

  /** The sound kept, less most of the quiet at its end. */
  private said(): Float32Array<ArrayBuffer> {
    const kept = this.kept.slice(0, this.kept.length - Math.max(0, this.quiet - TAIL))
    const samples = new Float32Array(kept.reduce((sum, frame) => sum + frame.length, 0))
    let at = 0
    for (const frame of kept) {
      samples.set(frame, at)
      at += frame.length
    }
    return samples
  }
}
