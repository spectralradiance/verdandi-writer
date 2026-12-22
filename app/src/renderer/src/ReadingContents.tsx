import { ChevronDown, ChevronRight, ListTree, PanelLeftClose } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'

import { type ContentsEntry, type ContentsNode, contentsTree, parentKeys, pathTo } from './contentsTree'
import { readPref, writePref } from './prefs'

interface ReadingContentsProps {
  /** The sections showing, in order. */
  entries: ContentsEntry[]
  /** The section being read. */
  current: string | null
  onGo: (key: string) => void
}

/**
 * Reading mode's table of contents, beside the text: choose a section to go to it, fold the
 * parts, or put the whole list away to a button (kept on this computer).
 */
export function ReadingContents({ entries, current, onGo }: ReadingContentsProps) {
  const [open, setOpen] = useState(() => readPref('readingContents') !== 'closed')
  const [folded, setFolded] = useState<ReadonlySet<string>>(() => new Set())
  const tree = useMemo(() => contentsTree(entries), [entries])
  const parents = useMemo(() => parentKeys(tree), [tree])
  // Inside a folded part, the part itself is marked.
  const path = pathTo(tree, current)
  const marked = path.find((key) => folded.has(key)) ?? current

  // Keep the marked section in sight as the text scrolls, moving this list only.
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const box = list.current
    const row = box?.querySelector<HTMLElement>('[aria-current]')
    if (!box || !row) return
    const view = box.getBoundingClientRect()
    const at = row.getBoundingClientRect()
    if (at.top < view.top || at.bottom > view.bottom) box.scrollTop += at.top - view.top - view.height / 3
  }, [marked, open])

  const toggle = () => {
    writePref('readingContents', open ? 'closed' : null)
    setOpen(!open)
  }
  const fold = (key: string) => setFolded((now) => {
    const next = new Set(now)
    if (!next.delete(key)) next.add(key)
    return next
  })

  const branch = (nodes: ContentsNode[], depth: number) => (
    <ul className="outline-tree">
      {nodes.map((node) => {
        const parent = node.children.length > 0
        const shown = !folded.has(node.key)
        return (
          <li key={node.key}>
            <div className={`tree-row-wrap${node.key === marked ? ' active' : ''}`} style={{ paddingLeft: `${6 + depth * 14}px` }}>
              {parent ? (
                <button type="button" className="contents-fold" onClick={() => fold(node.key)} aria-expanded={shown}
                  aria-label={`${shown ? 'Fold' : 'Unfold'} ${node.title}`}>
                  {shown ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
                </button>
              ) : <span className="contents-fold" />}
              <button type="button" className="tree-row outline-row" title={node.title} onClick={() => onGo(node.key)}
                aria-current={node.key === marked ? 'location' : undefined}>
                <span className="tree-label">{node.title}</span>
              </button>
            </div>
            {parent && shown && branch(node.children, depth + 1)}
          </li>
        )
      })}
    </ul>
  )

  return (
    <nav className={`reading-contents${open ? '' : ' reading-contents-closed'}`} aria-label="Table of contents">
      <header className="reading-contents-head">
        <button type="button" className="icon-button" onClick={toggle} aria-expanded={open}
          aria-label={open ? 'Hide the table of contents' : 'Show the table of contents'} title={open ? 'Hide the table of contents' : 'Table of contents'}>
          {open ? <PanelLeftClose size={16} aria-hidden="true" /> : <ListTree size={16} aria-hidden="true" />}
        </button>
        {open && <span className="reading-contents-title">Contents</span>}
        {open && parents.length > 0 && (
          <button type="button" className="link-button" onClick={() => setFolded(folded.size > 0 ? new Set() : new Set(parents))}>
            {folded.size > 0 ? 'Unfold all' : 'Fold all'}
          </button>
        )}
      </header>
      {open && <div className="reading-contents-list" ref={list}>{branch(tree, 0)}</div>}
    </nav>
  )
}
