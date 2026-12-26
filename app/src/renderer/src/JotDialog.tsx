import { type FormEvent, useEffect, useState } from 'react'
import { X } from 'lucide-react'

import { folderName } from '../../shared/format'
import { joinPath, samePath } from '../../shared/paths'
import { splitSections } from '../../shared/document'
import type { TextDocument } from '../../shared/ipc'
import { WHOLE_ID } from '../../shared/layerFiles'
import { levelField, unitKeys } from '../../shared/units'
import { Modal } from './Modal'
import { errorMessage } from './target'

/** How far under a workspace folder documents are looked for. */
const DEPTH = 3

/** The document folders in the workspace. */
async function findDocuments(roots: readonly string[]): Promise<string[]> {
  const found: string[] = []
  const look = async (path: string, depth: number): Promise<void> => {
    const listing = await window.verdandi.folders.read(path).catch(() => null)
    if (!listing) return
    if (listing.document) {
      found.push(path)
      return
    }
    found.push(...listing.documents.map((name) => joinPath(path, name)))
    if (depth > 0) await Promise.all(listing.folders.map((name) => look(joinPath(path, name), depth - 1)))
  }
  await Promise.all(roots.map((root) => look(root, DEPTH)))
  return found.filter((path, index) => found.findIndex((other) => samePath(other, path)) === index).sort((left, right) => left.localeCompare(right))
}

/** Where a line can go in a document: its units if it tracks them, else its sections. */
function places(document: TextDocument): { id: string; name: string }[] {
  const sections = splitSections(document.text, document.layers?.map((layer) => layer.name)).flatMap(({ id, title, level }) => (id === null || title === null ? [] : [{ id, name: id === WHOLE_ID ? 'The whole document' : title, level }]))
  if (!document.trackUnits) return sections
  const units = new Set(unitKeys(sections.map(({ id, level }) => ({ key: id, level: levelField(document.fields?.[id]?.level) ?? level }))))
  return sections.filter(({ id }) => units.has(id))
}

/** Keeps one line in the notes of any section, in any document, without leaving this one. */
export function JotDialog({ roots, path, unit, onJot, onClose }: {
  roots: readonly string[]
  /** The document and section to start with: the ones being worked in. */
  path: string | null
  unit: string | null
  /** Rejects, with the reason, when the line could not be kept. */
  onJot: (path: string, id: string, line: string) => Promise<void>
  onClose: () => void
}) {
  const [documents, setDocuments] = useState<string[]>(path ? [path] : [])
  const [chosen, setChosen] = useState(path ?? '')
  const [read, setRead] = useState<{ path: string; places: { id: string; name: string }[]; problem: string | null } | null>(null)
  const [place, setPlace] = useState(unit ?? '')
  const [line, setLine] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    void findDocuments(roots).then((found) => {
      if (!alive) return
      setDocuments(path && !found.some((item) => samePath(item, path)) ? [path, ...found] : found)
      setChosen((current) => found.find((item) => samePath(item, current)) ?? (current || found[0] || ''))
    })
    return () => {
      alive = false
    }
  }, [roots, path])

  useEffect(() => {
    if (!chosen) return
    let alive = true
    void window.verdandi.files.read(chosen).then((document) => {
      if (!alive) return
      const problem = !document.layers?.some((layer) => layer.name === 'notes') ? 'This document has no notes layer.' : document.locked?.includes('notes') ? 'Its notes are locked.' : null
      const list = places(document)
      setRead({ path: chosen, places: list, problem })
      setPlace((current) => (list.some((item) => item.id === current) ? current : list[0]?.id ?? ''))
    }, (reason: unknown) => {
      if (alive) setRead({ path: chosen, places: [], problem: errorMessage(reason) })
    })
    return () => {
      alive = false
    }
  }, [chosen])

  const ready = read !== null && read.path === chosen && read.problem === null
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!line.trim() || !ready || !place) return
    setBusy(true)
    setError(null)
    onJot(chosen, place, line).then(onClose, (reason: unknown) => {
      setError(`It couldn’t be kept: ${errorMessage(reason)}`)
      setBusy(false)
    })
  }
  return (
    <Modal label="Jot a line" className="view-dialog" onClose={onClose}>
      <header className="modal-header">
        <h2>Jot a line</h2>
        <button type="button" className="icon-button" onClick={onClose} aria-label="Close"><X size={14} aria-hidden="true" /></button>
      </header>
      <form className="settings-body" onSubmit={submit}>
        <div className="settings-section session-fields jot-fields">
          <label className="view-dialog-field">
            The line
            <input autoFocus value={line} onChange={(event) => setLine(event.target.value)} />
          </label>
          <label className="view-dialog-field">
            Document
            <select value={chosen} onChange={(event) => setChosen(event.target.value)}>
              {documents.map((item) => <option key={item} value={item}>{folderName(item)}</option>)}
            </select>
          </label>
          <label className="view-dialog-field">
            In the notes of
            <select value={place} disabled={!ready} onChange={(event) => setPlace(event.target.value)}>
              {(read?.path === chosen ? read.places : []).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
          {read?.path === chosen && read.problem && <p className="lexical-hint">{read.problem}</p>}
          {error && <p className="lexical-message" role="alert">{error}</p>}
        </div>
        <footer className="modal-footer">
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="submit" className="primary" disabled={busy || !ready || !place || !line.trim()}>Keep it</button>
        </footer>
      </form>
    </Modal>
  )
}
