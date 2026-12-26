import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from 'react'

import { WHOLE_ID } from '../../shared/layerFiles'
import { folderName } from '../../shared/format'
import type { FolderListing } from '../../shared/ipc'
import { dirname, joinPath, samePath } from '../../shared/paths'
import type { SectionFields, UnitChange } from '../../shared/units'
import { onDiskChange, touchesFolder, touchesMainFile } from './changes'
import { FilesIcon, OutlineIcon, SearchIcon } from './icons'
import { ContextMenu } from './menu'
import { errorMessage, type OpenTarget } from './target'
import { UnitMark } from './UnitMark'
import { ChevronDown, ChevronRight, FilePlus, FolderPlus, X } from 'lucide-react'

export interface TreeActions {
  target: OpenTarget | null
  open: (target: OpenTarget) => void
  /** Changes a unit's status or reading mark, in the open document or on disk. */
  changeUnit: (file: string, id: string, change: UnitChange) => void
  /** Renames a folder on disk, keeping whatever is open inside it open. */
  renameFolder: (folder: string, name: string) => Promise<void>
  /** Renames a file on disk, keeping it open if it is. */
  renameFile: (file: string, name: string) => Promise<void>
  /** Moves a file to the Recycle Bin, offering Undo afterwards. */
  deleteFile: (file: string) => Promise<void>
  /** Moves a folder and its contents to the Recycle Bin, after asking. */
  deleteFolder: (folder: string) => Promise<void>
  /** Shows a file or folder in the system file manager. */
  reveal: (path: string) => void
}

/** The system file manager's name, for menu labels. */
const REVEAL_LABEL = /Windows/i.test(navigator.userAgent)
  ? 'Show in File Explorer'
  : /Mac/i.test(navigator.userAgent) ? 'Reveal in Finder' : 'Open in file manager'

const TreeContext = createContext<TreeActions | null>(null)

function useTree(): TreeActions {
  const context = useContext(TreeContext)
  if (!context) throw new Error('WorkspaceTree context missing')
  return context
}

const indent = (depth: number, extra = 0) => ({ paddingLeft: `${8 + depth * 14 + extra}px` })

/** A document's name in the tree: the file name without a .md extension. */
const documentName = (file: string) => file.replace(/\.md$/i, '')

function NameInput({ initial, placeholder, depth, onSubmit, onCancel }: {
  initial: string
  placeholder: string
  depth: number
  onSubmit: (value: string) => void
  onCancel: () => void
}) {
  const [value, setValue] = useState(initial)
  return (
    <li className="tree-input-row" style={indent(depth, 18)}>
      <input
        className="tree-input"
        autoFocus
        value={value}
        placeholder={placeholder}
        onChange={(event) => setValue(event.target.value)}
        onFocus={(event) => event.target.select()}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && value.trim()) onSubmit(value.trim())
          if (event.key === 'Escape') onCancel()
        }}
        onBlur={onCancel}
      />
    </li>
  )
}

/** An article's marks as its folder listed them, then kept current from its main file. */
function useArticleMarks(path: string, listed: SectionFields | null): SectionFields | null {
  const [marks, setMarks] = useState(listed)
  const [seen, setSeen] = useState(listed)
  if (seen !== listed) {
    setSeen(listed)
    setMarks(listed)
  }
  useEffect(() => onDiskChange((paths) => {
    if (touchesMainFile(paths, path)) void window.verdandi.folders.read(path).then((listing) => setMarks(listing.article ?? null), () => {})
  }), [path])
  return marks
}

