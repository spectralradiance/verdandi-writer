import { syntaxTree } from '@codemirror/language'
import { type EditorState, type Extension, Facet, type Range, StateEffect, StateField } from '@codemirror/state'
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate, WidgetType } from '@codemirror/view'
import type { SyntaxNode } from '@lezer/common'

import { dirname, localFileUrl, resolvePath } from '../../../shared/paths'
import { LIST_PREFIX, listEditing } from './lists'
import { notesMarkersCollapse } from './notesBlocks'
import { speechRange } from './speechMark'
import { TableWidget } from './tableWidget'

/**
 * Typora-style live rendering.
 *
 * Markdown syntax is hidden everywhere except in the element the cursor touches:
 * inline marks reveal when the cursor is inside that span, line markers (#, >)
 * when the cursor is on that line, and fences/tables when it is inside the block.
 * List markers stay drawn while their line is edited (see lists.ts). The document
 * text itself is never changed.
 */

/** Absolute path of the open file, used to resolve relative image links. */
export const documentPath = Facet.define<string, string>({ combine: (values) => values[0] ?? '' })

/**
 * The folder images resolve against, when it is not the open file's folder: a
 * document folder's own path, whose images are in it (Obsidian keeps them in
 * `attachments/`).
 */
export const imageFolder = Facet.define<string, string>({ combine: (values) => values[0] ?? '' })

