import { describe, expect, it } from 'vitest'

import { sharedPhrases } from './sharedPhrases'

const doc = (one: string, draftOne: string, two = '', draftTwo = '') =>
  `# One\n\n${one}\n\n::: draft\n${draftOne}\n:::\n\n# Two\n\n${two}\n\n::: draft\n${draftTwo}\n:::\n`
const find = (text: string) => sharedPhrases(text, ['draft'], 'draft', 'output')
const shown = (text: string) => find(text).flatMap((section) => section.phrases.map((phrase) => [section.text.slice(phrase.from, phrase.to), phrase.words, phrase.source]))

describe('phrases shared with a draft', () => {
  it('finds a run of six words inside changed sentences, and no shorter one', () => {
    expect(shown(doc('Slowly, the river remembers every stone it moved.', 'I think the river remembers every stone it carried.')))
      .toEqual([['the river remembers every stone it', 6, 'One']])
    expect(shown(doc('Now the river remembers every stone.', 'So the river remembers every stone.'))).toEqual([])
  })

  it('looks past capitals, punctuation, line breaks and emphasis', () => {
    expect(shown(doc('*Rain* came to a quiet town,\nearly in spring.', 'rain came — to a Quiet town early. In autumn.')))
      .toEqual([['Rain* came to a quiet town,\nearly in', 8, 'One']])
    expect(shown(doc("It’s what the tide can’t undo here", "it's what the tide can't undo here"))).toHaveLength(1)
  })

  it('takes the longest run, and says which section of the draft it is in', () => {
    expect(shown(doc('one two three four five six seven eight', 'one two three four five six nine', '', 'one two three four five six seven eight')))
      .toEqual([['one two three four five six seven eight', 8, 'Two']])
    // In both, its own section is the one named.
    const both = 'one two three four five six'
    expect(shown(doc('', both, both, both))).toEqual([[both, 6, 'Two']])
  })

  it('counts the words of each section with text', () => {
    const result = find(doc('a b c d e f, mine, g h i j k l', 'a b c d e f and g h i j k l', 'All of it my own, start to end.', 'Nothing alike.'))
    expect(result.map((section) => [section.title, section.phrases.length, section.words])).toEqual([['One', 2, 12], ['Two', 0, 0]])
    expect(find(doc('', 'a b c d e f'))).toEqual([])
  })

  it('reads through comments’ marks', () => {
    expect(shown(doc('the river ==remembers every==[c1] stone it moved', 'the river remembers every stone it moved'))).toEqual([['the river remembers every stone it moved', 7, 'One']])
  })
})
