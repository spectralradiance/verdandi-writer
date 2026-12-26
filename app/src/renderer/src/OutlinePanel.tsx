import { ChevronDown, ChevronRight } from 'lucide-react'
import { useMemo, useState } from 'react'

import { WHOLE_ID } from '../../shared/layerFiles'
import { outlineMarkdown } from '../../shared/outline'
import { levelField, type SectionFields, type UnitChange, unitKeys, unitProgress } from '../../shared/units'
import { UnitMark } from './UnitMark'
import type { Outline } from './useOutline'

interface OutlinePanelProps {
  outline: Outline | null
  onReveal: (path: string, line: number) => void
  onUnit: (path: string, id: string, change: UnitChange) => void
}

interface OutlineNode {
  key: string
  text: string
  line: number
  level: number
  /** A section of the document (else a heading inside one). */
  section: boolean
  /** A unit's section id, when the document tracks its units. */
  unit?: string
  children: OutlineNode[]
}

/** The ids of the document's units; none when it doesn't track them. */
function outlineUnits(outline: Outline): string[] {
  if (!outline.trackUnits) return []
  return unitKeys(outline.sections.flatMap(({ title, id, level }) => (title === null || id === null ? [] : [{ key: id, level: levelField(outline.fields[id]?.level) ?? level }])))
}

/**
 * The sections and the headings inside them, nested by level: a section's `level`
 * field (a folder document's), else its heading's level.
 */
function outlineTree(outline: Outline): OutlineNode[] {
  const roots: OutlineNode[] = []
  const units = new Set(outlineUnits(outline))
  const stack: OutlineNode[] = []
  const place = (node: OutlineNode) => {
    while (stack.length && stack[stack.length - 1].level >= node.level) stack.pop()
    ;(stack.length ? stack[stack.length - 1].children : roots).push(node)
    stack.push(node)
  }
  for (const section of outline.sections) {
    if (section.title === null) continue
    if (section.id === WHOLE_ID) {
      // One text, with no sections: its headings are the outline.
      for (const heading of section.headings) {
        place({ key: `h${heading.line}:${heading.text}`, text: heading.text, line: heading.line, level: heading.level, section: false, children: [] })
      }
      continue
    }
    const level = levelField(section.id === null ? undefined : outline.fields[section.id]?.level) ?? section.level
    place({ key: `s${section.line}:${section.title}`, text: section.title, line: section.line, level, section: true, unit: section.id !== null && units.has(section.id) ? section.id : undefined, children: [] })
    // The headings inside a section sit under it, nested from the shallowest of them.
    const shallowest = Math.min(...section.headings.map((heading) => heading.level))
    for (const heading of section.headings) {
      place({ key: `h${heading.line}:${heading.text}`, text: heading.text, line: heading.line, level: level + 1 + heading.level - shallowest, section: false, children: [] })
    }
  }
  return roots
}

const indent = (depth: number) => ({ paddingLeft: `${8 + depth * 14}px` })

function OutlineBranch({ nodes, depth, closed, fields, onToggle, onOpen, onUnit }: {
  nodes: OutlineNode[]
  depth: number
  closed: ReadonlySet<string>
  onToggle: (key: string) => void
  fields: Record<string, SectionFields>
  onOpen: (line: number) => void
  onUnit: (id: string, change: UnitChange) => void
}) {
  return (
    <ul className="outline-tree" role={depth === 0 ? 'tree' : 'group'}>
      {nodes.map((node) => {
        const open = !closed.has(node.key)
        const parent = node.children.length > 0
        const { unit } = node
        return (
          <li key={node.key} role="treeitem" aria-expanded={parent ? open : undefined}>
            <div className="tree-row-wrap">
              <button type="button" className={`tree-row outline-row${node.section ? ' outline-section' : ' outline-heading'}`} style={indent(depth)}
                onClick={() => onOpen(node.line)} title={node.text}>
                <span className="tree-chevron" role={parent ? 'button' : undefined} aria-label={parent ? (open ? 'Collapse' : 'Expand') : undefined}
                  onClick={parent ? (event) => {
                    event.stopPropagation()
                    onToggle(node.key)
                  } : undefined}>
                  {parent && (open ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />)}
                </span>
                <span className="tree-label">{node.text}</span>
              </button>
              {unit !== undefined && <UnitMark name={node.text} fields={fields[unit]} onChange={unit in fields ? (change) => onUnit(unit, change) : null} />}
            </div>
            {parent && open && <OutlineBranch nodes={node.children} depth={depth + 1} closed={closed} fields={fields} onToggle={onToggle} onOpen={onOpen} onUnit={onUnit} />}
          </li>
        )
      })}
    </ul>
  )
}

/** The document's structure as a tree: its sections in order, nested by level, with the headings inside them. */
export function OutlinePanel({ outline, onReveal, onUnit }: OutlinePanelProps) {
  const [copied, setCopied] = useState(false)
  const [closed, setClosed] = useState<ReadonlySet<string>>(() => new Set())
  const tree = useMemo(() => (outline ? outlineTree(outline) : []), [outline])

  const progress = useMemo(() => (outline?.trackUnits ? unitProgress(outlineUnits(outline), outline.fields) : null), [outline])

  // An article is one unit: its mark goes by its title.
  const article = outline?.trackUnits ? outline.fields[WHOLE_ID] : undefined

  if (!outline) return <p className="sidebar-empty">Open a document to see its outline.</p>

  const copy = () => {
    void navigator.clipboard.writeText(outlineMarkdown(outline.title, outline.sections)).then(() => {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    })
  }
  const toggle = (key: string) => setClosed((current) => {
    const next = new Set(current)
    if (!next.delete(key)) next.add(key)
    return next
  })
  const parents = (nodes: OutlineNode[]): string[] => nodes.flatMap((node) => (node.children.length ? [node.key, ...parents(node.children)] : []))

  return (
    <div className="outline-panel">
      <header className="outline-head">
        <div className="outline-title-row">
          <div className="outline-title">{outline.title}</div>
          {article && <UnitMark name={outline.title} fields={article} onChange={(change) => onUnit(outline.path, WHOLE_ID, change)} />}
        </div>
        {progress && !article && <div className="outline-progress">{progress.units} units · {progress.read} read · {progress.done} done</div>}
        {tree.length > 0 && (
          <div className="outline-controls">
            <span>
              <button type="button" className="link-button" onClick={() => setClosed(new Set())}>Expand all</button>
              {' · '}
              <button type="button" className="link-button" onClick={() => setClosed(new Set(parents(tree)))}>Collapse all</button>
            </span>
            <button type="button" className="link-button" onClick={copy} title="Copy the outline as a Markdown list">{copied ? 'Copied' : 'Copy'}</button>
          </div>
        )}
      </header>
      {tree.length === 0
        ? <p className="sidebar-empty">No sections yet. Each line starting with # starts a section.</p>
        : <OutlineBranch nodes={tree} depth={0} closed={closed} fields={outline.fields} onToggle={toggle}
            onOpen={(line) => onReveal(outline.path, line)} onUnit={(id, change) => onUnit(outline.path, id, change)} />}
    </div>
  )
}
