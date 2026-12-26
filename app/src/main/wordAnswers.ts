import { type Etymology, etymologyChain, etymologyPointers, parseEtymology } from '../shared/etymology'
import type { DictionaryEntry } from '../shared/ipc'
import type { FoundWord, WordAnswer, WordFilters, WordGroup, WordOrigin, WordQuestion } from '../shared/wordQuestion'
import type { Dictionary, GlossRow } from './dictionary'

/** Answers questions about words (shared/wordQuestion.ts) from the local dictionary alone. */

const SHOWN = 60
/** Entries that only point at another form of a word, or stand for a longer name. */
const FORM_OF = /^(?:\([^)]*\)\s*)?(?:[\w-]+[\s,]+){0,6}(?:form|spelling|plural|participle|tense|past|indicative|misspelling|comparative|superlative|initialism|abbreviation|acronym|ellipsis|clipping|case|singular)\s+(?:[\w-]+\s+){0,3}of\b/i
const POS_NAMES: Record<string, string> = {
  adj: 'adjectives', noun: 'nouns', verb: 'verbs', adv: 'adverbs', prep: 'prepositions', conj: 'conjunctions', pron: 'pronouns',
  intj: 'interjections', proverb: 'proverbs', phrase: 'phrases', name: 'names',
}

const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function passes(word: string, filters: WordFilters): boolean {
  const text = plain(word)
  return (!filters.starts || text.startsWith(plain(filters.starts)))
    && (!filters.ends || text.endsWith(plain(filters.ends)))
    && (!filters.contains || text.includes(plain(filters.contains)))
    && (!filters.letters || (/^\p{L}+$/u.test(text) && text.length === filters.letters))
}

/** Spellings a definition may use for a topic: color/colour, gray/grey, walking/walk, boats/boat. */
export function topicForms(topic: string): string[] {
  const forms = new Set([topic])
  const add = (from: RegExp, ...to: string[]) => {
    for (const form of [...forms]) if (from.test(form)) for (const ending of to) forms.add(form.replace(from, ending))
  }
  if (/[^s]s$/.test(topic) && topic.length > 3) add(/s$/, '')
  if (/ing$/.test(topic) && topic.length > 5) {
    add(/([^aeiou])\1ing$/, '$1')
    add(/ing$/, '', 'e')
  }
  add(/or$/, 'our')
  if (topic.length >= 5) add(/our$/, 'or')
  add(/\bgray\b/, 'grey')
  add(/\bgrey\b/, 'gray')
  return [...forms]
}

/**
 * Whether a definition says the word *is* one of the topic, not just that the topic comes up in it.
 * `strict` is for near-synonyms: "the season of summer", but not "a drink made in summer".
 */
export function definesTopic(gloss: string, forms: string[], strict = false): boolean {
  const topic = `(?:${forms.map(escape).join('|')})`
  const asNoun = new RegExp(`^(?:${strict ? "(?!(?:in|during|by|from|and|for|with|at|on|before|after|not|non)\\b)[\\w'’-]+\\s+){0,5}" : "[\\w'’-]+,?\\s+){0,7}"}${topic}(?=$|,|\\s+(?:of|like|similar)\\b)`, 'i')
  const asVerb = new RegExp(`^to (?:\\w+ly )?${topic}\\b`, 'i')
  return gloss.split(/[;.:()]\s*/).some((part) => asNoun.test(part.trim()) || asVerb.test(part.trim()))
}

const toFound = (row: GlossRow, gloss?: string): FoundWord => ({ word: row.word, pos: row.pos, gloss: gloss ?? row.gloss.split(' | ')[0] })

