import { Anchor, Eye, EyeOff, Info, Trash2, X } from 'lucide-react'
import { type ReactNode, useState } from 'react'

import { type FieldChange, fieldText, isOwnField, type Layer, type LayerChange, type LayerKind, layerNameError, parseFieldText } from '../../shared/layers'
import { type DocumentView, fieldValues, layerShown, setLayerShown } from '../../shared/views'
import { Modal } from './Modal'

function Header({ title, onClose }: { title: string; onClose: () => void }) {
  return (
    <header className="modal-header">
      <h2>{title}</h2>
      <button type="button" className="icon-button" onClick={onClose} aria-label="Close"><X size={14} aria-hidden="true" /></button>
    </header>
  )
}

/** Asks for a name to save the current view under. */
export function SaveViewDialog({ taken, onSave, onClose }: { taken: readonly string[]; onSave: (name: string) => void; onClose: () => void }) {
  const [name, setName] = useState('')
  const clean = name.trim()
  const replaces = taken.includes(clean)
  return (
    <Modal label="Save view" className="view-dialog" onClose={onClose}>
      <Header title="Save this view" onClose={onClose} />
      <form className="settings-body" onSubmit={(event) => {
        event.preventDefault()
        if (clean) onSave(clean)
      }}>
        <div className="settings-section">
          <label className="view-dialog-field">
            Name
            <input autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="Drafts, Act one, Outline…" />
          </label>
          <p className="lexical-hint">
            It keeps which layers show and how, which sections are hidden or collapsed, the filter, and the section on its own page.
            {replaces && ' A view with this name is replaced.'}
          </p>
        </div>
        <footer className="modal-footer">
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="submit" className="primary" disabled={!clean}>{replaces ? 'Replace' : 'Save'}</button>
        </footer>
      </form>
    </Modal>
  )
}

/** Chooses the fields a view's sections must match. */
export function FilterDialog({ fields, filter, onApply, onClose }: {
  fields: Record<string, Record<string, unknown>>
  filter: Record<string, string>
  onApply: (filter: Record<string, string>) => void
  onClose: () => void
}) {
  const known = fieldValues(Object.values(fields))
  const [entries, setEntries] = useState<[string, string][]>(() => {
    const current = Object.entries(filter)
    return current.length ? current : [[[...known.keys()][0] ?? '', '']]
  })
  const set = (index: number, entry: [string, string]) => setEntries((list) => list.map((item, at) => (at === index ? entry : item)))
  return (
    <Modal label="Filter sections" className="view-dialog" onClose={onClose}>
      <Header title="Filter by field" onClose={onClose} />
      <div className="settings-body">
        <div className="settings-section">
          {known.size === 0 && (
            <p className="lexical-hint">No section has fields yet. Fields are kept under <code>sections</code> in the main file’s frontmatter, such as <code>status: draft</code>, and can be added there in Obsidian or any editor.</p>
          )}
          {entries.map(([field, value], index) => (
            <div className="view-filter-row" key={index}>
              <input list="view-filter-fields" value={field} aria-label="Field" placeholder="field"
                onChange={(event) => set(index, [event.target.value, value])} />
              <span aria-hidden="true">is</span>
              <input list={`view-filter-values-${index}`} value={value} aria-label="Value" placeholder="any value"
                onChange={(event) => set(index, [field, event.target.value])} />
              <datalist id={`view-filter-values-${index}`}>
                {(known.get(field) ?? []).map((option) => <option key={option} value={option} />)}
              </datalist>
              <button type="button" className="icon-button" aria-label="Remove" title="Remove this condition"
                onClick={() => setEntries((list) => list.filter((_, at) => at !== index))}><Trash2 size={13} aria-hidden="true" /></button>
            </div>
          ))}
          <datalist id="view-filter-fields">
            {[...known.keys()].map((option) => <option key={option} value={option} />)}
          </datalist>
          <button type="button" className="link-button" onClick={() => setEntries((list) => [...list, ['', '']])}>Add a condition</button>
          <p className="lexical-hint">A section shows when every condition matches. A list field such as <code>tags</code> matches when any of its items does; an empty value matches any section that has the field.</p>
        </div>
      </div>
      <footer className="modal-footer">
        <button type="button" onClick={() => onApply({})}>Clear</button>
        <button type="button" className="primary" onClick={() => onApply(Object.fromEntries(entries.filter(([field]) => field.trim()).map(([field, value]) => [field.trim(), value.trim()])))}>
          Apply
        </button>
      </footer>
    </Modal>
  )
}

