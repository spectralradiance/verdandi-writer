/**
 * Questions typed in the Words panel's search box ("other words for summer",
 * "adjectives that start with t and describe a color", "etymology of truth and
 * trust"), read by rule so they are answered from the local dictionary. A
 * question with any part that isn't understood is no question here at all,
 * rather than one answered with that part ignored.
 */

import type { EtymologyStep } from './etymology'

export interface WordFilters {
  starts?: string
  ends?: string
  contains?: string
  letters?: number
}

export type WordQuestion =
  | { kind: 'similar' | 'opposite'; word: string; filters: WordFilters }
  | { kind: 'origin'; words: string[] }
  /** `pos` as the dictionary stores it, or null for any. */
  | { kind: 'find'; pos: string | null; topic: string | null; filters: WordFilters }

export interface FoundWord {
  word: string
  pos: string | null
  gloss: string
}

export interface WordGroup {
  label: string
  /** The sense the words go with, or how they were found. */
  note: string | null
  words: FoundWord[]
  /** How many there were before the list was cut to a readable length. */
  total: number
  /** Whether the words can stand in for the one asked about. */
  replaceable: boolean
}

export interface WordOrigin {
  word: string
  /** Newest first, from the entry's prose. */
  steps: (EtymologyStep & { gloss: string | null })[]
  prose: string
  /** Other etymologies recorded for the same spelling. */
  others: number
}

export interface WordAnswer {
  summary: string
  groups: WordGroup[]
  origins: WordOrigin[]
}

const POS: Record<string, string | null> = {
  word: null, adjective: 'adj', noun: 'noun', verb: 'verb', adverb: 'adv', preposition: 'prep', conjunction: 'conj',
  pronoun: 'pron', interjection: 'intj', proverb: 'proverb', phrase: 'phrase', name: 'name',
}

const NUMBERS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve']

function count(text: string): number | null {
  const value = /^\d{1,2}$/.test(text) ? Number(text) : NUMBERS.indexOf(text.toLowerCase())
  return value > 0 ? value : null
}

