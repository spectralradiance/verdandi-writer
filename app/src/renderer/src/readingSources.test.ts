// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'

import type { MarkdownEditorHandle, SpeechPlace } from './editor/MarkdownEditor'
import { domSource, editorSource, READ_ROOT, READ_TEXT, selectedTextSource } from './readingSources'

const texts = (pieces: { text: string }[]) => pieces.map((piece) => piece.text)

describe('editorSource', () => {
  function fakeEditor(start: { id: number; offset: number } | null) {
    const calls: { from: SpeechPlace | null | undefined; marks: unknown[] } = { from: undefined, marks: [] }
    const handle = {
      speechRows: (from?: SpeechPlace | null) => {
        calls.from = from
        return {
          kind: from?.kind ?? 'notes',
          rows: [
            { id: 1, text: 'The first section has a sentence of its own here. And another one follows it.' },
            { id: 2, text: 'The second section is read after the first one is done.' },
          ],
          start: from ? { id: from.id, offset: from.offset } : start,
        }
      },
      markSpeechIn: (place: unknown, range: unknown) => void calls.marks.push([place, range]),
      markSpokenWordIn: (place: unknown, word: unknown) => void calls.marks.push([place, word]),
    } as unknown as MarkdownEditorHandle
    return { ref: { current: handle }, calls }
  }

  it('reads one layer from the selection to the end, and highlights in that layer', () => {
    const { ref, calls } = fakeEditor({ id: 1, offset: 55 })
    const source = editorSource(ref)
    const { pieces, index } = source.gather(null)
    expect(texts(pieces.slice(index))).toEqual(['And another one follows it.', 'The second section is read after the first one is done.'])
    source.show(pieces[index])
    expect(calls.marks.at(-1)).toEqual([{ id: 1, kind: 'notes' }, { from: 50, to: 77 }])
    source.showWord(pieces[index], 4, 11)
    expect(calls.marks.at(-1)).toEqual([{ id: 1, kind: 'notes' }, { from: 4, to: 11 }])
    source.show(null)
    expect(calls.marks.at(-1)).toEqual([null, null])
  })

  it('resumes in the same layer at the piece it stopped on', () => {
    const { ref, calls } = fakeEditor(null)
    const source = editorSource(ref)
    const first = source.gather(null)
    const stopped = first.pieces[2]
    const again = source.gather(stopped)
    expect(calls.from).toEqual({ id: 2, kind: 'notes', offset: 0 })
    expect(again.pieces[again.index].text).toBe(stopped.text)
  })

  it('starts at the next section when the start is past a section’s last sentence', () => {
    const { ref } = fakeEditor({ id: 1, offset: 999 })
    const { pieces, index } = editorSource(ref).gather(null)
    expect(pieces[index].text).toMatch(/^The second section/)
  })
})

describe('selectedTextSource', () => {
  it('reads only what is selected, cutting sentences where the selection does, and again from the same place', () => {
    const text = 'One **bold** sentence stands here. A second one follows it. Then a third.'
    const editor = (start: { id: number; offset: number; end?: number }) => ({
      speechRows: (from?: SpeechPlace | null) => ({ kind: 'output', rows: [{ id: 4, text }], start: from ? { id: from.id, offset: from.offset } : start }),
      markSpeechIn: () => {},
    }) as unknown as MarkdownEditorHandle
    const source = selectedTextSource({ current: editor({ id: 4, offset: 4, end: text.indexOf(' follows') }) })
    const { pieces, index } = source.gather(null)
    expect(texts(pieces)).toEqual(['bold sentence stands here.', 'A second one'])
    expect(index).toBe(0)
    expect(source.gather(pieces[1]).index).toBe(1)
    expect(texts(source.gather(null).pieces)).toEqual(texts(pieces))
    expect(selectedTextSource({ current: editor({ id: 4, offset: 4, end: 4 }) }).gather(null).pieces).toEqual([])
  })
})

describe('domSource', () => {
  function chat() {
    document.body.innerHTML = `
      <div ${READ_ROOT}>
        <div class="ai-chat-bubble">A question that is not read aloud at all.</div>
        <div ${READ_TEXT}>The first reply begins here with a sentence. It goes on with a second one.</div>
        <div ${READ_TEXT}><p>A paragraph of a later reply, rendered as Markdown.</p><ul><li>A list item that ends without a stop</li></ul></div>
      </div>`
    return document.body.firstElementChild!
  }

  it('reads the marked text from the selection to the end, by paragraph and list item', () => {
    const root = chat()
    const reply = root.querySelectorAll(`[${READ_TEXT}]`)[0].firstChild!
    const { pieces, index } = domSource(root, { node: reply, offset: 50 }).gather(null)
    expect(texts(pieces.slice(index))).toEqual([
      'It goes on with a second one.',
      'A paragraph of a later reply, rendered as Markdown.',
      'A list item that ends without a stop',
    ])
  })

  it('starts at the next block when the start is outside every marked text', () => {
    const root = chat()
    const question = root.querySelector('.ai-chat-bubble')!.firstChild!
    const { pieces, index } = domSource(root, { node: question, offset: 3 }).gather(null)
    expect(pieces[index].text).toBe('The first reply begins here with a sentence.')
  })

  it('resumes at the piece it stopped on', () => {
    const root = chat()
    const source = domSource(root, null)
    const { pieces } = source.gather(null)
    const again = source.gather(pieces[2])
    expect(again.pieces[again.index].text).toBe(pieces[2].text)
  })
})
