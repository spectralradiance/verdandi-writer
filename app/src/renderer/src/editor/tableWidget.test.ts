import { describe, expect, it } from 'vitest'
import { parseTable, unwrappedColumns } from './tableWidget'

const long = 'the keeper rows out to the lighthouse, climbs the stairs in the dark to the lamp room, and there finds the letter'

describe('unwrappedColumns', () => {
  it('keeps short columns on one line and lets the long one wrap', () => {
    const table = parseTable(
      [
        '| Act | Sections | In one line |',
        '|---|---|---|',
        `| 1.3 Night Watch | The Boat · The Stairs · The Letter | ${long} |`,
      ].join('\n'),
    )
    expect(unwrappedColumns(table)).toEqual([true, true, false])
  })

  it('always lets the longest column wrap, even when every column is short', () => {
    expect(unwrappedColumns(parseTable('| a | bb |\n|---|---|\n| c | dd |'))).toEqual([true, false])
  })

  it('lets columns over the limit wrap, and counts text without its markup', () => {
    const table = parseTable(
      ['| A | B | C |', '|---|---|---|', `| **short** | ${'x'.repeat(41)} | ${long} |`].join('\n'),
    )
    expect(unwrappedColumns(table)).toEqual([true, false, false])
  })

  it('stops keeping columns whole once together they would leave the long one no room', () => {
    const cell = 'y'.repeat(38)
    const table = parseTable(['| A | B | C | D |', '|---|---|---|---|', `| ${cell} | ${cell} | ${cell} | ${long} |`].join('\n'))
    expect(unwrappedColumns(table)).toEqual([true, true, false, false])
  })
})
