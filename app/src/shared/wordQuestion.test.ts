import { describe, expect, it } from 'vitest'

import { describeAnswer, parseWordQuestion } from './wordQuestion'

describe('parseWordQuestion', () => {
  it.each([
    ['other words for summer', { kind: 'similar', word: 'summer', filters: {} }],
    ['What’s another word for “happy”?', { kind: 'similar', word: 'happy', filters: {} }],
    ['synonyms of the word bright that start with s', { kind: 'similar', word: 'bright', filters: { starts: 's' } }],
    ['opposite of brave', { kind: 'opposite', word: 'brave', filters: {} }],
    ['adjectives that start with t and describe a color', { kind: 'find', pos: 'adj', topic: 'color', filters: { starts: 't' } }],
    ['adjectives that describe a color and start with a t', { kind: 'find', pos: 'adj', topic: 'color', filters: { starts: 't' } }],
    ['words that start with a', { kind: 'find', pos: null, topic: null, filters: { starts: 'a' } }],
    ['5-letter nouns about the sea ending in -y', { kind: 'find', pos: 'noun', topic: 'sea', filters: { letters: 5, ends: 'y' } }],
    ['verbs with four letters', { kind: 'find', pos: 'verb', topic: null, filters: { letters: 4 } }],
    ['etymological of truth and trust', { kind: 'origin', words: ['truth', 'trust'] }],
    ['the etymological link between truth and trust', { kind: 'origin', words: ['truth', 'trust'] }],
    ['where does window come from?', { kind: 'origin', words: ['window'] }],
    ['are shirt and skirt related?', { kind: 'origin', words: ['shirt', 'skirt'] }],
    ['is regal related to royal', { kind: 'origin', words: ['regal', 'royal'] }],
  ])('reads “%s”', (text, expected) => {
    expect(parseWordQuestion(text)).toEqual(expected)
  })

  it.each(['summer', 'dog days', 'in other words', 'word for word', 'adjectives', 'adjectives that rhyme with blue',
    'adjectives that start with t and rhyme with blue', 'how do you do', ''])('leaves “%s” alone', (text) => {
    expect(parseWordQuestion(text)).toBeNull()
  })
})

it('describes an answer for the AI', () => {
  const text = describeAnswer({
    summary: 'Two words.',
    groups: [{ label: 'Closest', note: 'defined by “color”', words: [{ word: 'teal', pos: 'adj', gloss: 'Bluish-green.' }], total: 1, replaceable: false }],
    origins: [{ word: 'truth', steps: [], prose: 'From Middle English trouthe.', others: 0 }],
  })
  expect(text).toContain('- teal (adj): Bluish-green.')
  expect(text).toContain('### Etymology of truth\nFrom Middle English trouthe.')
  expect(describeAnswer(null)).toMatch(/^Nothing/)
})
