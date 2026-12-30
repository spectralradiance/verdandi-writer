import { describe, expect, it } from 'vitest'

import { pronounceable } from './pronounce'
import { rawRange, wordPlaces } from './spokenWords'

/** The words of `text` marked as each word of what is said for it is reported. */
function marked(text: string): (string | null)[] {
  const said = pronounceable(text)
  const place = wordPlaces(text, said)
  return [...said.matchAll(/[\p{L}\p{M}\p{N}'’]+/gu)].map((match) => {
    const found = place(match.index, match.index + match[0].length)
    return found && text.slice(...found)
  })
}

describe('wordPlaces', () => {
  it('is the word itself where nothing was respelled', () => {
    expect(marked('The lamp, "lit" well-made.')).toEqual(['The', 'lamp', 'lit', 'well', 'made'])
  })

  it('marks the written words a respelled one stands for, and carries on after them', () => {
    expect(marked('The word comes from δαίμων (daímōn, "spirit") and more.'))
      .toEqual(['The', 'word', 'comes', 'from', 'daímōn', 'spirit', 'and', 'more'])
    expect(marked('Then ψυχή (psychḗ) again.')).toEqual(['Then', 'ψυχή (psychḗ', 'again'])
  })
})

describe('rawRange', () => {
  it('finds a word again past spaces that were evened out', () => {
    const raw = '  its   **'.replace(/\*/g, ' ') + 'wick  with\ncare'
    const said = raw.replace(/\s+/g, ' ').trim()
    for (const word of ['its', 'wick', 'with', 'care']) {
      const at = said.indexOf(word)
      expect(raw.slice(...rawRange(raw, at, at + word.length)!)).toBe(word)
    }
    expect(rawRange(raw, 99, 100)).toBeNull()
  })
})
