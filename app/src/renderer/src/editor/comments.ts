import { type EditorState, Facet, type Range } from '@codemirror/state'
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate, WidgetType } from '@codemirror/view'

import { commentMarks } from '../../../shared/comments'

// Comments in the text (shared/comments.ts): the words of `==words==[c1]` are highlighted,
// and in live preview the marks around them are hidden, leaving a small number, unless the
// cursor is in them. A click on the words opens the comment.

/** Whether the marks are hidden (live preview). */
export const hideCommentMarks = Facet.define<boolean, boolean>({ combine: (values) => values.some(Boolean) })

class NumberWidget extends WidgetType {
  readonly id: string

  constructor(id: string) {
    super()
    this.id = id
  }

  eq(other: NumberWidget): boolean {
    return other.id === this.id
  }

  toDOM(): HTMLElement {
    const number = document.createElement('sup')
    number.className = 'cm-comment-number'
    number.dataset.comment = this.id
    number.textContent = this.id.slice(1)
    return number
  }
}

function build(view: EditorView): DecorationSet {
  const { state } = view
  const hide = state.facet(hideCommentMarks)
  const ranges: Range<Decoration>[] = []
  for (const visible of view.visibleRanges) {
    const start = state.doc.lineAt(visible.from).from
    const text = state.doc.sliceString(start, state.doc.lineAt(visible.to).to)
    for (const match of text.matchAll(commentMarks())) {
      const from = start + match.index
      const to = from + match[0].length
      const words = { from: from + 2, to: from + 2 + match[1].length }
      ranges.push(Decoration.mark({ class: 'cm-comment', attributes: { 'data-comment': match[2] } }).range(words.from, words.to))
      const inside = view.hasFocus && state.selection.ranges.some((range) => range.from <= to && range.to >= from)
      if (!hide || inside) continue
      ranges.push(Decoration.replace({}).range(from, words.from), Decoration.replace({ widget: new NumberWidget(match[2]) }).range(words.to, to))
    }
  }
  return Decoration.set(ranges, true)
}

/** Highlights the words with comments; `onOpen` gets the id of one clicked. */
export function commentHighlights(onOpen: (id: string) => void) {
  return [
    ViewPlugin.fromClass(class {
      decorations: DecorationSet

      constructor(view: EditorView) {
        this.decorations = build(view)
      }

      update(update: ViewUpdate) {
        if (update.docChanged || update.viewportChanged || update.selectionSet || update.focusChanged
          || update.startState.facet(hideCommentMarks) !== update.state.facet(hideCommentMarks)) this.decorations = build(update.view)
      }
    }, { decorations: (plugin) => plugin.decorations }),
    EditorView.domEventHandlers({
      click(event) {
        const id = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-comment]')?.dataset.comment : undefined
        if (id) onOpen(id)
        return false
      },
    }),
  ]
}

/** What a line starts with before its words: a heading's, quote's or list item's mark. */
const LINE_MARK = /^[ \t]*(?:(?:#{1,6}|>|[-*+](?:[ \t]+\[[ xX]\])?|\d+[.)])[ \t]+)*/

/**
 * Where a comment on the selection goes, or on the cursor's paragraph with nothing
 * selected; or why there can't be one there.
 */
export function commentRange(state: EditorState): { from: number; to: number } | { error: string } {
  const { main } = state.selection
  const line = state.doc.lineAt(main.from)
  let from = main.empty ? line.from : main.from
  let to = main.empty ? line.to : main.to
  // A selection made by triple click ends at the start of the next line.
  while (to > from && /\s/.test(state.doc.sliceString(to - 1, to))) to -= 1
  while (from < to && /\s/.test(state.doc.sliceString(from, from + 1))) from += 1
  const words = line.from + (LINE_MARK.exec(line.text)?.[0].length ?? 0)
  if (from < words) from = words
  if (from >= to) return { error: 'Select the words to comment on, or put the cursor in a paragraph.' }
  if (to > line.to) return { error: 'A comment goes on words in one paragraph. Select less, or comment on each paragraph.' }
  for (const match of line.text.matchAll(commentMarks())) {
    const start = line.from + match.index
    if (from < start + match[0].length && to > start) return { error: 'Some of those words already have a comment.' }
  }
  if (state.doc.sliceString(from, to).includes('==')) return { error: 'Those words include a highlight (==). Comment on the words inside it, or remove it first.' }
  return { from, to }
}
