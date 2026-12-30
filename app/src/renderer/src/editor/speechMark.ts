// The sentence being read aloud, highlighted in its editor and kept in view, and the word in it.

import { StateEffect, StateField } from '@codemirror/state'
import { Decoration, type DecorationSet, EditorView } from '@codemirror/view'

import { speakableText } from '../../../shared/speech'
import { sentenceHighlight, wordHighlight } from '../speechFade'

const setSpeech = StateEffect.define<{ from: number; to: number } | null>()
const mark = Decoration.mark({ class: 'cm-speech' })

export const speechExtension = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(marks, transaction) {
    let next = marks.map(transaction.changes)
    for (const effect of transaction.effects) {
      if (!effect.is(setSpeech)) continue
      const range = effect.value
      next = range && range.to > range.from ? Decoration.set([mark.range(range.from, range.to)]) : Decoration.none
    }
    return next
  },
  provide: (field) => EditorView.decorations.from(field),
})

/** The text being read aloud, or null. `untouched`: the cursor hasn't been moved, nor the text edited, since reading began. */
export const speechRange = StateField.define<{ from: number; to: number; untouched: boolean } | null>({
  create: () => null,
  update(value, transaction) {
    const effect = transaction.effects.findLast((item) => item.is(setSpeech))
    const untouched = !transaction.docChanged && !transaction.selection && (value?.untouched ?? true)
    if (effect?.is(setSpeech)) return effect.value && effect.value.to > effect.value.from ? { ...effect.value, untouched } : null
    if (!value || (untouched === value.untouched && !transaction.docChanged)) return value
    return { from: transaction.changes.mapPos(value.from), to: transaction.changes.mapPos(value.to), untouched }
  },
})

/** The sentence marked now, where edits have moved it; null when none is. */
function markedNow(view: EditorView): { from: number; to: number } | null {
  const marks = view.state.field(speechExtension, false)?.iter()
  return marks?.value ? { from: marks.from, to: marks.to } : null
}

/** The table cell being read, where a table is drawn as one. */
const spokenCell = (view: EditorView) => view.dom.querySelector<HTMLElement>('.cm-md-table .cm-speech')

/** A range over text the editor has drawn, or null. */
function drawnRange(view: EditorView, from: number, to: number): Range | null {
  if (!view.dom.isConnected || from >= to || from < view.viewport.from || to > view.viewport.to) return null
  const start = view.domAtPos(from, 1)
  const end = view.domAtPos(to, -1)
  const range = view.dom.ownerDocument.createRange()
  range.setStart(start.node, start.offset)
  range.setEnd(end.node, end.offset)
  return range.collapsed ? null : range
}

/** A range over a word in a drawn table's cell: the same one of its kind there as in the cell's source. */
function cellRange(view: EditorView, cell: HTMLElement, from: number, to: number): Range | null {
  const table = cell.closest<HTMLElement>('.cm-md-table-wrap')
  if (!table) return null
  const start = view.posAtDOM(table) + Number(cell.dataset.from ?? 0)
  const word = view.state.sliceDoc(from, to)
  const earlier = speakableText(view.state.sliceDoc(start, from)).split(word).length - 1
  const text = cell.textContent ?? ''
  let at = text.indexOf(word)
  for (let count = 0; count < earlier && at >= 0; count += 1) at = text.indexOf(word, at + word.length)
  if (at < 0) return null
  const range = cell.ownerDocument.createRange()
  const walker = cell.ownerDocument.createTreeWalker(cell, NodeFilter.SHOW_TEXT)
  let begun = false
  for (let node = walker.nextNode() as Text | null, offset = 0; node; offset += node.data.length, node = walker.nextNode() as Text | null) {
    if (!begun && at < offset + node.data.length) {
      range.setStart(node, at - offset)
      begun = true
    }
    if (begun && at + word.length <= offset + node.data.length) {
      range.setEnd(node, at + word.length - offset)
      return range
    }
  }
  return null
}

/** Goes up with each sentence marked, so a word still fading knows its own has passed. */
let sentenceCount = 0

/** Highlights a word of the sentence marked now: [from, to) counted from the sentence's start. */
export function markSpokenWord(view: EditorView, word: { from: number; to: number }) {
  let sentence = markedNow(view)
  if (!sentence) return
  let cell = spokenCell(view)
  const own = sentenceCount
  wordHighlight.show(() => {
    // Edits move the sentence while it is being said; once another is, this word fades where it was.
    if (own === sentenceCount) {
      sentence = markedNow(view)
      cell = spokenCell(view)
    }
    if (!sentence || !view.dom.isConnected) return null
    const from = sentence.from + word.from
    const to = Math.min(sentence.from + word.to, sentence.to)
    if (from >= to) return null
    if (cell && !cell.isConnected) return null
    return cell ? cellRange(view, cell, from, to) : drawnRange(view, from, to)
  })
}

/** Highlights [from, to) and scrolls it into view, or clears the highlight (null). */
export function markSpeech(view: EditorView, range: { from: number; to: number } | null) {
  const length = view.state.doc.length
  const clamped = range ? { from: Math.min(range.from, length), to: Math.min(range.to, length) } : null
  const last = markedNow(view)
  // A table's cell fades by itself (see the theme).
  const inTable = spokenCell(view) !== null
  wordHighlight.show(null)
  sentenceCount += 1
  view.dispatch({
    effects: clamped
      ? [setSpeech.of(clamped), EditorView.scrollIntoView(clamped.from, { y: 'nearest', yMargin: 96 })]
      : [setSpeech.of(null)],
  })
  if (last && !inTable && last.from !== clamped?.from) sentenceHighlight.fadeFrom(() => drawnRange(view, last.from, Math.min(last.to, view.state.doc.length)))
}
