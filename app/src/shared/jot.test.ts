import { describe, expect, it } from 'vitest'

import { splitSections } from './document'
import { jotInto } from './jot'

const LAYERS = ['draft', 'notes']
const text = (one: string, two = 'Second.') => `<!-- section: One {#a .heading} -->\n${one}\n\n<!-- section: Two {#b .heading} -->\n${two}\n`
const read = (result: string | null) => splitSections(result!, LAYERS).filter((section) => section.id).map((section) => [section.output.trim(), section.layers.notes?.trim() ?? '', section.layers.draft?.trim() ?? ''])

describe('jotting a line', () => {
  it('starts a section’s notes, and leaves everything else alone', () => {
    expect(read(jotInto(text('First.\n\n::: draft\nThe draft.\n:::'), 'a', ' a  thought ', LAYERS))).toEqual([['First.', '- a thought', 'The draft.'], ['Second.', '', '']])
    expect(read(jotInto(text('First.', ''), 'b', 'last', LAYERS))).toEqual([['First.', '', ''], ['', '- last', '']])
    expect(read(jotInto(text('', ''), 'a', 'first', LAYERS))).toEqual([['', '- first', ''], ['', '', '']])
  })

  it('goes after the notes already there', () => {
    const prose = text('First.\n\n::: notes\nSome prose.\n\n:::\n\n::: draft\nThe draft.\n:::')
    const once = jotInto(prose, 'a', 'one', LAYERS)
    expect(read(once)[0]).toEqual(['First.', 'Some prose.\n\n- one', 'The draft.'])
    expect(read(jotInto(once!, 'a', 'two', LAYERS))[0][1]).toBe('Some prose.\n\n- one\n- two')
  })

  it('can’t break out of the notes, whatever the line says', () => {
    expect(read(jotInto(text('First.'), 'a', '::: # odd', LAYERS))[0]).toEqual(['First.', '- ::: # odd', ''])
  })

  it('does nothing without a line, a section or a notes layer', () => {
    expect(jotInto(text('x'), 'a', '  ', LAYERS)).toBeNull()
    expect(jotInto(text('x'), 'c', 'y', LAYERS)).toBeNull()
    expect(jotInto(text('x'), 'a', 'y', ['draft'])).toBeNull()
  })
})
