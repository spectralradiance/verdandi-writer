import { describe, expect, it } from 'vitest'
import { parseTable, unwrappedColumns } from './tableWidget'

const long = 'the speaker wakes into a ruined world, descends through hell to the bottomless abyss, and there meets the woman'

describe('unwrappedColumns', () => {
  it('keeps short columns on one line and lets the long one wrap', () => {
    const table = parseTable(
      [
        '| Act | Sections | In one line |',
        '|---|---|---|',
        `| 1.3 Catastrophe | The Fall · The Abyss · The Epiphany | ${long} |`,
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
