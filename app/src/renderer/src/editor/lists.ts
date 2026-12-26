import { syntaxTree } from '@codemirror/language'
import { type ChangeSpec, EditorSelection, type EditorState, type Extension, Prec, type StateCommand } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import type { SyntaxNode } from '@lezer/common'

/**
 * Editing lists whose markers are drawn, not shown as source (live rendering): the
 * cursor stays out of the hidden marker, and Tab, Backspace and Delete work on the item.
 */

/** The start of a list item's line from its marker: the marker, its spaces and any task box. */
export const LIST_PREFIX = /^([-*+]|\d+[.)])(\s+)(?:\[([ xX])\]\s+)?/

export interface ListLine {
  /** The item that starts on this line, or null on a line continuing one. */
  item: SyntaxNode | null
  /** Where the line's own text starts, after what is hidden. */
  end: number
}

/** The hidden start of the line at `position` when it belongs to a list (not in a quote or code). */
export function listLine(state: EditorState, position: number): ListLine | null {
  const line = state.doc.lineAt(position)
  const leading = /^\s*/.exec(line.text)![0].length
  if (leading === line.length) return null
  const start = line.from + leading
  let item: SyntaxNode | null = null
  let paragraph = false
  let inside = false
  for (let node: SyntaxNode | null = syntaxTree(state).resolveInner(start, 1); node; node = node.parent) {
    if (node.name === 'Blockquote' || node.name === 'FencedCode' || node.name === 'CodeBlock' || node.name === 'HTMLBlock') return null
    if (node.name === 'Paragraph' && !inside) paragraph = true
    if (node.name !== 'ListItem') continue
    inside = true
    if (node.from === start) item = node
  }
  if (item) {
    const prefix = LIST_PREFIX.exec(line.text.slice(leading))
    return prefix && { item, end: start + prefix[0].length }
  }
  return inside && paragraph && leading ? { item: null, end: start } : null
}

const indentOf = (state: EditorState, position: number) => /^\s*/.exec(state.doc.lineAt(position).text)![0]

function parentItem(item: SyntaxNode): SyntaxNode | null {
  const parent = item.parent?.parent
  return parent?.name === 'ListItem' ? parent : null
}

/** Gives every line of an item (its nested items too) the indent `to` in place of `from`. */
function reindent(state: EditorState, item: SyntaxNode, from: string, to: string): ChangeSpec[] {
  const changes: ChangeSpec[] = []
  for (let number = state.doc.lineAt(item.from).number; number <= state.doc.lineAt(item.to).number; number += 1) {
    const line = state.doc.line(number)
    if (!line.text.trim()) continue
    // A line indented less than its item (a lazy continuation) keeps to what it has.
    const old = line.text.startsWith(from) ? from.length : /^\s*/.exec(line.text)![0].length
    changes.push({ from: line.from, to: line.from + old, insert: to })
  }
  return changes
}

const numberOf = (state: EditorState, item: SyntaxNode) => {
  const match = /^\d+/.exec(state.sliceDoc(item.from, Math.min(item.from + 10, item.to)))
  return match && { length: match[0].length, value: Number(match[0]) }
}

/** Changes an item's number, if it has one. */
function renumber(state: EditorState, item: SyntaxNode, value: number): ChangeSpec[] {
  const number = numberOf(state, item)
  return number ? [{ from: item.from, to: item.from + number.length, insert: String(value) }] : []
}

/** Applies `changes`, keeping the cursor in the item's text. */
function apply(state: EditorState, changes: ChangeSpec[], userEvent: string) {
  const set = state.changes(changes)
  return state.update({ changes: set, selection: state.selection.map(set, 1), scrollIntoView: true, userEvent })
}

/** The item the cursor is in, when the selection stays on the line it starts on. */
function currentItem(state: EditorState): { item: SyntaxNode; end: number } | null {
  const { main, ranges } = state.selection
  if (ranges.length > 1 || state.doc.lineAt(main.from).number !== state.doc.lineAt(main.to).number) return null
  const found = listLine(state, main.head)
  return found?.item ? { item: found.item, end: found.end } : null
}

