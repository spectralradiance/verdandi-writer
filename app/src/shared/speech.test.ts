import { describe, expect, it } from 'vitest'

import { CELL_PAUSE, ROW_PAUSE, speakableText, speechSegments } from './speech'
import { tablesIn } from '@norn-apps/markdown-editor/tables'

describe('speakableText', () => {
  it('blanks Markdown marks but keeps the length', () => {
    const markdown = '## A *bold* [link](http://x.y) and ![[pic.png]] <!-- no -->'
    const text = speakableText(markdown)
    expect(text).toHaveLength(markdown.length)
    expect(text.replace(/\s+/g, ' ').trim()).toBe('A bold link and')
  })
})

describe('speechSegments', () => {
  it('splits blocks and sentences, with offsets into the Markdown', () => {
    const markdown = '# The Heading\n\nThe lamp was lit every night for years. Maren trimmed its **wick** with care.\n- a list item without a stop\n- another item in the list here'
    const segments = speechSegments(7, markdown)
    expect(segments.map((segment) => segment.text)).toEqual([
      'The Heading',
      'The lamp was lit every night for years.',
      'Maren trimmed its wick with care.',
      'a list item without a stop',
      'another item in the list here',
    ])
    const wick = segments[2]
    expect(markdown.slice(wick.start, wick.end)).toBe('Maren trimmed its **wick** with care.')
    expect(wick.row).toBe(7)
  })
})

describe('tables', () => {
  const table = '| Name | **Era** |\n|:---|---:|\n| `a|b` first | 1 |\n| | x \\| y |\n| Longer one here. And a second sentence in it. | [link](http://x.y)<br>two |'
  const markdown = `Before the table there is a line.\n\n${table}\n\nAfter it comes another.`

  it('are said a cell at a time, with no marks, a pause after each cell and a longer one after a row', () => {
    const segments = speechSegments(1, markdown)
    expect(segments.map(({ text, pause }) => [text, pause])).toEqual([
      ['Before the table there is a line.', undefined],
      ['Name', CELL_PAUSE], ['Era', ROW_PAUSE],
      ['a|b first', CELL_PAUSE], ['1', ROW_PAUSE],
      ['x | y', ROW_PAUSE],
      ['Longer one here. And a second sentence in it.', CELL_PAUSE], ['link two', ROW_PAUSE],
      ['After it comes another.', undefined],
    ])
    expect(markdown.slice(segments[1].start, segments[1].end)).toBe('Name')
    expect(speakableText(markdown)).toHaveLength(markdown.length)
  })

  it('are left as they are in code, and pipes in ordinary text start none', () => {
    expect(tablesIn(`\`\`\`\n${table}\n\`\`\``)).toEqual([])
    expect(tablesIn('a | b\n\nc | d')).toEqual([])
    expect(speechSegments(1, 'Some text here as an opening.\n| A | B |\n|---|---|\n| c | d |\n# Next heading').map(({ text }) => text))
      .toEqual(['Some text here as an opening.', 'A', 'B', 'c', 'd', 'Next heading'])
  })
})
