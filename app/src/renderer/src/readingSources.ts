// What reading aloud reads: a source gives the pieces to say, in order, from a starting
// place to the end of the text it holds, and highlights the one being said. The document's
// sections (any layer) are one source; rendered text such as the AI panel's replies another.

import { sentenceRanges } from '@norn-apps/speech'

import { CELL_PAUSE, ROW_PAUSE, speakableText, speechSegments } from '../../shared/speech'
import { rawRange } from '../../shared/spokenWords'
import type { MarkdownEditorHandle } from './editor/MarkdownEditor'
import { sentenceHighlight, wordHighlight } from './speechFade'

/** A piece to say. Each source adds what it needs to find the words again. */
export interface Piece {
  text: string
  /** Quiet to leave after it, in milliseconds at normal speed. */
  pause?: number
}

export interface ReadingSource {
  /**
   * Every piece to say, and which to start at. With `resume` (a piece said before), starts
   * there again in the text as it is now; without it, at the source's own starting place.
   */
  gather(resume: Piece | null): { pieces: Piece[]; index: number }
  /** Highlights a piece and keeps it in view, or clears the highlight (null). */
  show(piece: Piece | null): void
  /** Highlights a word of the piece being said, [start, end) in its text. */
  showWord(piece: Piece, start: number, end: number): void
}

interface SectionPiece extends Piece {
  row: number
  kind: string
  start: number
  end: number
  /** The section's text from `start` to `end`, before its whitespace was evened out. */
  raw: string
}

/** The document's sections: one layer, from the selection or the top of the screen. */
export function editorSource(editor: { readonly current: MarkdownEditorHandle | null }): ReadingSource {
  return {
    gather(resume) {
      const from = resume as SectionPiece | null
      const source = editor.current?.speechRows?.(from ? { id: from.row, kind: from.kind, offset: from.start } : null)
      if (!source) return { pieces: [], index: 0 }
      const pieces: SectionPiece[] = source.rows.flatMap((row) => {
        const said = speakableText(row.text)
        return speechSegments(row.id, row.text).map((segment) => ({ ...segment, kind: source.kind, raw: said.slice(segment.start, segment.end) }))
      })
      const start = source.start
      if (!start) return { pieces, index: 0 }
      // The piece the start is in, else the first piece after it.
      const index = pieces.findIndex((piece) => piece.row === start.id && piece.end > start.offset)
      const rowAt = source.rows.findIndex((row) => row.id === start.id)
      const later = pieces.findIndex((piece) => source.rows.findIndex((row) => row.id === piece.row) > rowAt)
      return { pieces, index: index >= 0 ? index : Math.max(0, later) }
    },
    show(piece) {
      const section = piece as SectionPiece | null
      editor.current?.markSpeechIn?.(section ? { id: section.row, kind: section.kind } : null, section ? { from: section.start, to: section.end } : null)
    },
    showWord(piece, start, end) {
      const section = piece as SectionPiece
      const range = rawRange(section.raw, start, end)
      if (range) editor.current?.markSpokenWordIn?.({ id: section.row, kind: section.kind }, { from: range[0], to: range[1] })
    },
  }
}

/** Only the selected text of a document, whole sentences or not; reading it again reads the same place. */
export function selectedTextSource(editor: { readonly current: MarkdownEditorHandle | null }): ReadingSource {
  const { show, showWord } = editorSource(editor)
  const selected = editor.current?.speechRows?.(null)
  return {
    gather(resume) {
      const start = selected?.start
      if (!selected || !start?.end) return { pieces: [], index: 0 }
      const { offset, end } = start
      // As the text is now.
      const source = editor.current?.speechRows?.({ id: start.id, kind: selected.kind, offset })
      const text = source?.rows.find((row) => row.id === start.id)?.text ?? ''
      const said = speakableText(text)
      const pieces: SectionPiece[] = speechSegments(start.id, text).flatMap((segment) => {
        const piece = { from: Math.max(segment.start, offset), to: Math.min(segment.end, end) }
        const words = said.slice(piece.from, piece.to).replace(/\s+/g, ' ').trim()
        return piece.from < piece.to && /[\p{L}\p{N}]/u.test(words)
          ? [{ row: start.id, kind: selected.kind, start: piece.from, end: piece.to, text: words, raw: said.slice(piece.from, piece.to), pause: segment.pause }] : []
      })
      const from = resume as SectionPiece | null
      return { pieces, index: from ? Math.max(0, pieces.findIndex((piece) => piece.end > from.start)) : 0 }
    },
    show,
    showWord,
  }
}

/** Marks an element whose text can be read aloud, and the parts of it that are read. */
export const READ_ROOT = 'data-read-aloud'
export const READ_TEXT = 'data-read-aloud-text'

/** Elements that hold a run of text of their own, read as a unit like a paragraph. */
const LEAF_BLOCKS = 'p, li, h1, h2, h3, h4, h5, h6, pre, blockquote, td, th, dt, dd, figcaption'

interface DomPiece extends Piece {
  /** Index of the block among the root's blocks. */
  block: number
  start: number
  end: number
}

/** The blocks to read in a root, in order: its marked texts, split into paragraphs and the like. */
function blocksIn(root: Element): Element[] {
  return [...root.querySelectorAll(`[${READ_TEXT}]`)].flatMap((text) => {
    const leaves = [...text.querySelectorAll(LEAF_BLOCKS)].filter((leaf) => !leaf.querySelector(LEAF_BLOCKS))
    return leaves.length ? leaves : [text]
  })
}