function FileRow({ folder, name, depth, article, onRemoveRoot }: {
  folder: string
  name: string
  depth: number
  /** An article's marks; null for any other document. */
  article: SectionFields | null
  /** A workspace folder that is itself a document: removed from the workspace, never deleted from here. */
  onRemoveRoot?: () => void
}) {
  const tree = useTree()
  const [renaming, setRenaming] = useState(false)
  const path = joinPath(folder, name)
  const selected = tree.target !== null && samePath(tree.target.path, path)
  const marks = useArticleMarks(path, article)

  if (renaming) {
    return (
      <NameInput
        initial={documentName(name)}
        placeholder="Document name"
        depth={depth}
        onCancel={() => setRenaming(false)}
        onSubmit={(next) => {
          setRenaming(false)
          if (next !== documentName(name)) void tree.renameFile(path, next)
        }}
      />
    )
  }
  return (
    <li>
      <ContextMenu items={[
        { label: 'Rename', onClick: () => setRenaming(true) },
        { label: REVEAL_LABEL, onClick: () => tree.reveal(path) },
        'separator',
        onRemoveRoot
          ? { label: 'Remove from workspace', onClick: onRemoveRoot, title: 'Its files are not touched' }
          : { label: 'Delete', onClick: () => void tree.deleteFile(path) },
      ]}>
        <div className={`tree-row-wrap${onRemoveRoot ? ' tree-root' : ''}`}>
          <button
            type="button"
            className={`tree-row tree-file${selected ? ' selected' : ''}`}
            style={indent(depth)}
            onClick={() => tree.open({ path })}
            onDoubleClick={() => setRenaming(true)}
            title={path}
          >
            {/* Keeps the name in line with the folders', which have an arrow here. */}
            <span className="tree-chevron" aria-hidden="true" />
            <span className="tree-label">{documentName(name)}</span>
          </button>
          {onRemoveRoot && (
            <span className="tree-actions">
              <button type="button" className="icon-button" title="Remove from workspace (files are not touched)" onClick={onRemoveRoot}><X size={14} aria-hidden="true" /></button>
            </span>
          )}
          {marks && <UnitMark name={documentName(name)} fields={marks} onChange={(change) => tree.changeUnit(path, WHOLE_ID, change)} />}
        </div>
      </ContextMenu>
    </li>
  )
}

type Editing = 'folder' | 'document' | null