/** `![[map.png]]`, `![[map.png|Map]]`, `![[map.png|300]]`: Obsidian's image embeds. */
export const WIKI_IMAGE = /!\[\[([^\]|#]+\.(?:png|jpe?g|gif|webp|svg|avif|bmp))(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]/gi

/**
 * Where an image embed's file may be, in order: the folder's `attachments/` (where
 * Obsidian and Verdandi put them), then the folder itself. A path in the embed is
 * taken from the folder.
 */
export function wikiImageSources(name: string, folder: string): string[] {
  if (!folder) return []
  const clean = name.trim()
  if (/^[a-z][a-z0-9+.-]*:/i.test(clean) || clean.startsWith('/') || clean.startsWith('\\')) return []
  return clean.includes('/')
    ? [localFileUrl(resolvePath(folder, clean))]
    : [localFileUrl(resolvePath(folder, `attachments/${clean}`)), localFileUrl(resolvePath(folder, clean))]
}

export interface Span {
  from: number
  to: number
}

function touches(spans: readonly Span[], from: number, to: number): boolean {
  return spans.some((span) => span.from <= to && span.to >= from)
}

function touchesLines(state: EditorState, spans: readonly Span[], from: number, to: number): boolean {
  return touches(spans, state.doc.lineAt(from).from, state.doc.lineAt(to).to)
}

class BulletWidget extends WidgetType {
  eq(): boolean {
    return true
  }

  toDOM(): HTMLElement {
    const bullet = document.createElement('span')
    bullet.className = 'cm-md-bullet'
    bullet.textContent = '•'
    return bullet
  }
}

/** A list item's marker (a bullet or number, or nothing before a task box) in a box as wide as the item's indent. */
class ListPrefixWidget extends WidgetType {
  readonly text: string
  readonly width: number
  readonly slot: number

  constructor(text: string, width: number, slot: number) {
    super()
    this.text = text
    this.width = width
    this.slot = slot
  }

  eq(other: ListPrefixWidget): boolean {
    return other.text === this.text && other.width === this.width && other.slot === this.slot
  }

  toDOM(): HTMLElement {
    const box = document.createElement('span')
    box.className = this.text === '•' ? 'cm-md-list-prefix cm-md-bullet' : 'cm-md-list-prefix cm-md-listmark'
    box.style.width = `${this.width.toFixed(2)}em`
    box.style.paddingLeft = `${Math.max(0, this.width - this.slot).toFixed(2)}em`
    box.textContent = this.text
    return box
  }
}

class RuleWidget extends WidgetType {
  eq(): boolean {
    return true
  }

  toDOM(): HTMLElement {
    const rule = document.createElement('span')
    rule.className = 'cm-md-hr'
    return rule
  }
}

class FenceLabelWidget extends WidgetType {
  readonly info: string

  constructor(info: string) {
    super()
    this.info = info
  }

  eq(other: FenceLabelWidget): boolean {
    return other.info === this.info
  }

  toDOM(): HTMLElement {
    const label = document.createElement('span')
    label.className = 'cm-md-fence-label'
    label.textContent = this.info
    return label
  }
}

class CheckboxWidget extends WidgetType {
  readonly checked: boolean

  constructor(checked: boolean) {
    super()
    this.checked = checked
  }

  eq(other: CheckboxWidget): boolean {
    return other.checked === this.checked
  }

  toDOM(view: EditorView): HTMLElement {
    const box = document.createElement('input')
    box.type = 'checkbox'
    box.className = 'cm-md-checkbox'
    box.checked = this.checked
    box.setAttribute('aria-label', this.checked ? 'Mark task not done' : 'Mark task done')
    box.addEventListener('mousedown', (event) => {
      event.preventDefault()
      if (view.state.readOnly) return
      const position = view.posAtDOM(box)
      const marker = view.state.doc.sliceString(position, position + 3)
      if (!/^\[[ xX]\]$/.test(marker)) return
      view.dispatch({ changes: { from: position + 1, to: position + 2, insert: this.checked ? ' ' : 'x' } })
    })
    return box
  }
}

class ImageWidget extends WidgetType {
  readonly src: string
  readonly alt: string
  /** Other places to look, in order, if the image is not at `src`. */
  readonly fallbacks: readonly string[]

  constructor(src: string, alt: string, fallbacks: readonly string[] = []) {
    super()
    this.src = src
    this.alt = alt
    this.fallbacks = fallbacks
  }

  eq(other: ImageWidget): boolean {
    return other.src === this.src && other.alt === this.alt && other.fallbacks.join('\n') === this.fallbacks.join('\n')
  }

  toDOM(): HTMLElement {
    // The root element must never be replaced after rendering: CodeMirror would
    // read the swapped-in node as typed text. Only its children change.
    const wrapper = document.createElement('span')
    wrapper.className = 'cm-md-image-wrap'
    const showBroken = () => {
      const placeholder = document.createElement('span')
      placeholder.className = 'cm-md-image-broken'
      placeholder.textContent = this.alt ? `Image not found: ${this.alt}` : 'Image not found'
      wrapper.replaceChildren(placeholder)
    }
    if (!this.src) {
      showBroken()
      return wrapper
    }
    const image = document.createElement('img')
    image.className = 'cm-md-image'
    image.src = this.src
    image.alt = this.alt
    const next = [...this.fallbacks]
    image.addEventListener('error', () => {
      const source = next.shift()
      if (source) image.src = source
      else showBroken()
    })
    wrapper.append(image)
    return wrapper
  }
}

const bullet = new BulletWidget()
const rule = new RuleWidget()
const hidden = Decoration.replace({})

/** Maps a Markdown image target to something the renderer may load. */
export function imageSource(raw: string, documentDirectory: string): string {
  const target = raw.trim().replace(/^<(.*)>$/, '$1')
  if (/^(https:|data:image\/)/i.test(target)) return target
  const windowsDrivePath = /^[a-z]:[\\/]/i.test(target)
  if (!windowsDrivePath && /^[a-z][a-z0-9+.-]*:/i.test(target)) return '' // file:, javascript:, http: …
  if (!documentDirectory) return ''
  let decoded = target
  try {
    decoded = decodeURI(target)
  } catch {
    // keep the raw target
  }
  return localFileUrl(resolvePath(documentDirectory, decoded))
}

/** Whether the editor has the focus, kept in the state so the table field can see it. */
const setFocused = StateEffect.define<boolean>()
const focusedField = StateField.define<boolean>({
  create: () => false,
  update: (value, transaction) => transaction.effects.reduce((current, effect) => (effect.is(setFocused) ? effect.value : current), value),
})
const trackFocus = [focusedField, EditorView.focusChangeEffect.of((_state, focusing) => setFocused.of(focusing))]

/**
 * A table is shown as a widget unless the selection is inside it while the editor has
 * the focus (block widgets must span whole lines). An editor nobody has clicked into
 * keeps its cursor at the start, so a section that opens with a table would otherwise
 * show its source. One being read aloud is drawn too, so the cell being said can be seen,
 * until the cursor is moved. Without focus tracking (as in tests), the selection alone decides.
 */
export function tableCollapses(state: EditorState, node: { from: number; to: number }): boolean {
  const first = state.doc.lineAt(node.from)
  const last = state.doc.lineAt(node.to)
  const focused = state.field(focusedField, false) ?? true
  const speech = state.field(speechRange, false)
  const spoken = speech?.untouched && speech.from >= node.from && speech.to <= node.to
  return first.from === node.from && last.to === node.to && !(focused && !spoken && touches(state.selection.ranges, node.from, node.to))
}

const LEAF_BLOCKS = new Set([
  'Paragraph', 'FencedCode', 'CodeBlock', 'HTMLBlock', 'HorizontalRule', 'LinkReference', 'CommentBlock',
  'ATXHeading1', 'ATXHeading2', 'ATXHeading3', 'ATXHeading4', 'ATXHeading5', 'ATXHeading6',
  'SetextHeading1', 'SetextHeading2',
])

function buildTableDecorations(state: EditorState): DecorationSet {
  const decorations: Range<Decoration>[] = []
  syntaxTree(state).iterate({
    enter: (node) => {
      if (node.name === 'Table') {
        if (tableCollapses(state, node)) {
          const speech = state.field(speechRange, false)
          const speaking = speech && speech.from >= node.from && speech.to <= node.to ? speech.from - node.from : null
          const widget = new TableWidget(state.doc.sliceString(node.from, node.to), speaking)
          decorations.push(Decoration.replace({ widget, block: true }).range(node.from, node.to))
        }
        return false
      }
      return !LEAF_BLOCKS.has(node.name)
    },
  })
  return Decoration.set(decorations)
}

const tableField = StateField.define<DecorationSet>({
  create: buildTableDecorations,
  update(value, transaction) {
    const reparsed = syntaxTree(transaction.startState) !== syntaxTree(transaction.state)
    const focus = transaction.effects.some((effect) => effect.is(setFocused))
    const speech = transaction.startState.field(speechRange, false) !== transaction.state.field(speechRange, false)
    return transaction.docChanged || transaction.selection || reparsed || focus || speech ? buildTableDecorations(transaction.state) : value
  },
  provide: (field) => EditorView.decorations.from(field),
})

/**
 * Builds the inline and line decorations. `active` holds the spans the cursor
 * reveals (empty when the editor is not focused); `ranges` limits work to what
 * is visible. The hidden starts of list lines are added to `atomic`, for the cursor to skip.
 */
/** Room for a list marker, in em: a bullet, a number (by its digits), and a task's checkbox. */
const BULLET_ROOM = 1.3
const TASK_ROOM = 1.5
const markerRoom = (marker: string) => 0.9 + 0.6 * marker.replace(/\D/g, '').length
/** A marker with nothing after it yet, still being typed. */
const BARE_MARKER = /^(?:[-*+]|\d+[.)])$/

export function buildLiveDecorations(
  state: EditorState,
  active: readonly Span[],
  ranges: readonly Span[] = [{ from: 0, to: state.doc.length }],
  atomic: Range<Decoration>[] = [],
): DecorationSet {
  const decorations: Range<Decoration>[] = []
  const doc = state.doc
  const documentDirectory = state.facet(imageFolder) || dirname(state.facet(documentPath))

  const lineClass = (position: number, className: string) => {
    decorations.push(Decoration.line({ class: className }).range(doc.lineAt(position).from))
  }
  const eachLine = (from: number, to: number, className: string) => {
    for (let number = doc.lineAt(from).number; number <= doc.lineAt(to).number; number += 1) {
      decorations.push(Decoration.line({ class: className }).range(doc.line(number).from))
    }
  }
  const hide = (from: number, to: number) => {
    if (to > from) decorations.push(hidden.range(from, to))
  }
  const mark = (from: number, to: number, className: string, attributes?: Record<string, string>) => {
    if (to > from) decorations.push(Decoration.mark({ class: className, attributes }).range(from, to))
  }
  const replace = (from: number, to: number, widget: WidgetType) => {
    decorations.push(Decoration.replace({ widget }).range(from, to))
  }
  /** End of a marker plus the single space that follows it, if any. */
  const withSpace = (to: number, limit: number) => (to < limit && doc.sliceString(to, to + 1) === ' ' ? to + 1 : to)

  const heading = (node: SyntaxNode, level: string) => {
    lineClass(node.from, `cm-md-heading cm-md-h${level}`)
    if (touchesLines(state, active, node.from, node.to)) return
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.name !== 'HeaderMark') continue
      if (child.from === node.from) {
        hide(child.from, withSpace(child.to, node.to))
      } else {
        let start = child.from
        while (start > node.from && doc.sliceString(start - 1, start) === ' ') start -= 1
        hide(start, child.to)
      }
    }
  }

  const setextHeading = (node: SyntaxNode, level: string) => {
    const underline = node.getChild('HeaderMark')
    const textEnd = underline ? Math.max(node.from, underline.from - 1) : node.to
    eachLine(node.from, textEnd, `cm-md-heading cm-md-h${level}`)
    if (!underline) return
    lineClass(underline.from, 'cm-md-setext-mark')
    if (!touchesLines(state, active, node.from, node.to)) hide(underline.from, underline.to)
  }

  const codeBlock = (node: SyntaxNode) => {
    const first = doc.lineAt(node.from)
    const last = doc.lineAt(node.to)
    const revealed = touchesLines(state, active, node.from, node.to)
    for (let number = first.number; number <= last.number; number += 1) {
      const classes = ['cm-md-codeblock']
      if (number === first.number) classes.push('cm-md-codeblock-begin')
      if (number === last.number) classes.push('cm-md-codeblock-end')
      decorations.push(Decoration.line({ class: classes.join(' ') }).range(doc.line(number).from))
    }
    if (node.name !== 'FencedCode' || revealed) return
    const marks = node.getChildren('CodeMark')
    const info = node.getChild('CodeInfo')
    if (marks[0]) {
      lineClass(first.from, 'cm-md-fence')
      replace(first.from, first.to, new FenceLabelWidget(info ? doc.sliceString(info.from, info.to) : ''))
    }
    if (marks.length > 1 && last.number !== first.number) {
      lineClass(last.from, 'cm-md-fence')
      hide(last.from, last.to)
    }
  }

  const link = (node: SyntaxNode) => {
    const url = node.getChild('URL')
    const href = url ? doc.sliceString(url.from, url.to) : ''
    const attributes = href ? { 'data-href': href } : undefined
    const revealed = touches(active, node.from, node.to)
    const marks = node.getChildren('LinkMark')

    if (node.name === 'Autolink') {
      mark(node.from, node.to, 'cm-md-link', attributes)
      if (!revealed) for (const linkMark of marks) hide(linkMark.from, linkMark.to)
      return
    }
    // A bare [text] without a target is just bracketed prose.
    if (marks.length < 2 || (!url && !node.getChild('LinkLabel'))) return
    const textFrom = marks[0].to
    const textTo = marks[1].from
    mark(textFrom, textTo, 'cm-md-link', attributes)
    if (revealed) {
      if (url) mark(url.from, url.to, 'cm-md-url')
    } else {
      hide(node.from, textFrom)
      hide(textTo, node.to)
    }
  }

  const image = (node: SyntaxNode) => {
    // Markdown reads Obsidian's `![[name]]` as an image of `[name]`; image embeds are shown below, and other embeds stay text.
    if (doc.sliceString(node.from, node.from + 3) === '![[') return
    if (touches(active, node.from, node.to) || doc.lineAt(node.from).number !== doc.lineAt(node.to).number) {
      mark(node.from, node.to, 'cm-md-image-source')
      return
    }
    const url = node.getChild('URL')
    const marks = node.getChildren('LinkMark')
    const alt = marks.length >= 2 ? doc.sliceString(marks[0].to, marks[1].from) : ''
    replace(node.from, node.to, new ImageWidget(url ? imageSource(doc.sliceString(url.from, url.to), documentDirectory) : '', alt))
  }

  const listMark = (node: SyntaxNode) => {
    const item = node.parent
    if (prefixed.has(node.from)) return
    if (!item || touchesLines(state, active, node.from, node.to)) {
      mark(node.from, node.to, 'cm-md-listmark')
      return
    }
    if (item.getChild('Task')) {
      hide(node.from, withSpace(node.to, item.to))
    } else if (item.parent?.name === 'BulletList') {
      replace(node.from, node.to, bullet)
    } else {
      mark(node.from, node.to, 'cm-md-listmark')
    }
  }

  // Hanging indents: an item's marker sits in a box of fixed width, and the item's
  // lines (wrapped, or continued in the source) start where its text does.
  const listed = new Set<number>()
  /** Markers drawn in a prefix widget, which their own decorations leave alone. */
  const prefixed = new Set<number>()
  const listItem = (item: SyntaxNode) => {
    if (listed.has(item.from)) return
    listed.add(item.from)
    const first = doc.lineAt(item.from)
    const width = listWidth(item)
    if (width === null) return
    const source = doc.sliceString(item.from, first.to)
    const prefix = LIST_PREFIX.exec(source)
    if (!prefix && !BARE_MARKER.test(source)) return
    const em = `${width.toFixed(2)}em`
    const end = prefix ? item.from + prefix[0].length : first.to
    decorations.push(Decoration.line({ attributes: { style: `padding-left: ${em}; text-indent: -${em}` } }).range(first.from))
    const marker = item.firstChild
    if (prefix) atomic.push(hidden.range(first.from, end))
    if (!marker || (!prefix && touchesLines(state, active, first.from, first.to))) {
      // Not a list yet to whoever is typing it: the marker as typed, in the box.
      mark(first.from, end, 'cm-md-list-prefix', { style: `width: ${em}` })
    } else if (prefix?.[3]) {
      // The box less the checkbox's room, then the checkbox, then the text. (The parser
      // sees no task until it has text, so the box is found in the line.)
      const box = item.from + prefix[1].length + prefix[2].length
      prefixed.add(marker.from).add(box)
      replace(first.from, box, new ListPrefixWidget('', width - TASK_ROOM, 0))
      replace(box, box + 3, new CheckboxWidget(prefix[3] !== ' '))
      hide(box + 3, end)
    } else {
      prefixed.add(marker.from)
      const text = doc.sliceString(marker.from, marker.to)
      const ordered = /\d/.test(text)
      replace(first.from, end, new ListPrefixWidget(ordered ? text : '•', width, ordered ? markerRoom(text) : BULLET_ROOM))
    }
    // The item's other lines of prose, its own (not a nested list's or code).
    for (let child = item.firstChild; child; child = child.nextSibling) {
      if (child.name !== 'Paragraph') continue
      for (let number = doc.lineAt(child.from).number; number <= doc.lineAt(child.to).number; number += 1) {
        const line = doc.line(number)
        if (line.number === first.number) continue
        decorations.push(Decoration.line({ attributes: { style: `padding-left: ${em}` } }).range(line.from))
        const leading = /^\s*/.exec(line.text)![0].length
        hide(line.from, line.from + leading)
        if (leading) atomic.push(hidden.range(line.from, line.from + leading))
      }
    }
  }
  /** An item's indent in em: its parents' plus room for its own marker, or null inside a quote. */
  const listWidth = (item: SyntaxNode): number | null => {
    let width = 0
    for (let node: SyntaxNode | null = item; node; node = node.parent) {
      if (node.name === 'Blockquote') return null
      if (node.name !== 'ListItem') continue
      const before = doc.sliceString(doc.lineAt(node.from).from, node.from)
      if (node === item && before.trim()) return null
      const marker = node.firstChild
      const text = marker ? doc.sliceString(marker.from, marker.to) : '-'
      width += /\d/.test(text) ? markerRoom(text) : BULLET_ROOM
      if (LIST_PREFIX.exec(doc.sliceString(node.from, doc.lineAt(node.from).to))?.[3]) width += TASK_ROOM
    }
    return width
  }

  const tree = syntaxTree(state)
  for (const range of ranges) {
    tree.iterate({
      from: range.from,
      to: range.to,
      enter: (ref) => {
        const node = ref.node
        const atx = /^ATXHeading(\d)$/.exec(ref.name)
        if (atx) {
          heading(node, atx[1])
          return
        }
        const setext = /^SetextHeading(\d)$/.exec(ref.name)
        if (setext) {
          setextHeading(node, setext[1])
          return
        }

        switch (ref.name) {
          case 'Emphasis':
            mark(ref.from, ref.to, 'cm-md-em')
            break
          case 'StrongEmphasis':
            mark(ref.from, ref.to, 'cm-md-strong')
            break
          case 'Strikethrough':
            mark(ref.from, ref.to, 'cm-md-strike')
            break
          case 'InlineCode':
            mark(ref.from, ref.to, 'cm-md-code')
            break
          case 'EmphasisMark':
          case 'StrikethroughMark': {
            const parent = node.parent
            if (parent && !touches(active, parent.from, parent.to)) hide(ref.from, ref.to)
            break
          }
          case 'CodeMark': {
            const parent = node.parent
            if (parent?.name === 'InlineCode' && !touches(active, parent.from, parent.to)) hide(ref.from, ref.to)
            break
          }
          case 'Escape':
            if (!touches(active, ref.from, ref.to)) hide(ref.from, ref.from + 1)
            break
          case 'Blockquote':
            eachLine(ref.from, ref.to, 'cm-md-blockquote')
            break
          case 'QuoteMark':
            if (!touchesLines(state, active, ref.from, ref.to)) hide(ref.from, withSpace(ref.to, doc.lineAt(ref.from).to))
            break
          case 'ListItem':
            listItem(node)
            break
          case 'ListMark':
            listMark(node)
            break
          case 'TaskMarker': {
            const checked = /x/i.test(doc.sliceString(ref.from, ref.to))
            if (!prefixed.has(ref.from) && !touchesLines(state, active, ref.from, ref.to)) replace(ref.from, ref.to, new CheckboxWidget(checked))
            if (checked && node.parent) mark(withSpace(ref.to, node.parent.to), node.parent.to, 'cm-md-task-done')
            break
          }
          case 'HorizontalRule':
            lineClass(ref.from, 'cm-md-hr-line')
            if (!touchesLines(state, active, ref.from, ref.to)) replace(ref.from, ref.to, rule)
            return false
          case 'FencedCode':
          case 'CodeBlock':
            codeBlock(node)
            return false
          case 'Link':
          case 'Autolink':
            link(node)
            break
          case 'Image':
            image(node)
            return false
          case 'URL': {
            const parent = node.parent?.name
            if (parent !== 'Link' && parent !== 'Image' && parent !== 'Autolink' && parent !== 'LinkReference') {
              mark(ref.from, ref.to, 'cm-md-link', { 'data-href': doc.sliceString(ref.from, ref.to) })
            }
            break
          }
          case 'Table':
            if (tableCollapses(state, ref)) return false
            eachLine(ref.from, ref.to, 'cm-md-table-source')
            break
          case 'HTMLTag':
          case 'Comment':
          case 'CommentBlock':
            mark(ref.from, ref.to, 'cm-md-html')
            break
        }
        return undefined
      },
    })
  }
  // Obsidian's image embeds, which Markdown itself doesn't know: shown as images, outside code.
  const inCode = (position: number) => {
    for (let node: SyntaxNode | null = syntaxTree(state).resolveInner(position, 1); node; node = node.parent) {
      if (node.name === 'FencedCode' || node.name === 'CodeBlock' || node.name === 'InlineCode') return true
    }
    return false
  }
  for (const range of ranges) {
    const text = doc.sliceString(range.from, range.to)
    for (const match of text.matchAll(WIKI_IMAGE)) {
      const from = range.from + match.index
      const to = from + match[0].length
      if (doc.lineAt(from).number !== doc.lineAt(to).number || inCode(from)) continue
      if (touches(active, from, to)) {
        mark(from, to, 'cm-md-image-source')
        continue
      }
      const label = match[2]?.trim()
      const alt = label && !/^\d+(?:x\d+)?$/.test(label) ? label : match[1].replace(/\.[^.]+$/, '')
      const [src = '', ...fallbacks] = wikiImageSources(match[1], documentDirectory)
      replace(from, to, new ImageWidget(src, alt, fallbacks))
    }
  }
  return Decoration.set(decorations, true)
}

