import { Bookmark } from 'lucide-react'

import { type DocumentView, sameView, type SavedView } from '../../shared/views'
import { DropdownMenu, type MenuItem } from './menu'

interface ViewControlsProps {
  view: DocumentView
  onView: (change: (view: DocumentView) => DocumentView) => void
  /** A document folder's saved views; null when the document cannot save any (a one-file document). */
  saved: SavedView[] | null
  /** The saved view last chosen, to offer updating it. */
  activeName: string | null
  onApply: (view: SavedView) => void
  onSaveAs: () => void
  onUpdate: (name: string) => void
  onDelete: (name: string) => void
  onFilter: () => void
  /** Whether the units' status and reading marks show; null for a document that has no units to track. */
  units: { on: boolean; onToggle: () => void; whole: boolean; onArticle: () => void } | null
}

/**
 * The view controls in the document header: the saved views and filters. (Which
 * layer each section shows first is chosen from the tabs over the document.)
 */
export function ViewControls({ view, onView, saved, activeName, onApply, onSaveAs, onUpdate, onDelete, onFilter, units }: ViewControlsProps) {
  const filterEntries = Object.entries(view.filter)
  // The view chosen last, or else a saved view this one is the same as (after reopening the document).
  const active = saved?.find((item) => item.name === activeName) ?? saved?.find((item) => sameView(item, view)) ?? null
  const viewItems: MenuItem[] = []
  if (saved && saved.length > 0) {
    viewItems.push({ heading: 'Saved views' })
    for (const item of saved) viewItems.push({ label: item.name, checked: sameView(item, view), onClick: () => onApply(item) })
    viewItems.push('separator')
  }
  viewItems.push({
    label: 'Save this view as…',
    disabled: saved === null,
    title: saved === null ? 'Views are saved with a document folder' : 'Saved in the document’s .verdandi/views.yaml, so it travels with it',
    onClick: onSaveAs,
  })
  if (active && !sameView(active, view)) viewItems.push({ label: `Update “${active.name}”`, onClick: () => onUpdate(active.name) })
  if (active) viewItems.push({ label: `Delete “${active.name}”…`, onClick: () => onDelete(active.name) })
  viewItems.push(
    'separator',
    {
      label: 'Filter by field…',
      hint: filterEntries.map(([field, value]) => (value ? `${field}: ${value}` : field)).join(', ') || undefined,
      disabled: saved === null,
      title: saved === null ? 'Fields are kept in a document folder’s main file' : 'Only the sections whose frontmatter fields match',
      onClick: onFilter,
    },
  )
  if (filterEntries.length) viewItems.push({ label: 'Clear the filter', onClick: () => onView((current) => ({ ...current, filter: {} })) })
  if (view.hidden.length) viewItems.push({ label: `Show hidden sections (${view.hidden.length})`, onClick: () => onView((current) => ({ ...current, hidden: [] })) })
  if (view.collapsed.length) viewItems.push({ label: 'Expand every section', onClick: () => onView((current) => ({ ...current, collapsed: [] })) })
  if (units) {
    viewItems.push('separator')
    // An article is made one in a dialog, which says what that does; its marks are put away here.
    if (!units.whole || units.on) viewItems.push({
      label: units.whole ? 'Show the article’s mark' : 'Show unit marks',
      checked: units.on,
      title: units.whole
        ? 'One status and one reading mark for the whole article. Kept in the main file’s frontmatter.'
        : 'A status and a reading mark beside each unit: a section with no deeper section under it. Kept in the main file’s frontmatter.',
      onClick: units.onToggle,
    })
    if (!units.on) viewItems.push({ label: 'Track as one article…', title: 'One status, and writing sessions on the whole text', onClick: units.onArticle })
  }

  return (
    <DropdownMenu items={viewItems} trigger={(
      <button type="button" className={`tool-button${filterEntries.length || view.hidden.length ? ' tool-button-flag' : ''}`} aria-label="Views"
        title={active ? `Views · ${active.name}` : 'Saved views and filters'}>
        <Bookmark size={16} strokeWidth={1.8} aria-hidden="true" />
      </button>
    )} />
  )
}