const KINDS: { kind: LayerKind; label: string }[] = [
  { kind: 'prose', label: 'Prose' },
  { kind: 'list', label: 'List' },
  { kind: 'gallery', label: 'Gallery' },
]

/** The columns of the layers table: a title, and what it means in a tooltip on its info icon. */
const LAYER_COLUMNS: { title: string; info: string }[] = [
  {
    title: 'Layer',
    info: 'Every section has the same layers. In the files each is a callout, such as > [!notes]; an empty one is not written. Rename a layer here and press Enter.',
  },
  { title: 'Kind', info: 'Prose is paragraphs. List is an outline of points, read as one outline of the document when it comes first. Gallery is images.' },
  {
    title: 'Anchored',
    info: 'An anchored layer’s blocks sit right after the paragraph they belong to, rather than at the end of the section. A document folder keeps each layer in a file of its own, so its layers aren’t anchored for now.',
  },
  { title: 'Shown', info: 'Whether the layer has a tab, over the document and beside an open section, in this view. Hiding a layer keeps what is written in it.' },
]

/** A column's title, with its meaning on hover. */
function ColumnTitle({ title, info }: { title: string; info: string }) {
  return (
    <span className="layers-heading" role="columnheader">
      {title}
      <span className="layers-info" title={info} aria-label={info} role="img"><Info size={12} aria-hidden="true" /></span>
    </span>
  )
}

/** An icon that is on or off (anchored, shown). */
function IconToggle({ on, onChange, disabled, label, title, icon, offIcon }: {
  on: boolean
  onChange: (on: boolean) => void
  disabled?: boolean
  label: string
  title: string
  icon: ReactNode
  offIcon?: ReactNode
}) {
  return (
    <button type="button" className="layers-toggle" aria-pressed={on} disabled={disabled} aria-label={label} title={title} onClick={() => onChange(!on)}>
      {on || !offIcon ? icon : offIcon}
    </button>
  )
}

/**
 * A document folder's layers: add, rename, change the kind of, or delete one, and
 * which ones this view shows. Each change to a layer is made at once: renaming or
 * deleting a layer renames or trashes its file.
 */