/** A block's text nodes, with where each starts in the block's text. */
function textNodes(block: Element): { node: Text; start: number }[] {
  const out: { node: Text; start: number }[] = []
  const walker = block.ownerDocument.createTreeWalker(block, NodeFilter.SHOW_TEXT)
  let at = 0
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    out.push({ node: node as Text, start: at })
    at += (node as Text).data.length
  }
  return out
}

/** A DOM range over [start, end) of a block's text. */
function rangeIn(block: Element, start: number, end: number): Range | null {
  const nodes = textNodes(block)
  const locate = (offset: number) => {
    const found = nodes.findLast((entry) => entry.start <= offset)
    return found ? { node: found.node, offset: Math.min(offset - found.start, found.node.data.length) } : null
  }
  const from = locate(start)
  // Its end is in the text its last character is in, not the start of the next.
  const last = locate(Math.max(start, end - 1))
  const to = last && { node: last.node, offset: Math.min(last.offset + (end > start ? 1 : 0), last.node.data.length) }
  if (!from || !to) return null
  const range = block.ownerDocument.createRange()
  range.setStart(from.node, from.offset)
  range.setEnd(to.node, to.offset)
  return range
}

/** Where a DOM position falls: which block, and the offset in its text (null if in none). */
function placeOf(blocks: Element[], node: Node, offset: number): { block: number; offset: number } | null {
  for (let index = 0; index < blocks.length; index += 1) {
    const block = blocks[index]
    if (!block.contains(node)) {
      // A position between blocks starts at the next one.
      if (block.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_PRECEDING) return { block: index, offset: 0 }
      continue
    }
    const range = block.ownerDocument.createRange()
    range.setStart(block, 0)
    range.setEnd(node, offset)
    return { block: index, offset: range.toString().length }
  }
  return null
}

/**
 * Rendered text inside `root` (an element marked with READ_ROOT), from `from` (a selection
 * or a clicked point) to the end of the root. The sentence being said is highlighted with
 * the CSS Custom Highlight API, which leaves the page's own markup alone.
 */
export function domSource(root: Element, from: { node: Node; offset: number } | null): ReadingSource {
  let blocks: Element[] = []
  return {
    gather(resume) {
      blocks = blocksIn(root)
      const pieces: DomPiece[] = blocks.flatMap((block, index) => {
        const text = block.textContent ?? ''
        const cell = block.closest('td, th')
        const pause = cell ? (cell.nextElementSibling ? CELL_PAUSE : ROW_PAUSE) : undefined
        return sentenceRanges(text).map(([start, end], at, all) => ({
          block: index, start, end, text: text.slice(start, end).replace(/\s+/g, ' ').trim(), ...(at === all.length - 1 && pause ? { pause } : {}),
        }))
      }).filter((piece) => /[\p{L}\p{N}]/u.test(piece.text))
      const previous = resume as DomPiece | null
      const place = previous ? { block: previous.block, offset: previous.start } : from ? placeOf(blocks, from.node, from.offset) : null
      if (!place) return { pieces, index: 0 }
      const index = pieces.findIndex((piece) => piece.block > place.block || (piece.block === place.block && piece.end > place.offset))
      return { pieces, index: Math.max(0, index) }
    },
    show(piece) {
      wordHighlight.show(null)
      if (!piece) {
        sentenceHighlight.show(null)
        return
      }
      const { block, start, end } = piece as DomPiece
      const element = blocks[block]
      if (!element?.isConnected) return
      const range = rangeIn(element, start, end)
      if (!range) return
      sentenceHighlight.show(() => (element.isConnected ? rangeIn(element, start, end) : null))
      const box = range.getBoundingClientRect()
      const scroller = element.closest(`[${READ_ROOT}]`)
      const view = scroller?.getBoundingClientRect()
      if (!view || box.top < view.top || box.bottom > view.bottom) element.scrollIntoView({ block: 'nearest' })
      if (view && box.bottom > view.bottom) scroller?.scrollBy({ top: box.bottom - view.bottom + 48 })
    },
    showWord(piece, from, to) {
      const { block, start, end } = piece as DomPiece
      const element = blocks[block]
      const range = element && rawRange((element.textContent ?? '').slice(start, end), from, to)
      if (range) wordHighlight.show(() => (element.isConnected ? rangeIn(element, start + range[0], start + range[1]) : null))
    },
  }
}

/** A source for the current selection, if it is in rendered text marked for reading aloud. */
export function selectionSource(): ReadingSource | null {
  const selection = window.getSelection()
  if (!selection || selection.rangeCount === 0) return null
  const range = selection.getRangeAt(0)
  const start = range.startContainer
  const element = start instanceof Element ? start : start.parentElement
  if (!element || element.closest('.cm-editor')) return null
  const root = element.closest(`[${READ_ROOT}]`)
  return root ? domSource(root, { node: range.startContainer, offset: range.startOffset }) : null
}

/** A source in `root` starting at the selection in it, else at a point on screen (where a context menu was opened). */
export function pointSource(root: Element, x: number, y: number): ReadingSource {
  const selection = window.getSelection()
  if (selection && !selection.isCollapsed && root.contains(selection.anchorNode)) {
    const range = selection.getRangeAt(0)
    return domSource(root, { node: range.startContainer, offset: range.startOffset })
  }
  const caret = document.caretPositionFromPoint?.(x, y)
  return domSource(root, caret ? { node: caret.offsetNode, offset: caret.offset } : null)
}
