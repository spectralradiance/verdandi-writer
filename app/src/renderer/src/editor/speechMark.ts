// The sentence being read aloud, highlighted in its editor and kept in view.

import { StateEffect, StateField } from '@codemirror/state'
import { Decoration, type DecorationSet, EditorView } from '@codemirror/view'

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

/** Highlights [from, to) and scrolls it into view, or clears the highlight (null). */
export function markSpeech(view: EditorView, range: { from: number; to: number } | null) {
  const length = view.state.doc.length
  const clamped = range ? { from: Math.min(range.from, length), to: Math.min(range.to, length) } : null
  view.dispatch({
    effects: clamped
      ? [setSpeech.of(clamped), EditorView.scrollIntoView(clamped.from, { y: 'nearest', yMargin: 96 })]
      : [setSpeech.of(null)],
  })
}