export function LayersDialog({ layers, view, onViewChange, busy, error, onChange, onClose }: {
  layers: readonly Layer[]
  /** The view in use, for which layers show. */
  view: DocumentView
  onViewChange: (change: (view: DocumentView) => DocumentView) => void
  busy: boolean
  error: string | null
  /** Makes one change; resolves once the document has reloaded. */
  onChange: (change: LayerChange, label: string) => void
  onClose: () => void
}) {
  const [names, setNames] = useState<Record<string, string>>({})
  const [newName, setNewName] = useState('')
  const [newKind, setNewKind] = useState<LayerKind>('prose')
  const addError = newName.trim() ? layerNameError(newName, layers) : null
  const shownToggle = (kind: string, name: string) => {
    const shown = layerShown(view, kind)
    const focus = kind === view.primary
    const lower = name.toLowerCase()
    return (
      <IconToggle on={shown} disabled={focus} icon={<Eye size={15} aria-hidden="true" />} offIcon={<EyeOff size={15} aria-hidden="true" />}
        label={`Show the ${lower}`}
        title={focus
          ? `The ${lower} is the focus layer, so it always shows. Choose another tab over the document first.`
          : shown ? `Shown · click to hide the ${lower} in this view` : `Hidden · click to show the ${lower} in this view`}
        onChange={(on) => onViewChange((current) => setLayerShown(current, kind, on))} />
    )
  }
  return (
    <Modal label="Layers" className="view-dialog layers-dialog" onClose={onClose}>
      <Header title="Layers" onClose={onClose} />
      <div className="settings-body">
        <div className="settings-section">
          <div className="layers-table" role="table" aria-label="Layers">
            <div className="layers-row layers-head" role="row">
              {LAYER_COLUMNS.map((column) => <ColumnTitle key={column.title} {...column} />)}
              <span role="columnheader" aria-label="Delete" />
            </div>
            <div className="layers-row layers-row-fixed" role="row">
              <span className="layers-name" role="cell" title="The section’s own text: always there, and not a callout">Text</span>
              <span className="layers-fixed" role="cell">Prose</span>
              <span role="cell" />
              <span role="cell">{shownToggle('output', 'Text')}</span>
              <span role="cell" />
            </div>
            {layers.map((layer) => {
              const draft = names[layer.name] ?? layer.name
              const renameError = draft.trim().toLowerCase() !== layer.name ? layerNameError(draft, layers, layer.name) : null
              const rename = () => {
                if (draft.trim().toLowerCase() === layer.name || renameError) return
                onChange({ rename: layer.name, to: draft.trim().toLowerCase() }, `Renamed the ${layer.name} layer`)
              }
              return (
                <div className="layers-row" role="row" key={layer.name}>
                  <span role="cell">
                    <input className="layers-name" value={draft} aria-label={`Name of the ${layer.name} layer`} disabled={busy}
                      title={renameError ?? 'Press Enter to rename'}
                      aria-invalid={renameError !== null}
                      onChange={(event) => setNames((current) => ({ ...current, [layer.name]: event.target.value }))}
                      onKeyDown={(event) => { if (event.key === 'Enter') rename() }}
                      onBlur={rename} />
                  </span>
                  <span role="cell">
                    <select value={layer.kind} disabled={busy} aria-label={`Kind of the ${layer.name} layer`}
                      onChange={(event) => onChange({ change: layer.name, kind: event.target.value as LayerKind }, `Changed the ${layer.name} layer`)}>
                      {KINDS.map((option) => <option key={option.kind} value={option.kind}>{option.label}</option>)}
                    </select>
                  </span>
                  <span role="cell">
                    {/* A document folder's layer is a file of its own: the main process doesn't anchor it (yet). */}
                    <IconToggle on={layer.anchored} disabled icon={<Anchor size={15} aria-hidden="true" />}
                      label={`Anchor the ${layer.name} layer`}
                      title={`Not anchored: the ${layer.name} is a file of its own in this document folder, so its blocks can’t sit after a paragraph yet`}
                      onChange={(anchored) => onChange({ change: layer.name, anchored }, `Changed the ${layer.name} layer`)} />
                  </span>
                  <span role="cell">{shownToggle(layer.name, layer.name)}</span>
                  <span role="cell">
                    <button type="button" className="icon-button" disabled={busy} aria-label={`Delete the ${layer.name} layer`} title="Delete this layer…"
                      onClick={() => onChange({ remove: layer.name }, `Deleted the ${layer.name} layer`)}>
                      <Trash2 size={13} aria-hidden="true" />
                    </button>
                  </span>
                </div>
              )
            })}
          </div>
          <form className="layers-add" onSubmit={(event) => {
            event.preventDefault()
            if (!newName.trim() || addError) return
            onChange({ add: { name: newName.trim().toLowerCase(), kind: newKind, anchored: false } }, `Added the ${newName.trim().toLowerCase()} layer`)
            setNewName('')
          }}>
            <input className="layers-name" value={newName} placeholder="outline, images, research…" aria-label="New layer name" disabled={busy}
              aria-invalid={addError !== null} onChange={(event) => setNewName(event.target.value)} />
            <select value={newKind} disabled={busy} aria-label="New layer kind" onChange={(event) => setNewKind(event.target.value as LayerKind)}>
              {KINDS.map((option) => <option key={option.kind} value={option.kind}>{option.label}</option>)}
            </select>
            <button type="submit" disabled={busy || !newName.trim() || addError !== null}>Add layer</button>
          </form>
          {addError && <p className="lexical-message status-error">{addError}</p>}
          {error && <p className="lexical-message status-error">{error}</p>}
        </div>
      </div>
      <footer className="modal-footer">
        <button type="button" className="primary" onClick={onClose}>Done</button>
      </footer>
    </Modal>
  )
}