function distinct(words: FoundWord[], except: string[] = []): FoundWord[] {
  const seen = new Set(except.map((word) => word.toLowerCase()))
  return words.filter(({ word }) => {
    const key = word.toLowerCase()
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function group(label: string, note: string | null, words: FoundWord[], replaceable = false): WordGroup {
  return { label, note, words: words.slice(0, SHOWN), total: words.length, replaceable }
}

const quoted = (word: string) => `“${word}”`

/** "that start with “t” and have 5 letters", or nothing. */
function describeFilters(filters: WordFilters): string {
  const parts = [
    filters.starts && `start with ${quoted(filters.starts)}`,
    filters.ends && `end with ${quoted(filters.ends)}`,
    filters.contains && `contain ${quoted(filters.contains)}`,
    filters.letters && `have ${filters.letters} letters`,
  ].filter(Boolean)
  return parts.length ? ` that ${parts.join(' and ')}` : ''
}

function answerFind(dictionary: Dictionary, question: Extract<WordQuestion, { kind: 'find' }>): WordAnswer {
  const { pos, topic, filters } = question
  const forms = topic ? topicForms(topic) : []
  const wanted = (row: GlossRow) => /^\p{L}[\p{L}\p{M}'’ -]*$/u.test(row.word) && passes(row.word, filters)
    && (pos ? row.pos === pos : row.pos !== 'name') && !FORM_OF.test(row.gloss)
  const { rows, cut } = dictionary.findGlosses({ pos, forms, filters })
  const kept = rows.filter(wanted)
  const many = pos ? POS_NAMES[pos] : 'words'
  const what = `${many}${describeFilters(filters)}`
  const total = (words: number) => `${cut ? 'At least ' : ''}${words.toLocaleString('en')}`

  if (!topic) {
    const words = distinct(kept.map((row) => toFound(row)))
    return {
      summary: words.length ? `${total(words.length)} ${what}.` : `The dictionary has no ${what}.`,
      groups: words.length ? [group('Words', 'oldest Wiktionary entries first', words)] : [],
      origins: [],
    }
  }

  const defined: { id: number; found: FoundWord }[] = []
  const mentioned: FoundWord[] = []
  for (const row of kept) {
    const sense = row.gloss.split(' | ').find((gloss) => definesTopic(gloss, forms))
    if (sense) defined.push({ id: row.id, found: toFound(row, sense) })
    else mentioned.push(toFound(row))
  }
  // An adjective's own definition may not name the topic ("tan: Yellowish-brown") where the noun's does ("A light, brown-like colour").
  if (pos === 'adj') {
    for (const row of dictionary.findGlosses({ pos: 'noun', forms, filters }).rows) {
      if (row.pos !== 'noun' || !passes(row.word, filters) || !row.gloss.split(' | ').some((gloss) => definesTopic(gloss, forms))) continue
      const adjective = dictionary.lookup(row.word).find((entry) => entry.word === row.word && entry.pos === 'adj')
      const gloss = adjective?.senses[0]?.glosses.join('; ')
      if (adjective && gloss && !FORM_OF.test(gloss)) defined.push({ id: adjective.id, found: { word: row.word, pos: 'adj', gloss } })
    }
  }
  const words = distinct(defined.sort((a, b) => a.id - b.id).map(({ found }) => found))
  const others = distinct(mentioned, words.map(({ word }) => word))
  const groups = [
    ...(words.length ? [group('Closest', `defined by ${quoted(topic)}`, words)] : []),
    ...(others.length ? [group('Also mention it', `${quoted(topic)} comes up in the definition`, others)] : []),
  ]
  const summary = words.length
    ? `${total(words.length)} ${what}, defined by ${quoted(topic)}: ${words.slice(0, 6).map(({ word }) => word).join(', ')}${words.length > 6 ? '…' : '.'}`
    : `No ${what} are defined by ${quoted(topic)}${others.length ? `, but ${others.length.toLocaleString('en')} mention it.` : '.'}`
  return { summary, groups, origins: [] }
}

const firstGloss = (entry: DictionaryEntry) => entry.senses[0]?.glosses.join('; ') ?? ''

function answerRelated(dictionary: Dictionary, question: Extract<WordQuestion, { kind: 'similar' | 'opposite' }>): WordAnswer {
  const { kind, filters } = question
  const entries = dictionary.lookup(question.word)
  const word = entries[0]?.word ?? question.word
  const key = kind === 'similar' ? 'synonyms' : 'antonyms'
  const seen = [word]
  const listed: { entry: DictionaryEntry; group: WordGroup }[] = []
  for (const entry of entries) {
    const words = distinct(entry[key].filter((item) => passes(item, filters)).map((item) => ({ word: item, pos: null, gloss: '' })), seen)
    seen.push(...words.map((item) => item.word))
    if (words.length) listed.push({ entry, group: group(entry.pos ?? key, firstGloss(entry), words, true) })
  }

  // Words listed under the main sense come first; then words about it; then other words spelled the same (a summer beam).
  const main = listed.filter(({ entry }) => entry.etymology === entries[0]?.etymology)
  const others = listed.filter((item) => !main.includes(item))
  const groups = main.map((item) => item.group)
  if (kind === 'similar') {
    const forms = topicForms(word.toLowerCase())
    const about = dictionary.findGlosses({ pos: null, forms, filters }).rows
      .filter((row) => row.pos !== 'name' && passes(row.word, filters) && !FORM_OF.test(row.gloss))
      .flatMap((row) => {
        const sense = row.gloss.split(' | ').find((gloss) => definesTopic(gloss, forms, true))
        return sense ? [toFound(row, sense)] : []
      })
    const related = entries.filter((entry) => entry.etymology === entries[0].etymology)
      .flatMap((entry) => entry.related.filter((item) => passes(item, filters)).map((item) => ({ word: item, pos: null, gloss: '' })))
    const near = distinct([...about, ...related], seen)
    if (near.length) groups.push(group('Close to it', `defined by ${quoted(word)}, or listed as related`, near))
  }
  groups.push(...others.map((item) => item.group))

  const names = main.flatMap((item) => item.group.words.map((found) => found.word))
  const label = `${key}${describeFilters(filters)}`
  let summary = `${word}: ${names.slice(0, 6).join(', ')}${names.length > 6 ? '…' : '.'}`
  if (entries.length === 0) summary = `No entry for ${quoted(word)} in the local Wiktionary.`
  else if (names.length === 0) {
    summary = `Wiktionary lists no ${label} for ${quoted(word)}${others.length ? ' in its main sense' : ''}.`
      + (groups.length > others.length ? ' These come close to it.' : '')
  }
  return { summary, groups, origins: [] }
}

interface Traced {
  origin: WordOrigin
  etymology: Etymology
}

function trace(dictionary: Dictionary, asked: string): Traced {
  const entries = dictionary.lookup(asked)
  const word = entries[0]?.word ?? asked
  const texts = [...new Set(entries.map((entry) => entry.etymology).filter((text): text is string => Boolean(text)))]
  const etymology = parseEtymology(texts[0] ?? null, word)
  return { etymology, origin: { word, steps: etymologyChain(etymology.prose), prose: etymology.prose, others: Math.max(0, texts.length - 1) } }
}

const joined = (words: string[]) => (words.length < 3 ? words.join(' and ') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`)

function answerOrigin(dictionary: Dictionary, question: Extract<WordQuestion, { kind: 'origin' }>): WordAnswer {
  const traced = question.words.map((word) => trace(dictionary, word))
  const origins = traced.map(({ origin }) => origin)
  const names = joined(origins.map((origin) => origin.word))
  const missing = origins.filter((origin) => !origin.prose)
  if (missing.length) return { summary: `No etymology is recorded for ${joined(missing.map((origin) => quoted(origin.word)))}.`, groups: [], origins }
  if (traced.length === 1) {
    const oldest = origins[0].steps.at(-1)
    const summary = oldest
      ? `${names} goes back to ${oldest.language} ${oldest.term}${oldest.gloss ? ` (“${oldest.gloss}”)` : ''}.`
      : `Wiktionary’s account of ${names}:`
    return { summary, groups: [], origins }
  }

  // Affixes are left out: truth and health share "-th", which says nothing about either.
  const ancestors = traced.map(({ origin, etymology }) => [...origin.steps, ...etymology.tree.toReversed()]
    .filter((step) => step.language !== 'English' && !/^\*?-/.test(step.term)))
  const shared = ancestors[0].find((step) => ancestors.every((steps) => steps.some((other) => other.language === step.language && other.term === step.term)))
  if (shared) return { summary: `${names} share an ancestor: ${shared.language} ${shared.term}.`, groups: [], origins }

  const pointers = traced.map(({ origin, etymology }) => [origin.word.toLowerCase(), ...etymologyPointers(etymology, etymology.cognates ?? '')])
  const pivot = pointers[0].find((word) => pointers.every((words) => words.includes(word)))
  if (pivot) {
    const rest = origins.filter((origin) => origin.word.toLowerCase() !== pivot).map((origin) => origin.word)
    if (rest.length < origins.length) return { summary: `The ${rest.length > 1 ? 'entries' : 'entry'} for ${joined(rest)} ${rest.length > 1 ? 'lead' : 'leads'} to ${quoted(pivot)}.`, groups: [], origins }
    return { summary: `The entries for ${names} ${origins.length > 2 ? 'all' : 'both'} lead to ${quoted(pivot)}.`, groups: [], origins: [...origins, trace(dictionary, pivot).origin] }
  }
  return { summary: `These entries name no ancestor that ${names} share, which doesn’t rule one out.`, groups: [], origins }
}

export function answerWordQuestion(dictionary: Dictionary, question: WordQuestion): WordAnswer {
  if (question.kind === 'origin') return answerOrigin(dictionary, question)
  return question.kind === 'find' ? answerFind(dictionary, question) : answerRelated(dictionary, question)
}
