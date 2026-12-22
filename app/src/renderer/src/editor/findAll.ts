// Find across every section of a section document (SectionGrid), not only the box that has the focus:
// the matches of one layer in all its sections, in order, so the find box can count them ("3 of 41")
// and step from one section to the next. The highlighting itself is each editor's own (find.ts).

import { type FindQuery, MATCH_LIMIT } from './find'

export interface Match {
  /** Which section, by its place in the document. */
  row: number
  from: number
  to: number
}

/** A place in the document to step from: a section and an offset in its text. */
export interface Place {
  row: number
  offset: number
}

const WORD = '[\\p{L}\\p{N}_]'

/** The query as a regular expression (as CodeMirror's search reads it), null when empty, 'invalid' when it can't be one. */
export function queryPattern(query: FindQuery | null): RegExp | null | 'invalid' {
  if (!query || !query.text) return null
  let source = query.regexp ? query.text : query.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  if (query.wholeWord) source = `(?<!${WORD})(?:${source})(?!${WORD})`
  try {
    return new RegExp(source, `gmu${query.caseSensitive ? '' : 'i'}`)
  } catch {
    return 'invalid'
  }
}

/** Every match in each text, in document order, up to `MATCH_LIMIT` in all. */
export function findMatches(texts: readonly (string | null)[], pattern: RegExp): Match[] {
  const found: Match[] = []
  texts.forEach((text, row) => {
    if (text === null || found.length >= MATCH_LIMIT) return
    pattern.lastIndex = 0
    for (const match of text.matchAll(pattern)) {
      if (match[0].length === 0) continue
      found.push({ row, from: match.index, to: match.index + match[0].length })
      if (found.length >= MATCH_LIMIT) break
    }
  })
  return found
}

const before = (a: Place, b: Place) => a.row < b.row || (a.row === b.row && a.offset < b.offset)

/**
 * The match to go to from `place`: going forward, the first that starts at or after it (after it, if
 * `strict`); going back, the last that starts before it. Past either end it wraps round. -1 when none.
 */
export function stepIndex(matches: readonly Match[], place: Place | null, direction: 1 | -1, strict = false): number {
  if (matches.length === 0) return -1
  if (!place) return direction === 1 ? 0 : matches.length - 1
  if (direction === 1) {
    const index = matches.findIndex((match) => {
      const start = { row: match.row, offset: match.from }
      return strict ? before(place, start) : !before(start, place)
    })
    return index < 0 ? 0 : index
  }
  for (let index = matches.length - 1; index >= 0; index -= 1) {
    if (before({ row: matches[index].row, offset: matches[index].from }, place)) return index
  }
  return matches.length - 1
}

/** What one match becomes: the replacement as typed, or with $1 and the like filled in for a regular expression. */
export function replacementFor(text: string, match: { from: number; to: number }, query: FindQuery, replacement: string): string {
  if (!query.regexp) return replacement
  const pattern = queryPattern(query)
  if (!(pattern instanceof RegExp)) return replacement
  const single = new RegExp(pattern.source, pattern.flags.replace('g', ''))
  return text.slice(match.from, match.to).replace(single, replacement)
}

/** A text with the given matches (all in it, in order) replaced. */
export function replaceMatches(text: string, matches: readonly { from: number; to: number }[], query: FindQuery, replacement: string): string {
  let result = ''
  let last = 0
  for (const match of matches) {
    result += text.slice(last, match.from) + replacementFor(text, match, query, replacement)
    last = match.to
  }
  return result + text.slice(last)
}
