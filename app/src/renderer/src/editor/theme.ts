import type { Extension } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { markdownTheme } from '@norn-apps/markdown-editor'

// Colors come from the CSS custom properties in styles.css, so light and dark
// mode follow the system theme without reconfiguring the editor.

/** Verdandi's colors and fonts, by the names norns-kit's Markdown theme has for them. */
const names = EditorView.theme({
  '&': {
    '--md-accent': 'var(--accent)',
    '--md-muted': 'var(--muted)',
    '--md-border': 'var(--border)',
    '--md-surface': 'var(--surface)',
    '--md-mark': 'var(--syntax-mark)',
    '--md-quote-bar': 'var(--quote-bar)',
    '--md-bad': 'var(--bad)',
    '--md-font-mono': 'var(--font-mono)',
    '--md-font-ui': 'var(--font-ui)',
    '--md-code-keyword': 'var(--code-keyword)',
    '--md-code-string': 'var(--code-string)',
    '--md-code-number': 'var(--code-number)',
    '--md-code-function': 'var(--code-function)',
    '--md-code-type': 'var(--code-type)',
    '--md-code-property': 'var(--code-property)',
  },
})

const base = EditorView.theme({
  '&': { height: '100%', backgroundColor: 'var(--bg)', color: 'var(--text)' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'var(--font-source)', lineHeight: '1.6', overflow: 'auto' },
  '.cm-content': {
    maxWidth: '860px',
    margin: '0 auto',
    padding: '40px 32px 45vh',
    caretColor: 'var(--accent)',
  },
  '.cm-line': { padding: '0' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--accent)', borderLeftWidth: '2px' },
  '.cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, ::selection':
    { backgroundColor: 'var(--selection)' },
  '.cm-panels': { backgroundColor: 'var(--surface)', color: 'var(--text)' },
  // Here rather than in styles.css: the app's styles sit in a cascade layer, which CodeMirror's own (light) tooltip outranks.
  '.cm-tooltip': { backgroundColor: 'var(--raised)', color: 'var(--text)', border: '1px solid var(--border)' },
  '.cm-tooltip.cm-tooltip-hover': { borderRadius: '5px', boxShadow: '0 6px 18px rgb(0 0 0 / 0.18)' },
  '.cm-panels.cm-panels-top': { borderBottom: '1px solid var(--border)' },
  '.cm-searchMatch': { backgroundColor: 'var(--search-match)' },
  // The find box's matches (find.ts): every one, and the one selected.
  '.cm-find-match': { backgroundColor: 'var(--search-match)', borderRadius: '2px' },
  '.cm-speech': { backgroundColor: 'color-mix(in srgb, var(--accent) 10%, transparent)', borderRadius: '2px', animation: 'speech-in 160ms ease-out' },
  // A cell keeps its element, so it can fade both ways by itself.
  '.cm-md-table th, .cm-md-table td': { transition: 'background-color 300ms ease-out' },
  '.cm-md-table .cm-speech': { animation: 'none' },
  '.cm-find-current': { backgroundColor: 'var(--search-match-selected)', outline: '1px solid var(--accent)' },
  '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: 'var(--search-match-selected)' },
  '.cm-focus-dim': { opacity: '0.3', transition: 'opacity 120ms' },
  // Notes blocks: a quieter, indented block under the text they belong to.
  '.cm-notes-line': {
    borderLeft: '3px solid var(--quote-bar)',
    paddingLeft: '1em !important',
    color: 'var(--muted)',
    backgroundColor: 'color-mix(in srgb, var(--surface) 65%, transparent)',
  },
  '.cm-notes-top': { paddingTop: '0.3em !important' },
  '.cm-notes-bottom': { paddingBottom: '0.3em !important' },
  '.cm-notes-label': {
    fontFamily: 'var(--font-ui)',
    fontSize: '0.7em',
    letterSpacing: '0.08em',
    textTransform: 'uppercase',
    color: 'var(--muted)',
  },
  '.cm-notes-close-collapsed': { height: '0.35em', lineHeight: '0', overflow: 'hidden', paddingBottom: '0 !important' },
  // The notes view: notes read as plain text; headings inside them stay small next to the section headings.
  '.cm-notes-flow.cm-md-heading': { fontSize: '1.1em', borderBottom: 'none' },
  '.cm-notes-line.cm-md-heading': {
    fontSize: '1.02em',
    borderBottom: 'none',
    paddingTop: '0.25em !important',
    paddingBottom: '0 !important',
    paddingLeft: '1em !important',
    color: 'var(--text)',
  },
})

const live = EditorView.theme({
  '&.cm-live .cm-scroller': { fontFamily: 'var(--font-serif)', fontSize: 'var(--text-size)', lineHeight: 'var(--text-line-height)' },
  '&.cm-live .cm-content': { maxWidth: '760px' },

  // The document title: centered display type with a short rule, nothing like a # heading.
  '.cm-doc-title': {
    margin: '0.4em 0 0.9em',
    padding: '0.5em 0 0.7em',
    textAlign: 'center',
    fontFamily: 'var(--font-serif)',
    fontSize: '2.3em',
    fontWeight: '400',
    letterSpacing: '0.04em',
    lineHeight: '1.2',
    color: 'var(--text)',
    background: 'linear-gradient(var(--accent), var(--accent)) no-repeat bottom center / 3em 2px',
  },
})

export const editorTheme: Extension = [names, base, live, markdownTheme]

/**
 * One section's text or notes in the two-column view: as tall as its text (the row
 * scrolls, not the editor), with room to type but none of the page's margins.
 */
export const cellTheme: Extension = [
  EditorView.editorAttributes.of({ class: 'cm-cell' }),
  EditorView.theme({
    '&.cm-cell': { height: 'auto', backgroundColor: 'transparent' },
    '&.cm-cell .cm-scroller': { overflow: 'visible' },
    '&.cm-cell .cm-content': { padding: '14px 24px 18px', minHeight: '2em' },
    '&.cm-cell .cm-md-h1:first-child, &.cm-cell .cm-md-h2:first-child': { paddingTop: '0.1em !important' },
  }),
]
