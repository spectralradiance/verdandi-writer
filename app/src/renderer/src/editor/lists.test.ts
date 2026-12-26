import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { ensureSyntaxTree } from '@codemirror/language'
import { EditorState, type StateCommand } from '@codemirror/state'
import { describe, expect, it } from 'vitest'

import { deleteIntoItem, deleteItemStart, indentItem, outdentItem, outOfMarkers } from './lists'

/** `|` is the cursor. */
function stateFor(source: string): EditorState {
  const at = source.indexOf('|')
  const state = EditorState.create({ doc: source.replace('|', ''), selection: { anchor: at }, extensions: [markdown({ base: markdownLanguage })] })
  ensureSyntaxTree(state, state.doc.length, 5000)
  return state
}
const show = (state: EditorState) => {
  const head = state.selection.main.head
  return `${state.sliceDoc(0, head)}|${state.sliceDoc(head)}`
}
/** The text after a command, or null when it left the key to others. */
function run(command: StateCommand, source: string): string | null {
  let state = stateFor(source)
  return command({ state, dispatch: (transaction) => { state = transaction.state } }) ? show(state) : null
}

describe('Tab in a list', () => {
  it('puts an item, with what is under it, into the one before', () => {
    expect(run(indentItem, '- a\n- b|\n  - c\n- d')).toBe('- a\n  - b|\n    - c\n- d')
    expect(run(indentItem, '- a\n- |')).toBe('- a\n  - |')
  })

  it('numbers an item in its new list', () => {
    expect(run(indentItem, '1. a\n2. |b')).toBe('1. a\n   1. |b')
    expect(run(indentItem, '1. a\n   1. x\n2. |b')).toBe('1. a\n   1. x\n   2. |b')
    expect(run(outdentItem, '1. a\n   1. |b')).toBe('1. a\n2. |b')
  })

  it('leaves a first item, and text outside lists, alone', () => {
    expect(run(indentItem, '- a|')).toBe('- a|')
    expect(run(indentItem, 'a|')).toBeNull()
    expect(run(indentItem, '```\n- a|\n```')).toBeNull()
  })

  it('moves an item out with Shift+Tab', () => {
    expect(run(outdentItem, '- a\n  - b|\n    - c')).toBe('- a\n- b|\n  - c')
    expect(run(outdentItem, '- a\n\t- b|')).toBe('- a\n- b|')
    expect(run(outdentItem, '- a|')).toBe('- a|')
  })
})

describe('Backspace and Delete in a list', () => {
  it('take an item out a level, then out of the list', () => {
    expect(run(deleteItemStart, '- a\n  - |b')).toBe('- a\n- |b')
    expect(run(deleteItemStart, '- a\n- |b')).toBe('- a\n\n|b')
    expect(run(deleteItemStart, '- |a')).toBe('|a')
    expect(run(deleteItemStart, '- [ ] |a')).toBe('|a')
    expect(run(deleteItemStart, '- a|b')).toBeNull()
  })

  it('join lines without leaving markup in the text', () => {
    expect(run(deleteItemStart, '- a\n  |b')).toBe('- a|b')
    expect(run(deleteIntoItem, '- a|\n  - b')).toBe('- a|b')
    expect(run(deleteIntoItem, 'a|\nb')).toBeNull()
  })
})

describe('the cursor', () => {
  const moved = (source: string) => {
    const state = stateFor(source)
    const selection = outOfMarkers(state)
    return selection && show(state.update({ selection }).state)
  }

  it('is kept out of hidden markers', () => {
    expect(moved('- a\n | - b')).toBe('- a\n  - |b')
    expect(moved('|- [x] a')).toBe('- [x] |a')
    expect(moved('- |a')).toBeNull()
    expect(moved('-|')).toBeNull()
    expect(moved('|- - a')).toBe('- |- a')
    expect(moved('|> - a')).toBeNull()
  })
})