/** Moves an item, with what is under it, into the item before it. */
export const indentItem: StateCommand = ({ state, dispatch }) => {
  const current = currentItem(state)
  if (!current || state.readOnly) return false
  const { item } = current
  const previous = item.prevSibling
  // The first item has nothing to go under; more spaces would only be hidden.
  if (previous?.name !== 'ListItem') return true
  const marker = LIST_PREFIX.exec(state.sliceDoc(previous.from, state.doc.lineAt(previous.from).to))
  const width = marker ? marker[1].length + Math.min(marker[2].length, 4) : 2
  const nested = previous.lastChild
  const last = nested?.name === 'OrderedList' ? nested.lastChild : null
  const value = last ? (numberOf(state, last)?.value ?? 0) + 1 : 1
  dispatch(apply(state, [
    ...reindent(state, item, indentOf(state, item.from), indentOf(state, previous.from) + ' '.repeat(width)),
    ...renumber(state, item, value),
  ], 'input.indent'))
  return true
}

/** Moves an item, with what is under it, out of the item it is in. */
export const outdentItem: StateCommand = ({ state, dispatch }) => {
  const current = currentItem(state)
  if (!current || state.readOnly) return false
  const parent = parentItem(current.item)
  if (!parent) return true
  const number = numberOf(state, parent)
  dispatch(apply(state, [
    ...reindent(state, current.item, indentOf(state, current.item.from), indentOf(state, parent.from)),
    ...renumber(state, current.item, number ? number.value + 1 : 1),
  ], 'delete.dedent'))
  return true
}

/** At the start of an item's text: out one level, then out of the list. On a continued line: joins the line above. */
export const deleteItemStart: StateCommand = ({ state, dispatch }) => {
  const { main, ranges } = state.selection
  if (state.readOnly || ranges.length > 1 || !main.empty) return false
  const found = listLine(state, main.head)
  if (!found || main.head !== found.end) return false
  const line = state.doc.lineAt(main.head)
  if (!found.item) {
    dispatch(apply(state, [{ from: line.from - 1, to: found.end }], 'delete.backward'))
    return true
  }
  if (parentItem(found.item)) return outdentItem({ state, dispatch })
  // Right under another item the text would still belong to it: an empty line sets it apart.
  const under = found.item.prevSibling && state.doc.line(line.number - 1).text.trim() !== ''
  dispatch(apply(state, [{ from: line.from, to: found.end, insert: under ? state.lineBreak : '' }], 'delete.backward'))
  return true
}

/** At the end of a line above a list line: joins its text, without its marker. */
export const deleteIntoItem: StateCommand = ({ state, dispatch }) => {
  const { main, ranges } = state.selection
  const line = state.doc.lineAt(main.head)
  if (state.readOnly || ranges.length > 1 || !main.empty || main.head !== line.to || !line.length || line.number === state.doc.lines) return false
  const next = listLine(state, state.doc.line(line.number + 1).from)
  if (!next) return false
  dispatch(state.update({ changes: { from: line.to, to: next.end }, scrollIntoView: true, userEvent: 'delete.forward' }))
  return true
}

/** From the start of an item's text, back past its marker to the line above. */
const leaveItem: StateCommand = ({ state, dispatch }) => {
  const { main, ranges } = state.selection
  if (ranges.length > 1 || !main.empty || listLine(state, main.head)?.end !== main.head) return false
  const line = state.doc.lineAt(main.head)
  if (line.number > 1) dispatch(state.update({ selection: { anchor: line.from - 1 }, scrollIntoView: true, userEvent: 'select' }))
  return true
}

/** The selection with any cursor inside a hidden marker moved to the text after it, or null when there is none. */
export function outOfMarkers(state: EditorState): EditorSelection | null {
  let moved = false
  const ranges = state.selection.ranges.map((range) => {
    if (!range.empty) return range
    const found = listLine(state, range.head)
    if (!found || range.head >= found.end) return range
    moved = true
    return EditorSelection.cursor(found.end, 1, undefined, range.goalColumn)
  })
  return moved ? EditorSelection.create(ranges, state.selection.mainIndex) : null
}

const keepOut = EditorView.updateListener.of(({ view, docChanged, selectionSet, focusChanged }) => {
  if (!view.hasFocus || view.composing || !(docChanged || selectionSet || focusChanged)) return
  const selection = outOfMarkers(view.state)
  if (selection) view.dispatch({ selection })
})

export const listEditing: Extension = [
  keepOut,
  // Before Markdown's own Backspace, which turns a marker into spaces.
  Prec.highest(keymap.of([
    { key: 'Tab', run: indentItem, shift: outdentItem },
    { key: 'Backspace', run: deleteItemStart },
    { key: 'Mod-Backspace', run: deleteItemStart },
    { key: 'Delete', run: deleteIntoItem },
    { key: 'Mod-Delete', run: deleteIntoItem },
    { key: 'ArrowLeft', run: leaveItem },
    { key: 'Mod-ArrowLeft', run: leaveItem },
  ])),
]
