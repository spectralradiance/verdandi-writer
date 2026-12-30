// Finding a word being said in the text it came from: what a voice is given can be spelled
// differently (see pronounce.ts), and has its whitespace evened out.

const TOKEN = /\S+/g

/** [start, end) of each run of non-space characters. */
const tokens = (text: string) => [...text.matchAll(TOKEN)].map((match) => ({ word: match[0], key: plain(match[0]), start: match.index, end: match.index + match[0].length }))

/** A word as its letters alone, to tell it is the same with other accents or punctuation. */
const plain = (word: string) => word.normalize('NFD').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase() || word

const LETTER = /[\p{L}\p{N}\p{M}]/u

/** [start, end) without the punctuation at either side; null when there is nothing else. */
function trimmed(text: string, start: number, end: number): [number, number] | null {
  while (start < end && !LETTER.test(text[start])) start += 1
  while (end > start && !LETTER.test(text[end - 1])) end -= 1
  return start < end ? [start, end] : null
}

/**
 * Where the words of `said` are in `text`: a function from a word's place in the one to its
 * place in the other. Words that were respelled share the words they stand for.
 */
export function wordPlaces(text: string, said: string): (start: number, end: number) => [number, number] | null {
  if (text === said) return (start, end) => trimmed(text, start, end)
  const from = tokens(said)
  const to = tokens(text)
  // The longest run of words the two have in common, in order.
  const common = Array.from({ length: from.length + 1 }, () => new Array<number>(to.length + 1).fill(0))
  for (let i = from.length - 1; i >= 0; i -= 1) {
    for (let j = to.length - 1; j >= 0; j -= 1) {
      common[i][j] = from[i].key === to[j].key ? common[i + 1][j + 1] + 1 : Math.max(common[i + 1][j], common[i][j + 1])
    }
  }
  /** For each word said, the first and last word of the text it stands for. */
  const places: ([number, number] | null)[] = []
  const share = (i: number, iEnd: number, j: number, jEnd: number) => {
    const count = iEnd - i
    const size = jEnd - j
    for (let k = 0; k < count; k += 1) {
      places.push(size === 0 ? null : [j + Math.floor((k * size) / count), j + Math.max(Math.ceil(((k + 1) * size) / count) - 1, Math.floor((k * size) / count))])
    }
  }
  let [i, j, iFrom, jFrom] = [0, 0, 0, 0]
  while (i < from.length && j < to.length) {
    if (from[i].key === to[j].key) {
      share(iFrom, i, jFrom, j)
      places.push([j, j])
      i += 1
      j += 1
      iFrom = i
      jFrom = j
    } else if (common[i + 1][j] >= common[i][j + 1]) i += 1
    else j += 1
  }
  share(iFrom, from.length, jFrom, to.length)

  return (start, end) => {
    const index = from.findIndex((token) => token.end > start && token.start < end)
    const place = places[index]
    if (!place) return null
    const [first, last] = [to[place[0]], to[place[1]]]
    // Part of an unchanged word ("well" in "well-being") stays that part.
    if (first === last && first.word === from[index].word) {
      const shift = first.start - from[index].start
      return trimmed(text, start + shift, Math.min(end, from[index].end) + shift)
    }
    return trimmed(text, first.start, last.end)
  }
}

/** Where a place in `raw`, with its whitespace evened out and its ends trimmed, is in `raw` itself. */
export function rawRange(raw: string, start: number, end: number): [number, number] | null {
  let at = 0
  let from = -1
  let spaced = true
  for (let index = 0; index < raw.length; index += 1) {
    const space = /\s/.test(raw[index])
    if (space && spaced) continue
    spaced = space
    if (at === start) from = index
    if (at === end - 1 && from >= 0) return [from, index + 1]
    at += 1
  }
  return null
}
