import { describe, expect, it } from 'vitest'

import { CHAT_CONTEXT_CHARS, chatAttachment, excerpt } from './chatAttachment'

describe('chatAttachment', () => {
  it('quotes a selection, cut with an ellipsis when long', () => {
    const selection = 'The rain had not stopped for three days, and the river was climbing the steps of the old mill one stone at a time, patient as a clock.'
    const attached = chatAttachment({ text: 'whole book', selection }, 'book.md')
    expect(attached.kind).toBe('selection')
    expect(attached.label).toBe('“The rain had not stopped for three days, and the river was climbing the steps of the old mill one stone at a time…”')
    expect(attached.detail).toBe('28 words')
    expect(attached.context).toBe(`## Selected passage\n${selection}`)
    expect(attached.sentLabel).toBe('with “The rain had not stopped for three days, and the river was…”')
  })

  it('names the file when nothing is selected, and says when it is cut', () => {
    const text = 'word '.repeat(6000)
    const attached = chatAttachment({ text, selection: '  ' }, 'book.md')
    expect(attached).toMatchObject({ kind: 'file', label: 'book.md', sentLabel: 'with book.md' })
    expect(attached.detail).toBe(`6,000 words · only the first ${CHAT_CONTEXT_CHARS.toLocaleString()} characters are sent`)
    expect(attached.context.endsWith('[…cut for length]')).toBe(true)
  })

  it('says when there is nothing to attach', () => {
    expect(chatAttachment(null, null)).toMatchObject({ kind: 'none', context: '', sentLabel: undefined })
    expect(chatAttachment({ text: ' \n', selection: '' }, 'empty.md')).toMatchObject({ kind: 'none', label: 'empty.md is empty', context: '' })
  })

  it('keeps short text whole on one line', () => {
    expect(excerpt('a short\n\nline')).toBe('a short line')
    expect(excerpt('one word', 4)).toBe('one…')
  })
})
