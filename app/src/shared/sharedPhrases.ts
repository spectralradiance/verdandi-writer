// The phrases a text has in common with a draft (the Statistics dialog's Compare
// tab): runs of words that are in both, however the sentences around them changed.
// It only finds where they are. Whose words they were first, it can't know.

import { stripComments } from './comments'
import { splitSections } from './document'
import { layerText } from './layerStats'
import type { LayerNames } from './notes'

/** The fewest words in a row that count as a phrase. */
export const PHRASE_WORDS = 6

export interface SharedPhrase {
  /** Where it is in the section's text as shown (`SectionPhrases.text`). */
  from: number
  to: number
  words: number
  /** The section of the draft it is in: this one's own if it is there, else the first that has it. */
  source: string | null
}

export interface SectionPhrases {
  title: string | null
  line: number
  /** The section's text, without its comments' marks. */
  text: string
  phrases: SharedPhrase[]
  /** Words in the phrases. */
  words: number
}

interface Word {
  key: string
  from: number
  to: number
}

const WORD = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu

/** Words as they are compared: capitals, punctuation, line breaks and Markdown make no difference. */
function wordsOf(text: string): Word[] {
  return [...text.matchAll(WORD)].map((match) => ({ key: match[0].toLowerCase().replaceAll('’', "'"), from: match.index, to: match.index + match[0].length }))
}

const opening = (words: readonly Word[], at: number) => words.slice(at, at + PHRASE_WORDS).map((word) => word.key).join(' ')

/** The phrases of `layer` that are also in `draft`, anywhere in it, for each section that has any text (or only section `id`). */
export function sharedPhrases(text: string, names: LayerNames, draft: string, layer: string, id?: string): SectionPhrases[] {
  const sections = splitSections(text, names)
  const own = sections.flatMap((section, index) => {
    if (id !== undefined && section.id !== id) return []
    const content = stripComments(layerText(section, layer, names))
    return [{ index, title: section.title, line: section.line, text: content, words: wordsOf(content) }]
  }).filter((section) => section.words.length > 0)

  // The draft is the long one: only the places where one of the text's own phrases could start are kept.
  const starts = new Map<string, { section: number; at: number }[]>()
  for (const section of own) {
    for (let at = 0; at + PHRASE_WORDS <= section.words.length; at += 1) starts.set(opening(section.words, at), [])
  }
  const drafts = starts.size === 0 ? [] : sections.map((section) => wordsOf(stripComments(layerText(section, draft, names))))
  drafts.forEach((words, section) => {
    for (let at = 0; at + PHRASE_WORDS <= words.length; at += 1) starts.get(opening(words, at))?.push({ section, at })
  })

  return own.map(({ index, title, line, text: content, words }) => {
    const phrases: SharedPhrase[] = []
    let at = 0
    while (at + PHRASE_WORDS <= words.length) {
      let length = 0
      let source = -1
      for (const place of starts.get(opening(words, at)) ?? []) {
        const other = drafts[place.section]
        let run = PHRASE_WORDS
        while (at + run < words.length && words[at + run].key === other[place.at + run]?.key) run += 1
        if (run > length || (run === length && place.section === index)) {
          length = run
          source = place.section
        }
      }
      if (length === 0) {
        at += 1
        continue
      }
      phrases.push({ from: words[at].from, to: words[at + length - 1].to, words: length, source: sections[source].title })
      at += length
    }
    return { title, line, text: content, phrases, words: phrases.reduce((sum, phrase) => sum + phrase.words, 0) }
  })
}