function FolderNode({ path, depth, initiallyOpen = false, onRemoveRoot }: {
  path: string
  depth: number
  initiallyOpen?: boolean
  onRemoveRoot?: () => void
}) {
  const tree = useTree()
  const [open, setOpen] = useState(initiallyOpen)
  const [listing, setListing] = useState<FolderListing | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState<Editing>(null)
  const [renaming, setRenaming] = useState(false)

  const load = useCallback(() => window.verdandi.folders.read(path).then(
    (next) => {
      setListing(next)
      setError(null)
    },
    (reason: unknown) => setError(errorMessage(reason)),
  ), [path])

  // A workspace folder is read at once, to know whether it is itself a document.
  const watching = open || depth === 0
  useEffect(() => {
    if (watching) void load()
  }, [watching, load])

  useEffect(() => {
    if (!watching) return
    return onDiskChange((paths) => {
      if (touchesFolder(paths, path)) void load()
    })
  }, [watching, path, load])

  const startEditing = (kind: Editing) => {
    setOpen(true)
    setEditing(kind)
  }
  // A new document is a document folder: its main file, and a file for each other layer once it has content.
  const createDocument = (name: string) => {
    setEditing(null)
    window.verdandi.documents.create(path, name.replace(/\.(md|markdown|txt)$/i, '')).then(
      (folder) => tree.open({ path: folder }),
      (reason: unknown) => window.alert(errorMessage(reason)),
    )
  }
  const createFolder = (name: string) => {
    setEditing(null)
    window.verdandi.folders.create(path, name).then(() => load(), (reason: unknown) => window.alert(errorMessage(reason)))
  }

  const empty = listing && listing.folders.length === 0 && listing.files.length === 0
  const title = folderName(path)
  // A workspace folder that is a document lists as that document, not as the files that make it up.
  if (depth === 0 && listing?.document) {
    return <FileRow folder={dirname(path)} name={title} depth={0} article={listing.article ?? null} onRemoveRoot={onRemoveRoot} />
  }

  return (
    <li>
      {renaming ? (
        <ul className="tree">
          <NameInput
            initial={title}
            placeholder="Folder name"
            depth={depth - 1}
            onCancel={() => setRenaming(false)}
            onSubmit={(name) => {
              setRenaming(false)
              if (name !== title) void tree.renameFolder(path, name)
            }}
          />
        </ul>
      ) : (
      <ContextMenu items={[
        { label: 'New document', onClick: () => startEditing('document') },
        { label: 'New folder', onClick: () => startEditing('folder') },
        'separator',
        { label: 'Rename', onClick: () => setRenaming(true) },
        { label: REVEAL_LABEL, onClick: () => tree.reveal(path) },
        'separator',
        // A workspace folder is removed from the workspace, never deleted from here.
        onRemoveRoot
          ? { label: 'Remove from workspace', onClick: onRemoveRoot, title: 'Its files are not touched' }
          : { label: 'Delete', onClick: () => void tree.deleteFolder(path), title: 'Moves the folder and everything in it to the Recycle Bin' },
      ]}>
      <div className={`tree-row-wrap${depth === 0 ? ' tree-root' : ''}`}>
        <button
          type="button"
          className="tree-row tree-dir"
          style={indent(depth)}
          onClick={() => setOpen(!open)}
          onDoubleClick={() => setRenaming(true)}
          aria-expanded={open}
          title={path}
        >
          <span className="tree-chevron" aria-hidden="true">
            {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          </span>
          <span className="tree-label">{title}</span>
        </button>
        <span className="tree-actions">
          <button type="button" className="icon-button" title="New document" onClick={() => startEditing('document')}><FilePlus size={14} aria-hidden="true" /></button>
          <button type="button" className="icon-button" title="New folder" onClick={() => startEditing('folder')}><FolderPlus size={14} aria-hidden="true" /></button>
          {onRemoveRoot && (
            <button type="button" className="icon-button" title="Remove from workspace (files are not touched)" onClick={onRemoveRoot}><X size={14} aria-hidden="true" /></button>
          )}
        </span>
      </div>
      </ContextMenu>
      )}
      {open && (
        <ul className="tree">
          {error && <li className="tree-note" style={indent(depth, 18)}>{error}</li>}
          {editing === 'folder' && (
            <NameInput initial="" placeholder="Folder name" depth={depth + 1} onSubmit={createFolder} onCancel={() => setEditing(null)} />
          )}
          {listing?.folders.map((name) => (
            <FolderNode key={name} path={joinPath(path, name)} depth={depth + 1} />
          ))}
          {listing?.files.map((name) => (
            <FileRow key={name} folder={path} name={name} depth={depth + 1} article={listing.articles?.[name] ?? null} />
          ))}
          {editing === 'document' && (
            <NameInput initial="" placeholder="Document name" depth={depth + 1} onSubmit={createDocument} onCancel={() => setEditing(null)} />
          )}
          {empty && !editing && <li className="tree-note" style={indent(depth + 1, 18)}>Empty folder</li>}
        </ul>
      )}
    </li>
  )
}

/**
 * The header's New document: a name, and which folder it goes in. The folder of the open
 * document comes first, then the workspace's folders; one that is itself a document can't hold another.
 */
function NewDocument({ roots, target, onCreated, onClose }: {
  roots: string[]
  target: OpenTarget | null
  onCreated: (folder: string) => void
  onClose: () => void
}) {
  const [places, setPlaces] = useState<string[] | null>(null)
  const [place, setPlace] = useState('')
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    const open = target && !roots.some((root) => samePath(root, target.path)) ? [dirname(target.path)] : []
    const candidates = [...open, ...roots.filter((root) => !open.some((folder) => samePath(folder, root)))]
    void Promise.all(candidates.map((folder) => window.verdandi.folders.read(folder).then((listing) => (listing.document ? null : folder), () => null))).then((found) => {
      if (!active) return
      const usable = found.filter((folder) => folder !== null)
      setPlaces(usable)
      setPlace((current) => (usable.includes(current) ? current : usable[0] ?? ''))
    })
    return () => { active = false }
  }, [roots, target])

  const create = () => {
    const wanted = name.trim().replace(/\.(md|markdown|txt)$/i, '')
    if (!wanted || !place) return
    window.verdandi.documents.create(place, wanted).then(onCreated, (reason: unknown) => setError(errorMessage(reason)))
  }

  if (places === null) return null
  return (
    <form
      className="new-document"
      onSubmit={(event) => {
        event.preventDefault()
        create()
      }}
      onKeyDown={(event) => { if (event.key === 'Escape') onClose() }}
    >
      {places.length === 0 ? (
        <p>Every folder here is itself a document. Add a folder to keep new ones in.</p>
      ) : (
        <>
          <input className="tree-input" autoFocus value={name} placeholder="Document name" aria-label="Document name" onChange={(event) => setName(event.target.value)} />
          <label>in <select value={place} onChange={(event) => setPlace(event.target.value)}>
            {places.map((folder) => <option key={folder} value={folder} title={folder}>{folderName(folder)}</option>)}
          </select></label>
        </>
      )}
      {error && <p className="status-error" role="alert">{error}</p>}
      <span className="new-document-actions">
        {places.length > 0 && <button type="submit" disabled={!name.trim()}>Create</button>}
        <button type="button" onClick={onClose}>Cancel</button>
      </span>
    </form>
  )
}