function activeSpans(view: EditorView): Span[] {
  return view.hasFocus ? view.state.selection.ranges.map(({ from, to }) => ({ from, to })) : []
}

const livePlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet = Decoration.none
    atomic: DecorationSet = Decoration.none

    constructor(view: EditorView) {
      this.build(view)
    }

    build(view: EditorView) {
      const atomic: Range<Decoration>[] = []
      this.decorations = buildLiveDecorations(view.state, activeSpans(view), view.visibleRanges, atomic)
      this.atomic = Decoration.set(atomic, true)
    }

    update(update: ViewUpdate) {
      const reparsed = syntaxTree(update.startState) !== syntaxTree(update.state)
      if (update.docChanged || update.selectionSet || update.viewportChanged || update.focusChanged || reparsed) {
        this.build(update.view)
      }
    }
  },
  {
    decorations: (plugin) => plugin.decorations,
    provide: (plugin) => EditorView.atomicRanges.of((view) => view.plugin(plugin)?.atomic ?? Decoration.none),
  },
)

/** Ctrl/Cmd+click follows a rendered link. */
const linkClicks = EditorView.domEventHandlers({
  mousedown(event) {
    if (!(event.ctrlKey || event.metaKey)) return false
    const target = (event.target as HTMLElement | null)?.closest<HTMLElement>('[data-href]')
    const href = target?.dataset.href
    if (!href || !/^https?:\/\//i.test(href)) return false
    event.preventDefault()
    window.open(href, '_blank')
    return true
  },
})

export const livePreview: Extension = [
  trackFocus, speechRange, livePlugin, listEditing, tableField, linkClicks, notesMarkersCollapse.of(true), EditorView.editorAttributes.of({ class: 'cm-live' }),
]
