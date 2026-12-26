import { EditorSelection, EditorState } from '@codemirror/state'
import { describe, expect, it } from 'vitest'

import { commentRange } from './comments'

const at = (doc: string, anchor: number, head = anchor) => {
  const state = EditorState.create({ doc, selection: EditorSelection.single(anchor, head) })
  const range = commentRange(state)
  return 'error' in range ? range.error : doc.slice(range.from, range.to)
}

describe('commentRange', () => {
  it('takes the selected words, without the spaces around them or the marks before them', () => {
    expect(at('The old mill stood.', 3, 13)).toBe('old mill')
    expect(at('- [ ] Fix it\nNext', 0, 13)).toBe('Fix it')
  })

  it('takes the paragraph when nothing is selected', () => {
    expect(at('## A title', 5)).toBe('A title')
  })

  it('says why it cannot', () => {
    expect(at('One.\n\nTwo.', 0, 8)).toContain('one paragraph')
    expect(at('A ==b==[c1] c', 0, 13)).toContain('already have a comment')
    expect(at('A ==b== c', 0, 9)).toContain('highlight')
    expect(at('', 0)).toContain('Select the words')
  })
})
