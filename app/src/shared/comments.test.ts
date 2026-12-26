import { describe, expect, it } from 'vitest'

import { joinComments, newCommentId, settleComments, splitComments, stripComments, unmarkComment } from './comments'

describe('the table of comments', () => {
  it('goes to the end of a file and comes back, whatever is in it', () => {
    const comments = [
      { id: 'c1', quote: 'ninety-one years', text: 'Check | the letter.\nThen the log.' },
      { id: 'c3', quote: 'a \\| b', text: '' },
    ]
    const file = joinComments('## One\n\nThe ==ninety-one years==[c1].\n', comments)
    expect(file).toContain('\n\n## Comments\n\n| # | Text | Comment |\n|---|---|---|\n| c1 | ninety-one years | Check \\| the letter.<br>Then the log. |\n')
    expect(splitComments(file)).toEqual({ body: '## One\n\nThe ==ninety-one years==[c1].\n', comments })
    expect(splitComments(joinComments('', comments))).toEqual({ body: '', comments })
  })

  it('leaves a section called Comments, and a table that is someone’s own, alone', () => {
    for (const body of [
      '## Comments\n\nWhat readers said.\n',
      '## Comments\n\n| # | Text | Comment |\n|---|---|---|\n| 1 | mine | yes |\n',
      '## Comments\n\n| # | Text | Comment |\n|---|---|---|\n| c1 | a | b |\n\nMore text.\n',
    ]) expect(splitComments(body)).toEqual({ body, comments: [] })
  })
})

describe('settleComments', () => {
  const comment = (id: string, quote: string, text: string) => ({ id, quote, text })

  it('follows the order and the words of the text, and keeps one whose words are gone', () => {
    expect(settleComments({ output: '==new b==[c2] ==a==[c1]' }, { output: [comment('c1', 'a', 'A'), comment('c2', 'b', 'B'), comment('c3', 'c', 'C')] })).toEqual({
      output: [comment('c2', 'new b', 'B'), comment('c1', 'a', 'A'), { ...comment('c3', 'c', 'C'), gone: true }],
    })
  })

  it('keeps the same number in two layers apart, and moves a comment with its words', () => {
    const both = { output: [comment('c1', 'a', 'Text')], draft: [comment('c1', 'a', 'Draft')] }
    expect(settleComments({ output: '==a==[c1]', draft: '==a==[c1]' }, both)).toEqual(both)
    expect(settleComments({ output: '==a==[c1]', draft: '' }, { draft: [comment('c1', 'a', 'Mine')] })).toEqual({ output: [comment('c1', 'a', 'Mine')] })
  })

  it('brings a deleted comment back when undo brings back its mark', () => {
    expect(settleComments({ output: '==a==[c1]' }, {}, { output: [comment('c1', 'a', 'Back')] })).toEqual({ output: [comment('c1', 'a', 'Back')] })
  })
})

it('numbers past every comment and mark there is', () => {
  expect(newCommentId('==a==[c4]', [{ id: 'c2', quote: '', text: '' }], undefined)).toBe('c5')
  expect(newCommentId('')).toBe('c1')
})

it('takes the marks out, all or one comment’s, leaving plain highlights', () => {
  expect(stripComments('==a==[c1] ==b== ==c d==[c2]')).toBe('a ==b== c d')
  expect(unmarkComment('==a==[c1] ==b==[c2]', 'c1')).toBe('a ==b==[c2]')
})