export type SidebarTab = 'files' | 'outline' | 'search'

interface WorkspaceTreeProps extends TreeActions {
  roots: string[]
  onAddRoot: () => void
  onRemoveRoot: (path: string) => void
  tab: SidebarTab
  onTab: (tab: SidebarTab) => void
  /** Rendered in place of the tree on the Outline and Search tabs. */
  outline: ReactNode
  search: ReactNode
  /** Collapsed to a strip of tab icons. */
  collapsed: boolean
  onToggle: () => void
  /** The drag handle on the sidebar's right edge. */
  resizer: ReactNode
}

const SIDEBAR_TABS: { id: SidebarTab; label: string; icon: () => ReactNode; title: string }[] = [
  { id: 'files', label: 'Files', icon: FilesIcon, title: 'Files' },
  { id: 'outline', label: 'Outline', icon: OutlineIcon, title: 'Every section and heading in the open document' },
  { id: 'search', label: 'Search', icon: SearchIcon, title: 'Search all folders (Ctrl+Shift+F)' },
]

export function WorkspaceTree({
  roots, onAddRoot, onRemoveRoot, tab, onTab, outline, search, collapsed, onToggle, resizer, ...actions
}: WorkspaceTreeProps) {
  const [creating, setCreating] = useState(false)
  if (collapsed) {
    return (
      <nav className="side-rail left-rail" aria-label="Sidebar">
        {SIDEBAR_TABS.map((item) => (
          <button key={item.id} type="button" className="side-rail-tab" title={item.title} aria-label={item.label}
            onClick={() => {
              onTab(item.id)
              onToggle()
            }}>
            <item.icon />
          </button>
        ))}
      </nav>
    )
  }
  return (
    <TreeContext.Provider value={actions}>
      <aside className="sidebar">
        <header className="sidebar-header">
          <nav className="sidebar-tabs" role="tablist">
            {SIDEBAR_TABS.map((item) => (
              <button key={item.id} type="button" role="tab" aria-selected={tab === item.id} onClick={() => onTab(item.id)} title={item.title}>{item.label}</button>
            ))}
          </nav>
          {tab === 'files' && (
            <span className="sidebar-header-actions">
              {roots.length > 0 && (
                <button type="button" className="icon-button" onClick={() => setCreating(!creating)} title="New document…" aria-label="New document" aria-expanded={creating}><FilePlus size={14} aria-hidden="true" /></button>
              )}
              <button type="button" className="icon-button" onClick={onAddRoot} title="Add folder…" aria-label="Add folder"><FolderPlus size={14} aria-hidden="true" /></button>
            </span>
          )}
        </header>
        {tab === 'files' && creating && roots.length > 0 && (
          <NewDocument
            roots={roots}
            target={actions.target}
            onClose={() => setCreating(false)}
            onCreated={(folder) => {
              setCreating(false)
              actions.open({ path: folder })
            }}
          />
        )}
        {tab === 'search' ? search : tab === 'outline' ? outline : roots.length === 0 ? (
          <>
            <p className="sidebar-empty">No folders yet. Folders are edited in place; nothing is copied.</p>
            <button type="button" className="add-folder" onClick={onAddRoot}>Add folder…</button>
          </>
        ) : (
          <ul className="tree tree-top">
            {roots.map((root) => (
              <FolderNode
                key={root}
                path={root}
                depth={0}
                initiallyOpen={roots.length === 1}
                onRemoveRoot={() => onRemoveRoot(root)}
              />
            ))}
          </ul>
        )}
        {resizer}
      </aside>
    </TreeContext.Provider>
  )
}