/** A word or short phrase, without quotes, articles or "the word"; null when it is anything longer. */
function term(text: string): string | null {
  const cleaned = text.replace(/["“”‘]|^'|['’]$/g, '').trim()
    .replace(/^(?:the\s+)?(?:words?|terms?)\s+(?=\S)/i, '').replace(/^(?:an?|the)\s+(?=\S)/i, '').trim()
  return /^[\p{L}\p{M}\p{N}'’-]+(?: [\p{L}\p{M}\p{N}'’-]+){0,3}$/u.test(cleaned) ? cleaned : null
}

const LETTERS = String.raw`(?:the\s+letters?\s+|(?:an?|the)\s+(?=["“']?\p{L}["”']?(?:[\s,]|$)))?["“']?-?([\p{L}][\p{L}'-]*?)-?["”']?(?=[\s,]|$)`
const clause = (verbs: string) => new RegExp(String.raw`^(?:${verbs})\s+${LETTERS}`, 'iu')
const STARTS = clause(String.raw`(?:starts?|starting|begins?|beginning)\s+with`)
const ENDS = clause(String.raw`(?:ends?|ending)\s+(?:with|in)`)
const CONTAINS = clause('contains?|containing')
const LENGTH = /^(?:(?:has|have|having|with|of)\s+)?(\w+)\s+letters?(?:\s+long)?(?=[\s,]|$)/i
const TOPIC = /^(?:describ(?:e|es|ing)|mean(?:s|ing)?|about|for|(?:relat(?:e|es|ed|ing)|refer(?:s|ring)?)\s+to|(?:have\s+)?to\s+do\s+with|express(?:es|ing)?|denot(?:e|es|ing)|associated\s+with)\s+(.+?)(?=(?:,|\s+and|\s+that|\s+which|\s)\s*(?:and\s+)?(?:that\s+|which\s+)?(?:start(?:s|ing)?|begin(?:s|ning)?|end(?:s|ing)?|contain(?:s|ing)?|(?:has|have|having|with)\s+\w+\s+letters?)\b|$)/i

function parseClauses(text: string, letters: number | null): { topic: string | null; filters: WordFilters } | null {
  const filters: WordFilters = letters ? { letters } : {}
  let topic: string | null = null
  let rest = text.trim()
  while (rest) {
    rest = rest.replace(/^(?:(?:,|(?:and|that|which|also|are|is)(?=\s))\s*)+/i, '')
    let match: RegExpExecArray | null
    if ((match = STARTS.exec(rest)) && !filters.starts) filters.starts = match[1].toLowerCase()
    else if ((match = ENDS.exec(rest)) && !filters.ends) filters.ends = match[1].toLowerCase()
    else if ((match = CONTAINS.exec(rest)) && !filters.contains) filters.contains = match[1].toLowerCase()
    else if ((match = LENGTH.exec(rest)) && !filters.letters && count(match[1])) filters.letters = count(match[1]) ?? undefined
    else if ((match = TOPIC.exec(rest)) && !topic) {
      topic = term(match[1])?.toLowerCase() ?? null
      if (!topic) return null
    } else return null
    rest = rest.slice(match[0].length).trim()
  }
  return topic || Object.keys(filters).length > 0 ? { topic, filters } : null
}

/** The word asked about, with any "that start with s" after it. */
function parseTarget(kind: 'similar' | 'opposite', text: string): WordQuestion | null {
  const [, target, clauses] = /^(.+?)(?:\s+(?:that|which)\s+(.+))?$/i.exec(text) ?? []
  const word = target ? term(target) : null
  if (!word) return null
  if (!clauses) return { kind, word, filters: {} }
  const parsed = parseClauses(clauses, null)
  return parsed && !parsed.topic ? { kind, word, filters: parsed.filters } : null
}

const ORIGIN = [
  /^(?:compare\s+(?:the\s+)?)?(?:etymolog(?:y|ies|ical)|origins?|roots?|derivations?)(?:\s+(?:link|connection|relationship|roots?|origins?|history|comparison|summary))?s?\s+(?:of|for|between|behind)\s+(.+)$/i,
  /^(.+?)\s+etymolog(?:y|ies)$/i,
  /^where\s+(?:do|does|did)\s+(.+?)\s+come\s+from$/i,
  /^(?:how\s+)?(?:are|is)\s+(.+?\s+(?:and|related\s+to)\s+.+?)(?:\s+related)?$/i,
]
const SIMILAR = [
  /^(?:(?:other|another|different|alternative|alternate|more|similar|better)\s+)*(?:words?|terms?|names?)\s+(?:for|like|similar\s+to|(?:that|which)\s+means?|meaning)\s+(.+)$/i,
  /^(?:other|another|different|more|better)\s+ways?\s+(?:to\s+say|of\s+saying)\s+(.+)$/i,
  /^synonyms?\s+(?:of|for|to)\s+(.+)$/i,
  /^(.+?)\s+synonyms?$/i,
]
const OPPOSITE = [
  /^(?:antonyms?|opposites?)\s+(?:of|for|to)\s+(.+)$/i,
  /^words?\s+opposite\s+(?:of|to)\s+(.+)$/i,
  /^(.+?)\s+antonyms?$/i,
]

const firstMatch = (patterns: RegExp[], text: string) => {
  for (const pattern of patterns) {
    const match = pattern.exec(text)
    if (match) return match[1]
  }
  return null
}

export function parseWordQuestion(text: string): WordQuestion | null {
  const asked = text.normalize('NFC').replace(/\s+/g, ' ').trim().replace(/\s*[?.!]+$/, '')
  if (!asked.includes(' ') || asked.length > 200 || /^word for word$/i.test(asked)) return null
  const body = asked
    .replace(/^(?:(?:what|which)(?:\s+(?:are|is))?|what['’]s|give\s+me|show\s+me|list|find(?:\s+me)?|tell\s+me)\s+/i, '')
    .replace(/^(?:(?:all|some|any|the|an?|few)\s+)+/i, '')

  const origin = firstMatch(ORIGIN, body)
  if (origin) {
    const words = origin.replace(/^(?:the\s+)?words?\s+/i, '').split(/\s*(?:,|&|\band\b|\bversus\b|\bvs\b\.?|\brelated\s+to\b)\s*/i).filter(Boolean).map(term)
    return words.length > 0 && words.length <= 4 && words.every((word) => word !== null) ? { kind: 'origin', words: [...new Set(words)] } : null
  }
  const opposite = firstMatch(OPPOSITE, body)
  if (opposite) return parseTarget('opposite', opposite)
  const similar = firstMatch(SIMILAR, body)
  if (similar) return parseTarget('similar', similar)

  const find = /^(?:(\w+)[- ]letter\s+)?([a-z]+?)s?(?:\s+(.*))?$/i.exec(body)
  const pos = find?.[2].toLowerCase()
  if (!find || !pos || !Object.hasOwn(POS, pos)) return null
  const letters = find[1] ? count(find[1]) : null
  if (find[1] && !letters) return null
  const clauses = parseClauses(find[3] ?? '', letters)
  return clauses ? { kind: 'find', pos: POS[pos], ...clauses } : null
}

/** The answer as text, for the AI to work from. */
export function describeAnswer(answer: WordAnswer | null): string {
  if (!answer) return 'Nothing: the question was not one the dictionary could be searched for.'
  const groups = answer.groups.map((group) => [
    `### ${group.label}${group.note ? ` (${group.note})` : ''}`,
    ...group.words.slice(0, 40).map((found) => `- ${found.word}${found.pos ? ` (${found.pos})` : ''}${found.gloss ? `: ${found.gloss}` : ''}`),
  ].join('\n'))
  const origins = answer.origins.map((origin) => `### Etymology of ${origin.word}\n${origin.prose || 'None recorded.'}`)
  return [answer.summary, ...groups, ...origins].join('\n\n')
}
