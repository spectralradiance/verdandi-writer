import { describe, expect, it } from 'vitest'

import { CHAT_CONTEXT_CHARS, chatAttachment, excerpt, scopeLabel } from './chatAttachment'

const place = {
  kind: 'draft', title: 'The Mill',
  cells: [{ kind: 'output', text: 'Finished.' }, { kind: 'draft', text: 'Rough words here.' }],
  whole: '## The Mill\n\nRough words here.\n\n## The River\n\nMore.',
}

describe('chatAttachment', () => {
  it('quotes a selection, whatever the scope, and says which layer and section it is in', () => {
    const selection = 'The rain had not stopped for three days, and the river was climbing the steps of the old mill one stone at a time, patient as a clock.'
    const attached = chatAttachment({ place, selection }, 'layer', 'Book')
    expect(attached.kind).toBe('selection')
    expect(attached.label).toBe('Selection in Draft of “The Mill”: “The rain had not stopped for three days, and the river was climbing the steps of the old mill one stone at a time…”')
    expect(attached.detail).toBe('28 words')
    expect(attached.context).toBe(`## Selected passage, from Draft of “The Mill”\n${selection}`)
    expect(attached.sentLabel).toBe('with “The rain had not stopped for three days, and the river was…”')
  })

  it('sends the layer worked in, not the text, for each scope', () => {
    const active = { place, selection: '  ' }
    expect(chatAttachment(active, 'section', 'Book')).toMatchObject({ kind: 'scope', label: 'Draft of “The Mill”', context: '## Draft of “The Mill”\nRough words here.' })
    expect(chatAttachment(active, 'layer', 'Book')).toMatchObject({ label: 'Whole Draft of Book', context: `## Whole Draft of Book\n${place.whole}` })
    expect(chatAttachment(active, 'layers', 'Book')).toMatchObject({
      label: 'Every layer of “The Mill” (Text, Draft)',
      context: '## Every layer of “The Mill” (Text, Draft)\n### Text\nFinished.\n\n### Draft\nRough words here.',
    })
    expect(scopeLabel('section', place)).toBe('this section’s Draft')
  })

  it('says when it is cut', () => {
    const attached = chatAttachment({ place: { ...place, whole: 'word '.repeat(6000) }, selection: '' }, 'layer', 'Book')
    expect(attached.detail).toBe(`6,000 words · only the first ${CHAT_CONTEXT_CHARS.toLocaleString()} characters are sent`)
    expect(attached.context.endsWith('[…cut for length]')).toBe(true)
  })

  it('says when there is nothing to attach', () => {
    expect(chatAttachment(null, 'layer', null)).toMatchObject({ kind: 'none', context: '', sentLabel: undefined })
    expect(chatAttachment({ place: { ...place, kind: 'notes' }, selection: '' }, 'section', 'Book'))
      .toMatchObject({ kind: 'none', label: 'Nothing to attach: Notes of “The Mill” is empty', context: '' })
  })

  it('keeps short text whole on one line', () => {
    expect(excerpt('a short\n\nline')).toBe('a short line')
    expect(excerpt('one word', 4)).toBe('one…')
  })
})
