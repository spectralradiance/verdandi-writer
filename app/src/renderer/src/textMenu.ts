import { wordAt } from '../../shared/text'

/** The longest selection offered for a dictionary lookup: a word or a short phrase. */
const MAX_LOOKUP = 40

/** A selection as a word or short phrase to look up, or null when it is too long for one. */
export function lookupPhrase(selection: string): string | null {
  const phrase = selection.trim()
  return phrase && phrase.length <= MAX_LOOKUP && !phrase.includes('\n') ? phrase : null
}

const EDITABLE = 'input:not([type=password]), textarea, [contenteditable=""], [contenteditable="true"], .cm-content'

/** The word under a point in the page, from the text node there. */
function wordAtPoint(x: number, y: number): string | null {
  const range = document.caretRangeFromPoint?.(x, y)
  const node = range?.startContainer
  if (!range || !node || node.nodeType !== Node.TEXT_NODE) return null
  return wordAt(node.textContent ?? '', range.startOffset)?.word ?? null
}

function selectedText(target: Element | null): string {
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
    const { selectionStart, selectionEnd, value } = target
    return selectionStart !== null && selectionEnd !== null ? value.slice(selectionStart, selectionEnd) : ''
  }
  return window.getSelection()?.toString() ?? ''
}

/**
 * The right-click menu for text anywhere in the window: spelling suggestions for a word the spell
 * checker flagged, Open in dictionary, then Cut, Copy and Paste. The main process opens it on the
 * browser's context-menu event; this says beforehand what the menu should offer.
 * Areas with their own menu (the file tree, read aloud) prevent the event first and keep theirs.
 * `onDictionary` gets the word and whether it was clicked in a document editor. `readAloud`, when
 * given, adds Read aloud from here in a document (or Stop reading aloud while reading).
 */
export function installTextMenu(
  onDictionary: (word: string, inEditor: boolean) => void,
  readAloud?: { offer: (inDocument: boolean) => 'start' | 'stop' | null; run: () => void },
): () => void {
  let inEditor = false
  const onContextMenu = (event: MouseEvent) => {
    if (event.defaultPrevented) return
    const target = event.target instanceof Element ? event.target : null
    if (target?.closest('input[type=password]')) return window.verdandi.window.setTextMenu(null)
    const editable = Boolean(target?.closest(EDITABLE))
    const selection = selectedText(target).trim()
    const inInput = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement
    const word = selection ? lookupPhrase(selection) : inInput ? null : wordAtPoint(event.clientX, event.clientY)
    const offer = readAloud?.offer(Boolean(target?.closest('.section-grid .cm-editor'))) ?? null
    if (!editable && !selection && !word && !offer) return window.verdandi.window.setTextMenu(null)
    inEditor = Boolean(target?.closest('.cm-editor'))
    window.verdandi.window.setTextMenu({ word, editable, selection: Boolean(selection), readAloud: offer })
  }
  window.addEventListener('contextmenu', onContextMenu)
  const stopDictionary = window.verdandi.window.onTextMenuDictionary((word) => onDictionary(word, inEditor))
  const stopReadAloud = window.verdandi.window.onTextMenuReadAloud(() => readAloud?.run())
  return () => {
    window.removeEventListener('contextmenu', onContextMenu)
    stopDictionary()
    stopReadAloud()
  }
}
