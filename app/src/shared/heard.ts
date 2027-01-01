// What was heard, made ready to use: Whisper's text without what nobody said, and whether
// it was only the reply being spoken, or a word to stop it.

/** Whisper, given a noise or near silence, writes what its training videos ended with. */
const NOBODY_SAID = /^(?:you|bye|thank(?:s| you)(?: (?:so|very) much)? for (?:watching|listening)|(?:please )?(?:like and )?subscribe.*|subtitles (?:by|provided).*|transcri(?:bed|ption) by.*)$/i

const plain = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/['’]/g, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean)

/** A transcript without sound notes ("[BLANK_AUDIO]", "(music)", "♪") or invented endings; '' when nothing was said. */
export function cleanTranscript(text: string): string {
  const said = text.replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]*\*|[♪♫]/g, ' ').replace(/\s+/g, ' ').trim()
  if (!/[\p{L}\p{N}]/u.test(said) || NOBODY_SAID.test(said.replace(/[.!?,\s]+$/, ''))) return ''
  return said
}

/**
 * Whether what was heard is the reply itself, picked up from the speakers: most of its pairs
 * of words are in what was being said. One or two words are too few to tell, and count as the writer's.
 */
export function isEcho(heard: string, said: string): boolean {
  const pairs = (words: string[]) => words.slice(1).map((word, index) => `${words[index]} ${word}`)
  const words = plain(heard)
  if (words.length < 3) return false
  const spoken = new Set(pairs(plain(said)))
  const mine = pairs(words)
  return mine.filter((pair) => spoken.has(pair)).length / mine.length >= 0.6
}

/** Whether it only asks the voice to stop, and isn't a message. */
export function onlyStops(heard: string): boolean {
  return /^(?:(?:ok|okay|please|no|wait|stop|pause|quiet|enough|hold on|hang on|be quiet|stop talking|thats enough|one (?:moment|second)|just a (?:moment|second))(?: |$))+$/.test(plain(heard).join(' '))
    && !/^(?:ok|okay|no|please)(?: (?:ok|okay|no|please))*$/.test(plain(heard).join(' '))
}

/** Dictated words put into `text` in place of [start, end), with a space where one is needed; `caret` is after them. */
export function insertDictation(text: string, start: number, end: number, words: string): { text: string; caret: number } {
  const before = text.slice(0, start)
  const after = text.slice(end)
  const put = `${before && !/\s$/.test(before) ? ' ' : ''}${words}${after && !/^[\s.,;:!?)]/.test(after) ? ' ' : ''}`
  return { text: before + put + after, caret: before.length + put.length }
}
