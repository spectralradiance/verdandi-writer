import { describe, expect, it } from 'vitest'
import type { FindQuery } from './find'
import { findMatches, queryPattern, replaceMatches, stepIndex } from './findAll'

const query = (text: string, more: Partial<FindQuery> = {}): FindQuery => ({ text, caseSensitive: false, wholeWord: false, regexp: false, ...more })
const pattern = (q: FindQuery) => {
  const result = queryPattern(q)
  if (!(result instanceof RegExp)) throw new Error('no pattern')
  return result
}

describe('findMatches', () => {
  it('finds in every section, in order, skipping those left out', () => {
    const texts = ['The self and God', null, 'god of the self', 'no match']
    expect(findMatches(texts, pattern(query('god')))).toEqual([
      { row: 0, from: 13, to: 16 },
      { row: 2, from: 0, to: 3 },
    ])
  })

  it('reads the text literally unless asked for a regular expression', () => {
    expect(findMatches(['1.1 and 1x1'], pattern(query('1.1')))).toHaveLength(1)
    expect(findMatches(['1.1 and 1x1'], pattern(query('1.1', { regexp: true })))).toHaveLength(2)
  })

  it('matches whole words and case when asked', () => {
    expect(findMatches(['self selfhood Self'], pattern(query('self', { wholeWord: true })))).toHaveLength(2)
    expect(findMatches(['self selfhood Self'], pattern(query('Self', { caseSensitive: true })))).toHaveLength(1)
  })

  it('says when a regular expression is unfinished, and gives nothing for an empty query', () => {
    expect(queryPattern(query('(ab', { regexp: true }))).toBe('invalid')
    expect(queryPattern(query(''))).toBeNull()
  })
})

describe('stepIndex', () => {
  const matches = [{ row: 0, from: 5, to: 8 }, { row: 2, from: 0, to: 3 }, { row: 2, from: 10, to: 13 }]

  it('goes forward from a place, and past the last back to the first', () => {
    expect(stepIndex(matches, { row: 1, offset: 0 }, 1)).toBe(1)
    expect(stepIndex(matches, { row: 2, offset: 0 }, 1)).toBe(1)
    expect(stepIndex(matches, { row: 2, offset: 0 }, 1, true)).toBe(2)
    expect(stepIndex(matches, { row: 2, offset: 10 }, 1, true)).toBe(0)
  })

  it('goes back from a place, and past the first round to the last', () => {
    expect(stepIndex(matches, { row: 2, offset: 10 }, -1)).toBe(1)
    expect(stepIndex(matches, { row: 0, offset: 5 }, -1)).toBe(2)
  })

  it('starts at either end with no place, and gives -1 with no matches', () => {
    expect(stepIndex(matches, null, 1)).toBe(0)
    expect(stepIndex(matches, null, -1)).toBe(2)
    expect(stepIndex([], null, 1)).toBe(-1)
  })
})

describe('replaceMatches', () => {
  it('replaces each match as typed, or with groups for a regular expression', () => {
    expect(replaceMatches('a cat, a cat', [{ from: 2, to: 5 }, { from: 9, to: 12 }], query('cat'), 'dog')).toBe('a dog, a dog')
    const q = query('(\\d)\\.(\\d)', { regexp: true })
    expect(replaceMatches('see 1.2', [{ from: 4, to: 7 }], q, '$1-$2')).toBe('see 1-2')
  })
})
