import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { etymologyChain, parseEtymology } from '../shared/etymology'
import { parseWordQuestion } from '../shared/wordQuestion'
import { Dictionary } from './dictionary'
import { answerWordQuestion, definesTopic, topicForms } from './wordAnswers'

interface Row { word: string; pos: string; gloss: string; etymology?: string; synonyms?: string[]; antonyms?: string[]; related?: string[] }

const TRUTH = 'Etymology tree\nProto-Indo-European *drewH-der.\nOld English trēowþ\nEnglish truth\nInherited from Middle English trouthe, from Old English trēowþ. By surface analysis, true + -th. Doublet of troth.'
const TRUST = 'From Middle English trust. Long considered a borrowing from Old Norse traust, but the vocalism is incompatible. Ultimately from Proto-Indo-European *deru- (“be firm”).\nCognates\nCognate with Dutch troost. More at true, tree.'
const ROWS: Row[] = [
  { word: 'summer', pos: 'noun', gloss: 'The warmest season.', etymology: 'From Old English sumor.', related: ['æstival'] },
  { word: 'summer', pos: 'noun', gloss: 'A horizontal beam.', etymology: 'From Latin sagma.', synonyms: ['summertree'] },
  { word: 'summertime', pos: 'noun', gloss: 'The period or season of summer.' },
  { word: 'summers', pos: 'noun', gloss: 'plural of summer' },
  { word: 'bland', pos: 'noun', gloss: 'A beverage made in summer.' },
  { word: 'tan', pos: 'noun', gloss: 'A light, brown-like colour.' },
  { word: 'tan', pos: 'adj', gloss: 'Yellowish-brown.' },
  { word: 'teal', pos: 'adj', gloss: 'Having a bluish-green colour.' },
  { word: 'thermochromic', pos: 'adj', gloss: 'That changes color on exposure to heat.' },
  { word: 'azure', pos: 'adj', gloss: 'Of a sky-blue color.' },
  { word: 'tinge', pos: 'noun', gloss: 'A small added amount of colour.' },
  { word: 'truth', pos: 'noun', gloss: 'True facts.', etymology: TRUTH },
  { word: 'trust', pos: 'noun', gloss: 'Confidence.', etymology: TRUST },
  { word: 'true', pos: 'adj', gloss: 'Factual.', etymology: 'From Middle English trewe.' },
  { word: 'regal', pos: 'adj', gloss: 'Kingly.', etymology: 'From Old French regal, from Latin rēgālis.' },
  { word: 'royal', pos: 'adj', gloss: 'Of a monarch.', etymology: 'From Old French roial, from Latin rēgālis.' },
  { word: 'brave', pos: 'adj', gloss: 'Courageous.', antonyms: ['timid', 'cowardly'] },
]

/** A database as this app builds it, or with the prototype script's columns. */
async function open(prototype: boolean): Promise<Dictionary> {
  const file = path.join(await mkdtemp(path.join(tmpdir(), 'verdandi-ask-')), 'wiktionary.db')
  const db = new DatabaseSync(file)
  db.exec(`
    CREATE TABLE entries (id INTEGER PRIMARY KEY, word TEXT NOT NULL, pos TEXT, etymology TEXT, data TEXT NOT NULL);
    CREATE VIRTUAL TABLE entries_fts USING fts5(${prototype ? 'word, etymology, glosses' : 'word, pos, gloss'}, tokenize = 'unicode61 remove_diacritics 2');
    CREATE INDEX entries_word ON entries (word);
  `)
  const entry = db.prepare('INSERT INTO entries VALUES (?, ?, ?, ?, ?)')
  const fts = db.prepare(`INSERT INTO entries_fts (rowid, word, ${prototype ? 'etymology, glosses' : 'pos, gloss'}) VALUES (?, ?, ?, ?)`)
  ROWS.forEach(({ word, pos, gloss, etymology = null, ...lists }, index) => {
    entry.run(index + 1, word, pos, etymology, JSON.stringify({ senses: [{ glosses: [gloss], examples: [] }], ...lists }))
    fts.run(index + 1, word, prototype ? etymology ?? '' : pos, gloss)
  })
  db.close()
  return new Dictionary(file)
}

