// Where the cells of a Markdown table are, for drawing it and for reading it aloud.

export interface CellRange {
  from: number
  to: number
}

export interface TableRange extends CellRange {
  /** Each row's cells as offsets into the text, the header first; the line of dashes is left out. */
  rows: CellRange[][]
}

/** The cells of a table's row: split at pipes, except escaped ones and those in inline code; without the spaces around them. */
export function rowCells(line: string): CellRange[] {
  let start = line.length - line.trimStart().length
  let end = line.trimEnd().length
  if (line[start] === '|') start += 1
  if (end > start && line[end - 1] === '|' && line[end - 2] !== '\\') end -= 1
  const cells: CellRange[] = []
  const add = (from: number, to: number) => {
    const text = line.slice(from, to)
    const lead = text.length - text.trimStart().length
    cells.push(text.trim() ? { from: from + lead, to: from + text.trimEnd().length } : { from, to: from })
  }
  let from = start
  let inCode = false
  for (let index = start; index < end; index += 1) {
    if (line[index] === '\\' && line[index + 1] === '|') index += 1
    else if (line[index] === '`') inCode = !inCode
    else if (line[index] === '|' && !inCode) {
      add(from, index)
      from = index + 1
    }
  }
  add(from, end)
  return cells
}

const DASHES = /^[ \t]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/
/** A line that ends a table without a blank line before it. */
const OTHER_BLOCK = /^[ \t]*(?:#{1,6}[ \t]|>|```|~~~|:::|<!--)/

/** The tables in a text: a row of names, a line of dashes with as many columns, and the rows to the next blank line. */
export function tablesIn(text: string): TableRange[] {
  const lines: { text: string; from: number }[] = []
  let at = 0
  for (const line of text.split('\n')) {
    lines.push({ text: line, from: at })
    at += line.length + 1
  }
  const tables: TableRange[] = []
  let fence: string | null = null
  for (let index = 0; index < lines.length; index += 1) {
    const mark = /^[ \t]*(```+|~~~+)/.exec(lines[index].text)?.[1]
    if (mark) fence = fence === null ? mark[0] : mark[0] === fence ? null : fence
    const dashes = lines[index + 1]?.text
    if (fence !== null || mark || !lines[index].text.includes('|') || !dashes?.includes('|') || !DASHES.test(dashes)) continue
    const columns = rowCells(lines[index].text).length
    if (rowCells(dashes).length !== columns) continue
    let last = index + 1
    while (lines[last + 1]?.text.trim() && !OTHER_BLOCK.test(lines[last + 1].text)) last += 1
    const rows = lines.slice(index, last + 1).filter((_, row) => row !== 1)
      // Cells past the last column aren't shown.
      .map((line) => rowCells(line.text).slice(0, columns).map((cell) => ({ from: line.from + cell.from, to: line.from + cell.to })))
    tables.push({ from: lines[index].from, to: lines[last].from + lines[last].text.length, rows })
    index = last
  }
  return tables
}
