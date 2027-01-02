import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { ensureSyntaxTree } from '@codemirror/language'
import { EditorState } from '@codemirror/state'
import { describe, expect, it } from 'vitest'

import { localFileUrl } from '../../../shared/paths'
import { focusedBlock } from './focusMode'
import { imageSource } from './livePreview'

// The rendering itself is tested in norns-kit, where it is.

function stateFor(doc: string, cursor: number): EditorState {
  const state = EditorState.create({ doc, selection: { anchor: cursor }, extensions: [markdown({ base: markdownLanguage })] })
  ensureSyntaxTree(state, state.doc.length, 5000)
  return state
}

describe('imageSource', () => {
  it('resolves local paths through the workspace protocol and blocks other schemes', () => {
    expect(imageSource('img/moon.png', 'C:\\notes')).toBe(localFileUrl('C:\\notes\\img\\moon.png'))
    expect(imageSource('my%20pic.png', 'C:\\notes')).toBe(localFileUrl('C:\\notes\\my pic.png'))
    expect(imageSource('D:\\pics\\a.png', 'C:\\notes')).toBe(localFileUrl('D:\\pics\\a.png'))
    expect(imageSource('https://example.org/a.png', 'C:\\notes')).toBe('https://example.org/a.png')
    expect(imageSource('file:///C:/secret.png', 'C:\\notes')).toBe('')
    expect(imageSource('javascript:alert(1)', 'C:\\notes')).toBe('')
    expect(imageSource('a.png', '')).toBe('')
  })
})

describe('focusedBlock', () => {
  it('is the paragraph around the cursor, or the line between blocks', () => {
    const doc = 'first para\nstill first\n\nsecond'
    expect(focusedBlock(stateFor(doc, 3))).toEqual({ from: 0, to: 22 })
    expect(focusedBlock(stateFor(doc, 23))).toEqual({ from: 23, to: 23 })
  })
})
