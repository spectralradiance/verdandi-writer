import { describe, expect, it } from 'vitest'

import { cleanTranscript, insertDictation, isEcho, onlyStops } from './heard'
import { replyPieces } from './replySpeech'
import { FRAME, RATE, type TurnEvent, TurnDetector } from './turnDetector'

const MS = (FRAME / RATE) * 1000
const tuning = { startAt: 0.5, startMs: 180, endMs: 1000 }

/** Feeds frames that sound like speech (1) or quiet (0) for so many milliseconds each. */
function feed(detector: TurnDetector, ...parts: [level: number, ms: number][]) {
  const events: TurnEvent[] = []
  for (const [level, ms] of parts) {
    for (let at = 0; at < ms; at += MS) {
      const event = detector.push(new Float32Array(FRAME).fill(level), level)
      if (event) events.push(event)
    }
  }
  return events
}
const seconds = (event: TurnEvent) => ('samples' in event ? event.samples.length / RATE : 0)

describe('TurnDetector', () => {
  it('begins with speech, notices a pause and ends after a longer one, keeping the sound around it', () => {
    const events = feed(new TurnDetector(tuning), [0, 2000], [1, 1500], [0, 1200])
    expect(events.map((event) => event.type)).toEqual(['start', 'pause', 'end'])
    // The speech, with some of the quiet either side.
    expect(seconds(events[2])).toBeGreaterThan(2.3)
    expect(seconds(events[2])).toBeLessThan(2.7)
    expect(events[2]).toMatchObject({ paused: true })
    expect(events[1]).toMatchObject({ samples: (events[2] as { samples: Float32Array }).samples })
  })

  it('goes on through a pause for thought', () => {
    const events = feed(new TurnDetector(tuning), [1, 800], [0, 600], [1, 800], [0, 1200])
    expect(events.map((event) => event.type)).toEqual(['start', 'pause', 'pause', 'end'])
    expect(seconds(events[3])).toBeGreaterThan(2.2)
  })

  it('takes no notice of a click, or of speech it is not sure of when tuned to be', () => {
    expect(feed(new TurnDetector(tuning), [0, 500], [1, 60], [0, 1500])).toEqual([])
    expect(feed(new TurnDetector({ ...tuning, startAt: 0.8 }), [0.6, 2000], [0, 1500])).toEqual([])
  })

  it('hands over what has been said so far when asked, and nothing if nothing was', () => {
    const detector = new TurnDetector(tuning)
    feed(detector, [0, 1000])
    expect(detector.flush()).toBeNull()
    feed(detector, [1, 1000])
    expect(detector.flush()!.length / RATE).toBeGreaterThan(1)
    expect(detector.flush()).toBeNull()
  })
})

describe('what was heard', () => {
  it('loses sound notes and endings nobody said', () => {
    expect(cleanTranscript(' [BLANK_AUDIO]')).toBe('')
    expect(cleanTranscript(' Thanks for watching!')).toBe('')
    expect(cleanTranscript(' ...')).toBe('')
    expect(cleanTranscript(' (sighs) The tide  is out.')).toBe('The tide is out.')
    expect(cleanTranscript(' Thank you.')).toBe('Thank you.')
  })

  it('is the voice’s own echo when its words are the reply’s', () => {
    const said = 'The opening works well. The lighthouse could come a little later, after the fog.'
    expect(isEcho('the lighthouse could come a little later', said)).toBe(true)
    expect(isEcho('Could the lighthouse come first instead?', said)).toBe(false)
    expect(isEcho('the fog', said)).toBe(false)
  })

  it('only stops the voice when that is all it says', () => {
    for (const text of ['Stop.', 'Wait, stop.', 'Okay, hold on.', 'That’s enough.', 'One moment']) expect(onlyStops(text), text).toBe(true)
    for (const text of ['Okay.', 'No.', 'Stop using adverbs', 'Wait, what about the fog?']) expect(onlyStops(text), text).toBe(false)
  })

  it('goes into the message box where the cursor is', () => {
    expect(insertDictation('', 0, 0, 'Hello.')).toEqual({ text: 'Hello.', caret: 6 })
    expect(insertDictation('Hello.', 6, 6, 'And this.')).toEqual({ text: 'Hello. And this.', caret: 16 })
    expect(insertDictation('a c', 2, 2, 'b')).toEqual({ text: 'a b c', caret: 4 })
    expect(insertDictation('the old word.', 4, 12, 'new one')).toEqual({ text: 'the new one.', caret: 11 })
  })
})

describe('replyPieces', () => {
  /** Streams a reply in, a few characters at a time, as a model does. */
  const stream = (markdown: string, size: number) => {
    const said: string[] = []
    let from = 0
    for (let end = size; end < markdown.length + size; end += size) {
      const { pieces, next } = replyPieces(markdown.slice(0, end), from, end >= markdown.length)
      said.push(...pieces.map((piece) => piece.text))
      from = next
    }
    return said
  }

  it('says each sentence once it is complete', () => {
    expect(replyPieces('The opening paragraph works very well as it is now. The second one', 0, false).pieces)
      .toEqual([{ text: 'The opening paragraph works very well as it is now.' }])
  })

  it('says everything once, however it arrives', () => {
    const reply = '# Your opening\n\nIt **works**. Yes, it does. The lighthouse could come later, e.g. after the fog has settled over the harbour.\n\n- Cut *murmuring*.\n- Keep the [tide](https://example.com/a.b).\n\nShall I suggest an edit?'
    const whole = replyPieces(reply, 0, true).pieces.map((piece) => piece.text).join(' ')
    expect(whole).not.toMatch(/[*#[\]]|https/)
    for (const size of [1, 3, 7, 20]) expect(stream(reply, size).join(' '), `${size} at a time`).toBe(whole)
  })

  it('leaves out code, and waits for the whole of a table', () => {
    expect(stream('Here it is:\n\n```js\nconst tide = 1. Yes.\n```\n\nThat is all.', 2).join(' ')).toBe('Here it is: That is all.')
    expect(stream('Two words:\n\n| Word | Sense |\n| --- | --- |\n| ebb | going out |\n\nDone.', 2)).toEqual(['Two words:', 'Word', 'Sense', 'ebb', 'going out', 'Done.'])
  })
})
