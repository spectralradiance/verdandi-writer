// A reply as it streams in, cut into pieces to say as soon as each is complete.

import { speakableText, speechSegments } from './speech'

const blank = (match: string) => match.replace(/[^\n]/g, ' ')

/** Without code blocks, which make no sense aloud; as long as it was, so offsets carry over. */
const withoutCode = (markdown: string) => markdown.replace(/^[ \t]*(```|~~~)[\s\S]*?(?:^[ \t]*\1[^\n]*$|$(?![\s\S]))/gm, blank)

/** A table still being written: until its second line it doesn't read as one. */
const OPEN_TABLE = /(?:^|\n)(?:[ \t]*\|[^\n]*(?:\n|$))+$/

/** Fewer characters than this sound clipped on their own. */
const WORTH_SAYING = 20

const sentences = new Intl.Segmenter(undefined, { granularity: 'sentence' })

/** How much of the text is sentences that another has followed. Line breaks are only wrapping, but would count as ends. */
const finished = (text: string) => [...sentences.segment(text.replace(/\s/g, ' '))].at(-1)?.index ?? 0

/**
 * The pieces to say in `markdown` after `from`, and where the next call starts. Until the
 * reply is `done`, its last piece waits: more of the sentence may be coming.
 */
export function replyPieces(markdown: string, from: number, done: boolean): { pieces: { text: string; pause?: number }[]; next: number } {
  let text = withoutCode(markdown)
  if (!done) text = text.slice(0, OPEN_TABLE.exec(text)?.index ?? text.length)
  const segments = speechSegments(0, text).filter((segment) => segment.end > from)
  const said = speakableText(text)
  const last = done ? undefined : segments.pop()
  if (last) {
    // The splitter joins a short sentence to its neighbour; the start of the next one is no reason to wait.
    const end = last.start + finished(said.slice(last.start, last.end))
    if (end - Math.max(from, last.start) >= WORTH_SAYING) segments.push({ ...last, end, text: said.slice(last.start, end).replace(/\s+/g, ' ').trim(), pause: undefined })
  }
  const pieces = segments.flatMap((segment) => {
    // A short sentence can join the one before it after that has been said: only the rest is new.
    const words = segment.start >= from ? segment.text : said.slice(from, segment.end).replace(/\s+/g, ' ').trim()
    return /[\p{L}\p{N}]/u.test(words) ? [{ text: words, ...(segment.pause ? { pause: segment.pause } : {}) }] : []
  })
  return { pieces, next: segments.at(-1)?.end ?? from }
}