/**
 * One section's fields: its entry under `sections` in the main file, such as `status: draft` or
 * `tags: [act-1]`. Values are read as YAML reads them, so a list is written `[a, b]`.
 */
export function FieldsDialog({ section, fields, known, busy, error, onSave, onClose }: {
  section: string
  fields: Record<string, unknown>
  /** Every field the document's sections use, with their values, to suggest. */
  known: Map<string, string[]>
  busy: boolean
  error: string | null
  onSave: (change: FieldChange) => void
  onClose: () => void
}) {
  const [entries, setEntries] = useState<[string, string][]>(() => {
    const current = Object.entries(fields).map(([key, value]): [string, string] => [key, fieldText(value)])
    return current.length ? current : [['', '']]
  })
  const set = (index: number, entry: [string, string]) => setEntries((list) => list.map((item, at) => (at === index ? entry : item)))
  const names = entries.map(([key]) => key.trim()).filter(Boolean)
  const own = names.find((key) => isOwnField(key))
  const twice = names.find((key, at) => names.indexOf(key) !== at)
  const problem = own ? `“${own}” is kept by Verdandi for itself.` : twice ? `There are two fields called “${twice}”.` : null
  const save = () => {
    if (problem) return
    const next = new Map(entries.filter(([key]) => key.trim()).map(([key, value]) => [key.trim(), value]))
    const setValues: Record<string, unknown> = {}
    for (const [key, value] of next) {
      // A field left as it was is not rewritten, so its formatting in the file stays.
      if (key in fields && fieldText(fields[key]) === value) continue
      setValues[key] = parseFieldText(value)
    }
    onSave({ set: setValues, remove: Object.keys(fields).filter((key) => !next.has(key)) })
  }
  return (
    <Modal label="Section fields" className="view-dialog" onClose={onClose}>
      <Header title={`Fields of “${section}”`} onClose={onClose} />
      <form className="settings-body" onSubmit={(event) => {
        event.preventDefault()
        save()
      }}>
        <div className="settings-section">
          {entries.map(([field, value], index) => (
            <div className="view-filter-row" key={index}>
              <input list="section-fields" value={field} aria-label="Field" placeholder="status, tags, pov…" disabled={busy}
                autoFocus={index === entries.length - 1 && !field}
                onChange={(event) => set(index, [event.target.value, value])} />
              <input list={`section-field-values-${index}`} value={value} aria-label={`Value of ${field || 'the field'}`} placeholder="value" disabled={busy}
                onChange={(event) => set(index, [field, event.target.value])} />
              <datalist id={`section-field-values-${index}`}>
                {(known.get(field.trim()) ?? []).map((option) => <option key={option} value={option} />)}
              </datalist>
              <button type="button" className="icon-button" aria-label={`Remove ${field || 'this field'}`} title="Remove this field" disabled={busy}
                onClick={() => setEntries((list) => list.filter((_, at) => at !== index))}><Trash2 size={13} aria-hidden="true" /></button>
            </div>
          ))}
          <datalist id="section-fields">
            {[...known.keys()].map((option) => <option key={option} value={option} />)}
          </datalist>
          <button type="button" className="link-button" disabled={busy} onClick={() => setEntries((list) => [...list, ['', '']])}>Add a field</button>
          <p className="lexical-hint">Fields are saved under <code>sections</code> in the main file’s frontmatter. Write a list as <code>[act-1, act-2]</code>.</p>
          {(problem ?? error) && <p className="lexical-message status-error">{problem ?? error}</p>}
        </div>
        <footer className="modal-footer">
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="submit" className="primary" disabled={busy || problem !== null}>Save</button>
        </footer>
      </form>
    </Modal>
  )
}
