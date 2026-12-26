import { BookOpen, Copy, MessageSquarePlus, Scissors, Sparkles, Volume2 } from 'lucide-react'
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

import { stripComments } from '../../shared/comments'
import { lookupPhrase } from './textMenu'

/** What the bar offers for a selection; an action left out has no button. */
export interface SelectionActions {
  text: string
  onReadAloud?: () => void
  onAskAi?: () => void
  onDictionary?: (word: string) => void
  onComment?: () => void
  /** The text can be edited, so it can be cut. */
  canCut: boolean
}

const TEXT = '.section-grid .cm-content'
/** The keys that select when held with Shift. */
const SELECTING = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown', 'Shift'])
const GAP = 8

/** The browser's selection, if some of a document's text is selected. */
function selectedRange(): { range: Range; content: Element } | null {
  const selection = window.getSelection()
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null
  const range = selection.getRangeAt(0)
  const node = range.commonAncestorContainer
  const content = (node instanceof Element ? node : node.parentElement)?.closest(TEXT)
  return content ? { range, content } : null
}

/**
 * A small bar of icons over text selected in a document, by pointer or keyboard (not over
 * what Find or a comment's quote selects). It never takes the focus, so the selection stays.
 */
export function SelectionBar({ actions }: { actions: () => SelectionActions | null }) {
  const [shown, setShown] = useState<SelectionActions | null>(null)
  const bar = useRef<HTMLDivElement>(null)
  const open = useEffectEvent(() => {
    const next = selectedRange() ? actions() : null
    setShown(next?.text.trim() ? next : null)
  })

  /** Puts the bar over the selection; under it when there is no room above, and out of sight with it. */
  const place = useCallback(() => {
    const element = bar.current
    if (!element) return
    const selected = selectedRange()
    if (!selected) {
      element.style.visibility = 'hidden'
      return
    }
    const box = selected.range.getBoundingClientRect()
    const grid = selected.content.closest('.section-grid')!
    const view = grid.getBoundingClientRect()
    const top = Math.max(view.top, grid.querySelector('.section-bar')?.getBoundingClientRect().bottom ?? view.top)
    const { width, height } = element.getBoundingClientRect()
    const above = box.top - height - GAP
    const below = box.bottom + GAP
    // A selection taller than the screen has the bar at the top of the text.
    const y = above >= top ? above : below + height <= view.bottom ? below : top + GAP
    element.style.left = `${Math.max(view.left + GAP, Math.min(box.left + box.width / 2 - width / 2, view.right - width - GAP))}px`
    element.style.top = `${y}px`
    element.style.visibility = box.bottom < top || box.top > view.bottom ? 'hidden' : 'visible'
  }, [])
  useLayoutEffect(() => {
    if (shown) place()
  }, [shown, place])

  useEffect(() => {
    let selecting = false
    let timer = 0
    // Once the editor has taken in the click or key.
    const soon = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(open, 30)
    }
    const onDown = (event: PointerEvent) => {
      const target = event.target as Element
      if (bar.current?.contains(target)) return
      setShown(null)
      selecting = event.button === 0 && Boolean(target.closest?.(TEXT))
    }
    const onUp = () => {
      if (selecting) soon()
      selecting = false
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (!['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) setShown(null)
    }
    const onKeyUp = (event: KeyboardEvent) => {
      const inText = event.target instanceof Element && event.target.closest(TEXT)
      const all = event.key.toLowerCase() === 'a' && (event.ctrlKey || event.metaKey)
      if (inText && (all || (SELECTING.has(event.key) && (event.shiftKey || event.key === 'Shift')))) soon()
    }
    const onSelection = () => {
      if (!selectedRange()) setShown(null)
    }
    window.addEventListener('pointerdown', onDown, true)
    window.addEventListener('pointerup', onUp, true)
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('keyup', onKeyUp, true)
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    document.addEventListener('selectionchange', onSelection)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('pointerup', onUp, true)
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('keyup', onKeyUp, true)
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
      document.removeEventListener('selectionchange', onSelection)
    }
  }, [place])

  if (!shown) return null
  const word = lookupPhrase(stripComments(shown.text))
  const run = (action: () => void) => () => {
    action()
    setShown(null)
  }
  const { onReadAloud, onAskAi, onDictionary, onComment } = shown
  return createPortal(
    <div ref={bar} className="selection-bar" role="toolbar" aria-label="Selected text" onMouseDown={(event) => event.preventDefault()}>
      {onReadAloud && (
        <button type="button" className="icon-button" onClick={run(onReadAloud)} aria-label="Read aloud" title="Read the selected text aloud">
          <Volume2 size={15} aria-hidden="true" />
        </button>
      )}
      {onAskAi && (
        <button type="button" className="icon-button" onClick={run(onAskAi)} aria-label="Open in AI panel" title="Open in the AI panel: chat about the selected text">
          <Sparkles size={15} aria-hidden="true" />
        </button>
      )}
      {onDictionary && (
        <button type="button" className="icon-button" disabled={!word} onClick={run(() => word && onDictionary(word))} aria-label="Open in dictionary"
          title={word ? `Look up “${word}” in the dictionary` : 'Select a word or a short phrase to look it up'}>
          <BookOpen size={15} aria-hidden="true" />
        </button>
      )}
      {onComment && (
        <button type="button" className="icon-button" onClick={run(onComment)} aria-label="Add comment" title="Add a comment (Ctrl+Alt+M)">
          <MessageSquarePlus size={15} aria-hidden="true" />
        </button>
      )}
      <span className="selection-bar-line" aria-hidden="true" />
      {shown.canCut && (
        <button type="button" className="icon-button" onClick={run(() => document.execCommand('cut'))} aria-label="Cut" title="Cut (Ctrl+X)">
          <Scissors size={15} aria-hidden="true" />
        </button>
      )}
      <button type="button" className="icon-button" onClick={run(() => document.execCommand('copy'))} aria-label="Copy" title="Copy (Ctrl+C)">
        <Copy size={15} aria-hidden="true" />
      </button>
    </div>,
    document.body,
  )
}
