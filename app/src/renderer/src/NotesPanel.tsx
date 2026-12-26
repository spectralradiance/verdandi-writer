import { type FormEvent, type ReactNode, useEffect, useMemo, useRef, useState } from 'react'

import { folderName } from '../../shared/format'
import { answerParts, normalizeText, type NotesMode, type NotesPassage, type NotesState } from '../../shared/notesAsk'
import { dirname } from '../../shared/paths'
import { askNotes, clearNotes, stopNotes, useNotesAsk } from './notesStore'
import { errorMessage } from './target'

interface NotesPanelProps {
  /** The workspace's folders: a passage from one of them opens in the editor. */
  roots: string[]
  onOpen: (hit: { path: string; line: number }) => void
}

const inside = (folder: string, file: string) => {
  const root = folder.toLowerCase().replace(/[\\/]+$/, '')
  const path = file.toLowerCase()
  return path === root || path.startsWith(`${root}\\`) || path.startsWith(`${root}/`)
}

/** The passage word for word, with what was searched for marked. */
function Marked({ text, query, mode }: { text: string; query: string; mode: NotesMode }) {
  const pattern = useMemo(() => {
    const escape = (word: string) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    if (mode === 'exact') {
      const words = normalizeText(query).split(' ').filter(Boolean).map((word) => escape(word).replace(/'/g, "['‘’`´]").replace(/"/g, '["“”«»]').replace(/-/g, '[-‐‑‒–—―]'))
      return words.length ? new RegExp(`(${words.join('\\s+')})`, 'giu') : null
    }
    // The search matches other forms of a word (threshold, thresholds), so mark whole words by their stem.
    const stems = (query.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? []).filter((word) => word.length > 3).map((word) => escape(word.replace(/(?:ies|es|s|ing|ed|y|e)$/, '')))
    return stems.length ? new RegExp(`((?<![\\p{L}\\p{N}])(?:${stems.join('|')})[\\p{L}\\p{N}]*)`, 'giu') : null
  }, [query, mode])
  if (!pattern) return <>{text}</>
  return <>{text.split(pattern).map((part, index) => (index % 2 === 1 ? <mark key={index}>{part}</mark> : part))}</>
}

function Passage({ passage, number, query, mode, roots, onOpen }: NotesPanelProps & { passage: NotesPassage; number: number | null; query: string; mode: NotesMode }) {
  const [around, setAround] = useState<NotesPassage[] | null>(null)
  const inWorkspace = roots.some((root) => inside(root, passage.path))
  return (
    <article className="notes-passage" id={`notes-passage-${passage.id}`} tabIndex={-1}>
      <h4 title={passage.path}>
        {number !== null && <span className="notes-number">{number}</span>}
        <span>{folderName(passage.path)}</span>
        <span className="search-folder">{folderName(dirname(passage.path))}, line {passage.line}</span>
      </h4>
      {(around ?? [passage]).map((item) => (
        <p key={item.id} className={item.id === passage.id ? undefined : 'notes-around'}><Marked text={item.text} query={query} mode={mode} /></p>
      ))}
      <div className="notes-passage-actions">
        <button type="button" className="link-button" onClick={() => {
          if (around) setAround(null)
          else void window.verdandi.notes.around(passage.id).then(setAround)
        }}>{around ? 'Show less' : 'Show around it'}</button>
        {inWorkspace && <button type="button" className="link-button" onClick={() => onOpen(passage)}>Open</button>}
        <button type="button" className="link-button" onClick={() => void window.verdandi.notes.reveal(passage.path)}>Show in folder</button>
      </div>
    </article>
  )
}

function Answer({ text, passages, writing }: { text: string; passages: NotesPassage[]; writing: boolean }) {
  const texts = useMemo(() => passages.map((passage) => passage.text), [passages])
  const jump = (index: number) => {
    const target = document.getElementById(`notes-passage-${passages[index].id}`)
    target?.scrollIntoView({ block: 'start', behavior: 'smooth' })
    target?.focus({ preventScroll: true })
  }
  const lines = useMemo(() => text.split('\n').filter((line) => line.trim()).map((raw) => ({
    bullet: /^\s*(?:[-*•]|\d+\.)\s+/.test(raw),
    parts: answerParts(raw.replace(/^\s*(?:[-*•]|\d+\.|#{1,6})\s+/, '').replace(/\*{1,3}(?=\S)([^*]*?\S)\*{1,3}/g, '$1'), texts),
  })), [text, texts])
  const missing = lines.flatMap((line) => line.parts).filter((part) => part.kind === 'quote' && part.passage === null).length
  const blocks: ReactNode[] = lines.map(({ bullet, parts }, row) => {
    return (
      <p key={row} className={bullet ? 'notes-point' : undefined}>
        {parts.map((part, index) => {
          if (part.kind === 'text') return part.text
          if (part.kind === 'cite') {
            const { passage } = part
            return passage === null ? `[${part.text}]` : <button key={index} type="button" className="notes-number" title="Go to this passage" onClick={() => jump(passage)}>{part.text}</button>
          }
          const { passage } = part
          if (passage !== null) return <q key={index} className="notes-quote" title="Word for word in your notes" onClick={() => jump(passage)}>{part.text.slice(1, -1)}</q>
          return <span key={index} className="notes-unfound" title="These exact words are not in the passages found">{part.text} (not in your notes)</span>
        })}
      </p>
    )
  })
  return (
    <div className="notes-answer">
      {blocks}
      {!writing && missing > 0 && (
        <p className="notes-warning" role="status">{missing === 1 ? 'One quote isn’t' : `${missing} quotes aren’t`} word for word in your notes. Trust the passages below instead.</p>
      )}
    </div>
  )
}

/** Ask my notes: search folders of notes, read what was found word for word, with a summary by a model on this computer. */
export function NotesPanel({ roots, onOpen }: NotesPanelProps) {
  const ask = useNotesAsk()
  const [state, setState] = useState<NotesState | null>(null)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [query, setQuery] = useState(ask.query)
  const [mode, setMode] = useState<NotesMode>(ask.mode)
  const [setup, setSetup] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [shown, setShown] = useState(12)
  const input = useRef<HTMLTextAreaElement>(null)

  const update = (change: Promise<NotesState | null>) => {
    change.then((next) => {
      setError(null)
      if (next) setState(next)
    }, (reason: unknown) => setError(errorMessage(reason)))
  }

  useEffect(() => {
    const unsubscribe = window.verdandi.notes.onProgress(setProgress)
    input.current?.focus()
    return unsubscribe
  }, [])

  const busy = ask.phase === 'searching' || ask.phase === 'reading' || ask.phase === 'writing'
  const searched = ask.phase
  // A search may have indexed new files, and Ollama may have been started meanwhile.
  useEffect(() => {
    if (searched === 'searching' || searched === 'writing') return
    window.verdandi.notes.state().then(setState, (reason: unknown) => setError(errorMessage(reason)))
  }, [searched])

  const submit = (summarize: boolean) => {
    if (!query.trim()) return
    setShown(12)
    void askNotes(query.trim(), mode, summarize)
  }
  const passages = ask.results?.passages ?? []
  // Those the model read come first and carry its numbers.
  const numbers = new Map(ask.used.map((passage, index) => [passage.id, index + 1]))
  const visible = passages.slice(0, Math.max(shown, ask.used.length))
  const held = state?.skipped.filter((file) => file.sensitive) ?? []
  const unread = state?.skipped.filter((file) => !file.sensitive) ?? []
  const settingUp = setup || (state !== null && state.folders.length === 0)

  return (
    <div className="search-panel notes-panel">
      <form className="search-box" onSubmit={(event: FormEvent) => { event.preventDefault(); submit(true) }}>
        <textarea
          ref={input}
          rows={2}
          value={query}
          aria-label="Ask my notes"
          placeholder={mode === 'exact' ? 'An exact phrase' : 'A word or a question'}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault()
              submit(true)
            }
          }}
        />
        <div className="notes-row">
          <select value={mode} aria-label="How to search" onChange={(event) => setMode(event.target.value as NotesMode)}>
            <option value="words">Words or a question</option>
            <option value="exact">Exact phrase</option>
          </select>
          {busy
            ? <button type="button" onClick={stopNotes}>Stop</button>
            : <><button type="submit" disabled={!query.trim() || !state?.folders.length}>Ask</button>
              <button type="button" disabled={!query.trim() || !state?.folders.length} onClick={() => submit(false)} title="Find the passages without a summary">Search only</button></>}
        </div>
        <div className="notes-row">
          <p className="lexical-hint">
            {progress ? `Reading ${progress.done.toLocaleString()} of ${progress.total.toLocaleString()} new or changed files…`
              : state ? `${state.files.toLocaleString()} files · ${state.model ? `${state.model}, on this computer` : 'no model'}` : 'Opening…'}
          </p>
          <button type="button" className="link-button" aria-expanded={settingUp} onClick={() => setSetup(!setup)}>Folders and model</button>
        </div>
      </form>
      <div className="search-results">
        {error && <p className="lexical-message status-error search-message">{error}</p>}
        {state?.problem && <p className="lexical-message search-message">{state.problem}</p>}
        {settingUp && state && (
          <section className="notes-setup">
            {state.folders.length === 0 && <p>Choose the folders to ask about. They stay on this computer: only a local model reads them, and questions and answers aren’t saved.</p>}
            {state.folders.map((folder) => (
              <div key={folder.path} className="notes-folder">
                <label title={folder.path}>
                  <input type="checkbox" checked={folder.on} onChange={(event) => update(window.verdandi.notes.setFolderOn(folder.path, event.target.checked))} />
                  <span>{folderName(folder.path)}</span>
                </label>
                <button type="button" className="link-button" onClick={() => update(window.verdandi.notes.removeFolder(folder.path))} title="Takes it out of this panel; its files are not touched">Remove</button>
                {roots.some((root) => inside(root, folder.path) || inside(folder.path, root)) && (
                  <p className="lexical-hint">Shares files with your workspace, which the AI panel’s cloud models can read in Agent mode.</p>
                )}
              </div>
            ))}
            <button type="button" onClick={() => update(window.verdandi.notes.addFolder())}>Add a folder…</button>
            {state.models && state.models.length > 0 && (
              <label className="notes-model">Model <select value={state.model ?? ''} onChange={(event) => update(window.verdandi.notes.setModel(event.target.value))}>
                {state.models.map((name) => <option key={name}>{name}</option>)}
              </select></label>
            )}
            {held.length > 0 && (
              <details>
                <summary>{held.length === 1 ? '1 file left out' : `${held.length.toLocaleString()} files left out`} because of passwords or numbers</summary>
                {held.map((file) => (
                  <p key={file.path} title={file.path}>{folderName(dirname(file.path))}/{folderName(file.path)} {file.reason}.{' '}
                    <button type="button" className="link-button" onClick={() => update(window.verdandi.notes.allowFile(file.path, true))}>Search it anyway</button></p>
                ))}
              </details>
            )}
            {state.allowed.length > 0 && (
              <details>
                <summary>{state.allowed.length === 1 ? '1 file let in' : `${state.allowed.length} files let in`}</summary>
                {state.allowed.map((file) => (
                  <p key={file} title={file}>{folderName(file)} <button type="button" className="link-button" onClick={() => update(window.verdandi.notes.allowFile(file, false))}>Leave it out</button></p>
                ))}
              </details>
            )}
            {unread.length > 0 && (
              <details>
                <summary>{unread.length === 1 ? '1 file' : `${unread.length.toLocaleString()} files`} couldn’t be read</summary>
                {unread.map((file) => <p key={file.path} title={file.path}>{folderName(file.path)}: {file.reason}</p>)}
              </details>
            )}
          </section>
        )}
        {ask.error && <p className="lexical-message status-error search-message">{ask.error}</p>}
        {ask.phase === 'reading' && <p className="lexical-message search-message" role="status">{ask.model ?? 'The model'} is reading the passages…</p>}
        {ask.answer && <Answer text={ask.answer} passages={ask.used} writing={ask.phase === 'writing'} />}
        {ask.answer && ask.cut && ask.phase === 'done' && <p className="lexical-message search-message">The summary stopped before its end.</p>}
        {ask.results && (
          <>
            <h3 className="search-title">
              {ask.results.total === 0 ? 'Nothing found' : `${ask.results.total.toLocaleString()}${ask.results.capped ? '+' : ''} ${ask.results.total === 1 ? 'passage' : 'passages'}`}
              {ask.used.length > 0 && ask.used.length < ask.results.total && `, best ${ask.used.length} summarized`}
            </h3>
            {visible.map((passage) => (
              <Passage key={passage.id} passage={passage} number={numbers.get(passage.id) ?? null} query={ask.query} mode={ask.mode} roots={roots} onOpen={onOpen} />
            ))}
            <div className="notes-row notes-end">
              {visible.length < passages.length && <button type="button" onClick={() => setShown(visible.length + 24)}>Show more</button>}
              {!busy && <button type="button" onClick={() => { clearNotes(); setQuery('') }}>Clear</button>}
            </div>
          </>
        )}
      </div>
    </div>
  )
}