describe.each([['this app’s database', false], ['the prototype’s database', true]])('answers from %s', (_name, prototype) => {
  let dictionary: Dictionary
  beforeAll(async () => { dictionary = await open(prototype) })
  afterAll(() => dictionary.close())

  const ask = (text: string) => {
    const question = parseWordQuestion(text)
    if (!question) throw new Error(`Not understood: ${text}`)
    const answer = answerWordQuestion(dictionary, question)
    return { ...answer, lists: answer.groups.map((group) => group.words.map((found) => found.word)) }
  }

  it('says when the main sense has no synonyms, and keeps those of a word spelled the same apart', () => {
    const answer = ask('other words for summer')
    expect(answer.summary).toBe('Wiktionary lists no synonyms for “summer” in its main sense. These come close to it.')
    expect(answer.lists).toEqual([['summertime', 'æstival'], ['summertree']])
    expect(answer.groups[1].note).toBe('A horizontal beam.')
  })

  it('finds adjectives by letter and topic, with either spelling and through the noun', () => {
    const answer = ask('adjectives that start with t and describe a color')
    expect(answer.lists).toEqual([['tan', 'teal'], ['thermochromic']])
  })

  it('finds words by spelling alone', () => {
    expect(ask('4-letter adjectives').lists).toEqual([['teal', 'true']])
    expect(ask('words ending in time').lists).toEqual([['summertime']])
    expect(ask('nouns that contain zz')).toMatchObject({ summary: 'The dictionary has no nouns that contain “zz”.', groups: [] })
  })

  it('lists opposites', () => {
    expect(ask('opposite of brave')).toMatchObject({ summary: 'brave: timid, cowardly.', lists: [['timid', 'cowardly']] })
    expect(ask('opposite of qwerty').summary).toBe('No entry for “qwerty” in the local Wiktionary.')
  })

  it('compares etymologies', () => {
    const answer = ask('etymology of truth and trust')
    expect(answer.summary).toBe('The entries for truth and trust both lead to “true”.')
    expect(answer.origins.map((origin) => origin.word)).toEqual(['truth', 'trust', 'true'])
    expect(ask('are regal and royal related?').summary).toBe('regal and royal share an ancestor: Latin rēgālis.')
    expect(ask('etymology of royal and true').summary).toMatch(/name no ancestor .* doesn’t rule one out/)
    expect(ask('etymology of teal').summary).toBe('No etymology is recorded for “teal”.')
  })
})

describe('etymologyChain', () => {
  it('leaves out rejected theories', () => {
    expect(etymologyChain(parseEtymology(TRUST, 'trust').prose)).toEqual([
      { language: 'Middle English', term: 'trust', gloss: null },
      { language: 'Proto-Indo-European', term: '*deru-', gloss: 'be firm' },
    ])
  })

  it('reads past bracketed forms in the tree', () => {
    const parsed = parseEtymology('Etymology tree\nProto-Indo-European *(s)ker-der.?\nProto-Norse *ᚨᚢᚷᚨ (*auga)\nOld Norse skyrtabor.\nEnglish skirt\nFrom Old Norse skyrta, from Proto-Indo-European *(s)ker- (“to cut”).', 'skirt')
    expect(parsed.tree.map((step) => `${step.language}|${step.term}`)).toEqual(['Proto-Indo-European|*(s)ker-', 'Proto-Norse|*ᚨᚢᚷᚨ (*auga)', 'Old Norse|skyrta', 'English|skirt'])
    expect(etymologyChain(parsed.prose).map((step) => step.term)).toEqual(['skyrta', '*(s)ker-'])
  })
})

it('matches what a definition is about', () => {
  expect(topicForms('color')).toEqual(['color', 'colour'])
  expect(topicForms('running')).toEqual(expect.arrayContaining(['run']))
  expect(definesTopic('Of a dark brownish-grey colour.', topicForms('color'))).toBe(true)
  expect(definesTopic('Having channels for conveying color information.', ['color'])).toBe(false)
  expect(definesTopic('To walk slowly.', topicForms('walking'))).toBe(true)
  expect(definesTopic('A beverage made in summer.', ['summer'], true)).toBe(false)
})
