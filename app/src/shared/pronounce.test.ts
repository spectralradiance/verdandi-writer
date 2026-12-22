import { describe, expect, it } from 'vitest'

import { pronounceable } from './pronounce'

describe('pronounceable', () => {
  it('says the transliteration in place of the Greek before it', () => {
    expect(pronounceable('It comes from Ancient Greek δαίμων (daímōn, "divider, dispenser").')).toBe('It comes from Ancient Greek daimōn, "divider, dispenser".')
    expect(pronounceable('from εὖ (eû, "good, well") + δαίμων (daímōn, "spirit"). It')).toBe('from yoo, "good, well" + daimōn, "spirit". It')
    expect(pronounceable('Greek λογική ( logikḗ , "reasoning") is')).toBe('Greek logikee, "reasoning", is')
  })

  it('respells endings an English voice would drop', () => {
    expect(pronounceable('ψυχή (psychḗ) + ζωή (zōḗ)')).toBe('psykee + zoey')
    expect(pronounceable('γένεσις (génesis, "birth")')).toBe('génesiss, "birth"')
  })

  it('transliterates Greek that stands alone, but names single letters', () => {
    expect(pronounceable('To the Greeks, χάος meant the void; ψυχή meant breath.')).toBe('To the Greeks, kaos meant the void; psykee meant breath.')
    expect(pronounceable('ὁ οὐρανός')).toBe('ho ouranos')
    expect(pronounceable('the ratio π')).toBe('the ratio π')
  })

  it('leaves out other scripts, keeping their transliteration', () => {
    expect(pronounceable('Sanskrit वेद (veda, "knowledge") comes from विद् (vid, "to know")')).toBe('Sanskrit veda, "knowledge", comes from vid, "to know"')
    expect(pronounceable('tells of Hundun (混沌, "chaos"), the emperor')).toBe('tells of Hundun ("chaos"), the emperor')
    expect(pronounceable('混沌')).toBe('混沌')
  })

  it('says letters and signs voices spell out or skip', () => {
    expect(pronounceable('hiraṇyagarbha and Pythṓ')).toBe('hiranyagarbha and Pythō')
    expect(pronounceable('within about 10⁻⁴³ seconds')).toBe('within about 10 to the minus 43 seconds')
    expect(pronounceable('from \\ dʰeh₁-')).toBe('from dheh-')
  })

  it('leaves ordinary text alone', () => {
    for (const text of ['A café (once a bar), "open".', 'F = Gm₁m₂/r²', 'H₂O (water)']) expect(pronounceable(text)).toBe(text)
  })
})
