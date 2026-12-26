// Comments (docs/FORMAT.md, "Comments"). The words a comment is about are marked in the
// text, `==these words==[c1]`, and what it says is a row of a table at the end of the same
// file, under a "Comments" heading. The editor's text has the marks; the tables are read
// and written apart from it, so they are never a section or part of the text.

import { splitSections } from './document'

export interface DocComment {
  /** `c1`, `c2`…: unique in its file, and kept when text moves. */
  id: string
  /** The words it is about, as they were when it was last saved with them. */
  quote: string
  text: string
  /** The marked words are no longer in the text (worked out, not saved). */
  gone?: boolean
}

/** Each layer's comments (`output` is the text itself), in the order of its text. */
export type LayerComments = Record<string, DocComment[]>

/** `==words==[c1]`, on one line. A new one each time: it keeps its place between matches. */
export const commentMarks = () => /==((?:(?!==)[^\n])+)==\[(c\d+)\]/g

export function commentRefs(text: string): { id: string; quote: string }[] {
  return [...text.matchAll(commentMarks())].map((match) => ({ id: match[2], quote: match[1] }))
}

/** The text without its comments' marks. */
export function stripComments(text: string): string {
  return text.includes('==[c') ? text.replace(commentMarks(), '$1') : text
}

/** The text without the marks of one comment. */
export function unmarkComment(text: string, id: string): string {
  return text.replace(commentMarks(), (whole, words: string, own: string) => (own === id ? words : whole))
}

// ---------------------------------------------------------------------------
// The table

const TABLE = /(?:^|\n)#{1,6}[ \t]+Comments[ \t]*\n(?:[ \t]*\n)*[ \t]*\|[ \t]*#[ \t]*\|[ \t]*Text[ \t]*\|[ \t]*Comment[ \t]*\|[ \t]*\n[ \t]*\|[-:| \t]+\|[ \t]*((?:\n[ \t]*\|.*)*)\s*$/i
const ROW = /^[ \t]*\|[ \t]*(c\d+)[ \t]*\|(.*)\|[ \t]*$/

const toCell = (text: string) => text.trim().replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>')
const fromCell = (cell: string) => cell.trim().replace(/<br\s*\/?>/gi, '\n').replace(/\\\|/g, '|')

/**
 * A file's body without its table of comments, and the comments. A table with a row that
 * isn't a comment's is someone's own, and stays in the body.
 */
export function splitComments(body: string): { body: string; comments: DocComment[] } {
  const match = TABLE.exec(body)
  if (!match) return { body, comments: [] }
  const comments: DocComment[] = []
  for (const line of match[1].split('\n').filter((item) => item.trim())) {
    const row = ROW.exec(line)
    const cells = row?.[2].split(/(?<!\\)\|/)
    if (!row || cells?.length !== 2 || comments.some((comment) => comment.id === row[1])) return { body, comments: [] }
    comments.push({ id: row[1], quote: fromCell(cells[0]), text: fromCell(cells[1]) })
  }
  const before = body.slice(0, match.index).trimEnd()
  return { body: before ? `${before}\n` : '', comments }
}

/** A body with its table of comments at the end, if it has any; `level` is the heading's. */
export function joinComments(body: string, comments: readonly DocComment[], level = 2): string {
  if (comments.length === 0) return body
  const rows = comments.map((comment) => `| ${comment.id} | ${toCell(comment.quote)} | ${toCell(comment.text)} |`)
  const table = [`${'#'.repeat(level)} Comments`, '', '| # | Text | Comment |', '|---|---|---|', ...rows].join('\n')
  const before = body.trimEnd()
  return `${before ? `${before}\n\n` : ''}${table}\n`
}

// ---------------------------------------------------------------------------
// Comments and the text

/** Each layer's text through the whole document, for finding its marks. */
export function layerTexts(text: string, layers: readonly string[]): Record<string, string> {
  const sections = splitSections(text, layers)
  return Object.fromEntries(['output', ...layers].map((layer) => [
    layer, sections.map((section) => (layer === 'output' ? section.output : section.layers[layer] ?? '')).join('\n'),
  ]))
}

/**
 * The comments lined up with the text: in the order of their marks, with the words marked
 * now. One whose words moved to another layer goes with them; one whose words are gone is
 * kept, last. A mark with no comment (typed by hand) gets an empty one, or the one in
 * `removed` (deleted, then brought back by undo).
 */
export function settleComments(texts: Record<string, string>, comments: LayerComments, removed: LayerComments = {}): LayerComments {
  const refs = Object.fromEntries(Object.entries(texts).map(([layer, text]) => [layer, commentRefs(text)]))
  const marked = (layer: string, id: string) => refs[layer]?.some((ref) => ref.id === id) ?? false
  const moved = new Set<string>()
  const settled: LayerComments = {}
  for (const layer of Object.keys(texts)) {
    const seen = new Set<string>()
    const list: DocComment[] = []
    for (const ref of refs[layer]) {
      if (seen.has(ref.id)) continue
      seen.add(ref.id)
      let known = comments[layer]?.find((comment) => comment.id === ref.id)
      if (!known) {
        const from = Object.keys(comments).find((other) => other !== layer && !marked(other, ref.id) && !moved.has(`${other}:${ref.id}`)
          && comments[other].some((comment) => comment.id === ref.id && comment.quote === ref.quote))
        if (from) {
          moved.add(`${from}:${ref.id}`)
          known = comments[from].find((comment) => comment.id === ref.id)
        }
      }
      known ??= removed[layer]?.find((comment) => comment.id === ref.id)
      list.push({ id: ref.id, quote: ref.quote, text: known?.text ?? '' })
    }
    settled[layer] = list
  }
  for (const [layer, list] of Object.entries(comments)) {
    const left = list.filter((comment) => !marked(layer, comment.id) && !moved.has(`${layer}:${comment.id}`))
    if (left.length > 0) settled[layer] = [...(settled[layer] ?? []), ...left.map(({ id, quote, text }) => ({ id, quote, text, gone: true }))]
  }
  return Object.fromEntries(Object.entries(settled).filter(([, list]) => list.length > 0))
}

/** An id no comment or mark in the layer has, nor one deleted since the document opened. */
export function newCommentId(text: string, ...lists: (readonly DocComment[] | undefined)[]): string {
  const used = [...commentRefs(text), ...lists.flatMap((list) => list ?? [])].map(({ id }) => Number(id.slice(1)))
  return `c${Math.max(0, ...used) + 1}`
}

/** Whether two lists of comments would be written the same. */
export function sameComments(left: readonly DocComment[], right: readonly DocComment[]): boolean {
  const key = (list: readonly DocComment[]) => JSON.stringify(list.map(({ id, quote, text }) => [id, quote.trim(), text.trim()]))
  return key(left) === key(right)
}
