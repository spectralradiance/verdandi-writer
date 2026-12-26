// "Ask my notes": what the panel and the main process share, and the checking of quotes.

export type NotesMode = 'words' | 'exact'

export interface NotesFolder {
  path: string
  /** Searched now; a folder that is off keeps its place in the list. */
  on: boolean
}

export interface NotesPassage {
  id: number
  path: string
  /** 1-based line where it starts. */
  line: number
  /** Word for word as it is in the file. */
  text: string
}

export interface NotesResults {
  passages: NotesPassage[]
  /** Everything that matched, copies left out; `passages` holds the best of them. */
  total: number
  /** More matched than were counted. */
  capped: boolean
}

export interface NotesState {
  folders: NotesFolder[]
  /** Files left out of the index, and why. */
  skipped: { path: string; reason: string; sensitive: boolean }[]
  /** Files held back at first that the writer let in. */
  allowed: string[]
  files: number
  indexing: { done: number; total: number } | null
  /** Models Ollama runs on this computer; null when Ollama can't be reached. */
  models: string[] | null
  model: string | null
  /** Why no model can be used, in a sentence. */
  problem: string | null
}

export type NotesEvent =
  | { type: 'start'; model: string; used: number[] }
  | { type: 'text'; text: string }
  | { type: 'done'; cut: boolean }
  | { type: 'error'; message: string }

/** Lower case, plain quotes and dashes, single spaces: what "the same words" means here. */
export function normalizeText(text: string): string {
  return text.normalize('NFKC').toLowerCase()
    .replace(/[‘’‚‛`´]/g, "'")
    .replace(/[“”„‟«»]/g, '"')
    .replace(/[‐‑‒–—―]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
}

/** The words alone, in order: a quote may drop emphasis or a comma and still be word for word. */
const wordsOnly = (text: string) => ` ${normalizeText(text).replace(/(?<=\p{L})'(?=\p{L})/gu, '’').replace(/[^\p{L}\p{N}’]+/gu, ' ').trim()} `

export type AnswerPart =
  | { kind: 'text'; text: string }
  /** [3] in the answer; `passage` is an index into the passages, null when there is no such number. */
  | { kind: 'cite'; text: string; passage: number | null }
  /** `passage` is where the words were found, null when they are in none of them. */
  | { kind: 'quote'; text: string; passage: number | null }

/** Which passage holds the quote word for word. An ellipsis joins pieces that must each be there, in order. */
export function findQuote(quote: string, passages: readonly string[]): number | null {
  const pieces = quote.split(/\.{3,}|…|\[[^\]]*\]/).map(wordsOnly).filter((piece) => piece.trim())
  if (!pieces.length) return null
  for (let index = 0; index < passages.length; index += 1) {
    const text = wordsOnly(passages[index])
    let from = 0
    const held = pieces.every((piece) => {
      const at = text.indexOf(piece, from)
      // The next piece may start at the space this one ends with.
      if (at >= 0) from = at + piece.length - 1
      return at >= 0
    })
    if (held) return index
  }
  return null
}

/** Splits one line of the answer into plain words, citations and quotes, each quote looked up in the passages. */
export function answerParts(line: string, passages: readonly string[]): AnswerPart[] {
  const parts: AnswerPart[] = []
  const plain = (text: string) => {
    if (text) parts.push({ kind: 'text', text })
  }
  let last = 0
  for (const match of line.matchAll(/“[^”]+”|"[^"]+"|\[\d+(?:\s*,\s*\d+)*\]/g)) {
    plain(line.slice(last, match.index))
    last = match.index + match[0].length
    if (match[0].startsWith('[')) {
      for (const number of match[0].match(/\d+/g) ?? []) {
        const index = Number(number) - 1
        parts.push({ kind: 'cite', text: number, passage: index >= 0 && index < passages.length ? index : null })
      }
    } else {
      parts.push({ kind: 'quote', text: match[0], passage: findQuote(match[0].slice(1, -1), passages) })
    }
  }
  plain(line.slice(last))
  return parts
}
