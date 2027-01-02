import { describe, expect, it } from 'vitest'

import { replyPieces } from './replySpeech'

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
