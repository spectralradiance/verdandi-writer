import { type FormEvent, type ReactNode, useEffect, useState } from 'react'
import { Trash2, X } from 'lucide-react'

import {
  type ActiveSession, CAPACITIES, type Capacity, type SessionRecord, SESSION_STEPS, type SessionStep, suggestedMinutes, timeSpent, type UnitSize,
} from '../../shared/sessions'
import { PHRASE_WORDS, type SectionPhrases, sharedPhrases } from '../../shared/sharedPhrases'
import { dayOf, draftLayer } from '../../shared/units'
import type { Layer } from '../../shared/layers'
import { DropdownMenu, type MenuItem } from './menu'
import { Modal } from './Modal'
import { errorMessage } from './target'

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

const STEP_TITLES: Record<SessionStep, string> = {
  read: 'The draft, with your notes beside it',
  write: 'Your own text, without the draft. On paper, leave this open: it keeps the time and your notes',
  compare: 'Your text and the draft side by side',
}

/** What each amount leaves room for. Said once, when the session starts; never held against it. */
const ROOM: Record<Capacity, string> = {
  'a little': 'One paragraph, or three lines of verse, is a full session.',
  some: 'Room for a page or so by hand.',
  plenty: 'Room for a whole passage, and stopping early is fine.',
}

function Header({ title, onClose }: { title: string; onClose: () => void }) {
  return (
    <header className="modal-header">
      <h2>{title}</h2>
      <button type="button" className="icon-button" onClick={onClose} aria-label="Close"><X size={14} aria-hidden="true" /></button>
    </header>
  )
}

/** The writer's own line about what comes next in this unit. */
export function NextLine({ text }: { text: string }) {
  return <p className="session-next"><span>What comes next:</span> {text}</p>
}

interface SessionBarProps {
  session: ActiveSession
  records: readonly SessionRecord[]
  hasNotes: boolean
  hasDraft: boolean
  onChange: (change: Partial<ActiveSession>) => void
  onLeave: () => void
  onEnd: () => void
}

/** Over a session's page: its steps, its time, and the way out. */
export function SessionBar({ session, records, hasNotes, hasDraft, onChange, onLeave, onEnd }: SessionBarProps) {
  const spent = Math.floor(session.seconds / 60)
  const reached = session.minutes !== null && spent >= session.minutes
  const time = (): MenuItem[] => [
    { heading: 'How much you have today' },
    ...CAPACITIES.map((capacity): MenuItem => {
      const minutes = suggestedMinutes(capacity, records)
      return { label: capital(capacity), hint: `about ${minutes} min`, checked: session.capacity === capacity, onClick: () => onChange({ capacity, minutes }) }
    }),
    { label: 'No time in mind', checked: session.minutes === null, onClick: () => onChange({ minutes: null }) },
    ...(session.minutes === null ? [] : [
      { label: '10 minutes less', disabled: session.minutes <= 10, onClick: () => onChange({ minutes: Math.max(5, session.minutes! - 10) }) },
      { label: '10 minutes more', onClick: () => onChange({ minutes: session.minutes! + 10 }) },
    ] satisfies MenuItem[]),
    'separator',
    { label: 'Leave it for later', title: 'Goes back to the document. The session keeps its place, and its time stops', onClick: onLeave },
  ]
  const showDraft = () => {
    if (!session.draft && !session.asked && !window.confirm('Show the draft while you write? You can put it away again at any time.')) return
    onChange({ draft: !session.draft, asked: true })
  }
  return (
    <nav className="section-page-nav session-bar" aria-label="Writing session">
      <div className="session-steps" role="group" aria-label="Step">
        {SESSION_STEPS.map((step) => (
          // The draft put on show while writing is put away again on the way out of the step.
          <button key={step} type="button" aria-pressed={session.step === step} title={STEP_TITLES[step]} onClick={() => onChange({ step, draft: false })}>{capital(step)}</button>
        ))}
      </div>
      {session.step === 'write' && hasNotes && (
        <button type="button" className="link-button" onClick={() => onChange({ notes: !session.notes })}>{session.notes ? 'Hide notes' : 'Show notes'}</button>
      )}
      {session.step === 'write' && hasDraft && (
        <button type="button" className="link-button" onClick={showDraft}>{session.draft ? 'Hide the draft' : 'Show the draft'}</button>
      )}
      <span className="session-space" />
      <DropdownMenu items={time} trigger={(
        <button type="button" className="session-time" title="Time with this page open. Click to change what you have in mind, or to leave it for later">
          <span>{timeSpent(spent)}</span>
          {session.minutes !== null && <span className="session-mind">{reached ? 'as long as you had in mind · stop or go on' : `about ${session.minutes} in mind`}</span>}
        </button>
      )} />
      <button type="button" className="session-end" onClick={onEnd}>End session</button>
    </nav>
  )
}

/** Asks how much the writer has today: one click starts the session, and none of the answers is needed. */
export function StartSessionDialog({ name, next, records, onStart, onClose }: {
  name: string
  next: string | null
  records: readonly SessionRecord[]
  onStart: (capacity: Capacity | null, minutes: number | null) => void
  onClose: () => void
}) {
  return (
    <Modal label="Start a writing session" className="view-dialog" onClose={onClose}>
      <Header title={name} onClose={onClose} />
      <div className="settings-body">
        <div className="settings-section session-fields">
          {next && <NextLine text={next} />}
          <p className="session-ask">How much do you have in you today?</p>
          <div className="session-capacities">
            {CAPACITIES.map((capacity) => {
              const minutes = suggestedMinutes(capacity, records)
              return (
                <button key={capacity} type="button" onClick={() => onStart(capacity, minutes)}>
                  <strong>{capital(capacity)}</strong>
                  <span>about {minutes} min</span>
                  <span className="session-room">{ROOM[capacity]}</span>
                </button>
              )
            })}
          </div>
        </div>
        <footer className="modal-footer">
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="button" onClick={() => onStart(null, null)}>Just start</button>
        </footer>
      </div>
    </Modal>
  )
}

/** What the session came to, in a sentence. */
function summary(size: UnitSize): string {
  if (size.words <= 0) return size.words < 0 ? 'You cut the text down, which is writing too.' : ''
  const words = `${size.words.toLocaleString()} ${size.words === 1 ? 'word' : 'words'}`
  return size.lines > 1 ? `You added ${words}, in ${size.lines.toLocaleString()} lines.` : `You added ${words}.`
}

/** Ends a session. Everything in it is optional. */
export function EndSessionDialog({ session, size, marks, onEnd, onDrop, onClose }: {
  session: ActiveSession
  size: UnitSize
  /** The unit's status and reading mark, to change on the way out. */
  marks: ReactNode
  /** Keeps the session; rejects when it could not be. */
  onEnd: (record: SessionRecord) => Promise<void>
  onDrop: () => void
  onClose: () => void
}) {
  const [next, setNext] = useState('')
  const [paper, setPaper] = useState(false)
  const [minutes, setMinutes] = useState(String(Math.max(1, Math.round(session.seconds / 60))))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    const [date, time] = session.started.split('T')
    onEnd({
      date, time, unit: session.name, minutes: Number(minutes) || 0, words: size.words, lines: size.lines,
      ...(paper ? { paper } : {}), ...(session.capacity ? { capacity: session.capacity } : {}), next,
    }).catch((reason: unknown) => {
      setError(`It couldn’t be kept: ${errorMessage(reason)}`)
      setBusy(false)
    })
  }
  return (
    <Modal label="End the session" className="view-dialog" onClose={onClose}>
      <Header title={session.name} onClose={onClose} />
      <form className="settings-body" onSubmit={submit}>
        <div className="settings-section session-fields session-ending">
          <p>That’s a full session. {summary(size)}</p>
          <label className="view-dialog-field">
            What comes next
            <input autoFocus value={next} onChange={(event) => setNext(event.target.value)} placeholder="One line for when you come back, if you like" />
          </label>
          <div className="session-facts">
            <label>Minutes <input type="number" min="0" max="1440" value={minutes} onChange={(event) => setMinutes(event.target.value)} /></label>
            <label><input type="checkbox" checked={paper} onChange={(event) => setPaper(event.target.checked)} /> Written by hand</label>
          </div>
          {marks}
          {error && <p className="lexical-message" role="alert">{error}</p>}
        </div>
        <footer className="modal-footer">
          <button type="button" className="session-drop" onClick={onDrop} title="Ends it without adding it to the session record. What you wrote stays">Don’t record it</button>
          <button type="button" onClick={onClose}>Keep going</button>
          <button type="submit" className="primary" disabled={busy}>End session</button>
        </footer>
      </form>
    </Modal>
  )
}

const DATE = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' })
const readable = (day: string) => {
  const date = new Date(`${day}T12:00`)
  return Number.isNaN(date.getTime()) ? day : DATE.format(date)
}

/** Every session kept with the document, the latest first, and a form for one done on paper. */
export function SessionRecordDialog({ records, units, unit, article, adding: startAdding, onAdd, onRemove, onClose }: {
  records: readonly (SessionRecord & { at: number })[]
  /** The names of the document's units, for one done on paper. */
  units: readonly string[]
  /** The unit to start the form with. */
  unit: string | null
  /** The document is an article: one unit, so nothing to choose or count. */
  article: boolean
  adding: boolean
  onAdd: (record: SessionRecord) => Promise<void>
  onRemove: (record: SessionRecord & { at: number }) => Promise<void>
  onClose: () => void
}) {
  const [adding, setAdding] = useState(startAdding)
  const [error, setError] = useState<string | null>(null)
  const [name, setName] = useState(unit ?? units[0] ?? '')
  const [today] = useState(() => dayOf(new Date()))
  const [day, setDay] = useState(today)
  const [minutes, setMinutes] = useState('')
  const [next, setNext] = useState('')
  const add = (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    onAdd({ date: day, unit: name, minutes: Number(minutes) || 0, paper: true, next }).then(() => {
      setAdding(false)
      setMinutes('')
      setNext('')
    }, (reason: unknown) => setError(`It couldn’t be kept: ${errorMessage(reason)}`))
  }
  const total = records.reduce((sum, record) => sum + (record.minutes ?? 0), 0)
  const touched = new Set(records.map((record) => record.unit)).size
  return (
    <Modal label="Session record" className="session-record" onClose={onClose}>
      <Header title="Session record" onClose={onClose} />
      <div className="settings-body">
        <div className="settings-section session-fields">
          {records.length === 0
            ? <p className="lexical-hint">Nothing here yet. Any session belongs here, however short, typed or on paper.</p>
            : <p className="session-total">{records.length} {records.length === 1 ? 'session' : 'sessions'} so far{total > 0 && ` · ${timeSpent(total)}`}{!article && ` · ${touched} ${touched === 1 ? 'unit' : 'units'} worked on`}</p>}
          {adding ? (
            <form className="session-paper" onSubmit={add}>
              {!article && <label>Unit <select value={name} onChange={(event) => setName(event.target.value)}>{units.map((item) => <option key={item}>{item}</option>)}</select></label>}
              <label>Day <input type="date" required max={today} value={day} onChange={(event) => setDay(event.target.value)} /></label>
              <label>Minutes <input type="number" min="0" max="1440" value={minutes} onChange={(event) => setMinutes(event.target.value)} placeholder="if known" /></label>
              <label className="session-wide">What comes next <input value={next} onChange={(event) => setNext(event.target.value)} placeholder="Optional" /></label>
              <div className="session-wide">
                <button type="submit" className="primary" disabled={!name || !day}>Add it</button>
                <button type="button" onClick={() => setAdding(false)}>Cancel</button>
              </div>
            </form>
          ) : <button type="button" onClick={() => setAdding(true)} disabled={units.length === 0}>Add a session on paper</button>}
          {error && <p className="lexical-message" role="alert">{error}</p>}
          <ul className="session-list">
            {[...records].reverse().map((record) => (
              <li key={record.at}>
                <div>
                  <strong>{record.unit}</strong>
                  <span className="session-when">
                    {[readable(record.date), record.time, record.minutes ? timeSpent(record.minutes) : null, record.words && record.words > 0 ? `${record.words.toLocaleString()} words` : null, record.paper ? 'by hand' : null].filter(Boolean).join(' · ')}
                  </span>
                  {record.next && <span className="session-left">Next: {record.next}</span>}
                </div>
                <button type="button" className="icon-button" aria-label={`Take out the session on ${record.unit}, ${readable(record.date)}`} title="Take this session out of the record"
                  onClick={() => {
                    if (!window.confirm(`Take the session on “${record.unit}” (${readable(record.date)}) out of the record? Your text isn’t touched.`)) return
                    setError(null)
                    onRemove(record).catch((reason: unknown) => setError(errorMessage(reason)))
                  }}><Trash2 size={13} aria-hidden="true" /></button>
              </li>
            ))}
          </ul>
          <p className="lexical-hint">Kept with the document, in .verdandi/sessions.yaml.</p>
        </div>
      </div>
    </Modal>
  )
}

/** Over the draft in Compare: the phrases this unit's text shares with it, for the writer to know of. */
export function SharedHere({ getText, tick, unit, layers, onGo }: {
  getText: () => string
  /** Changes when the text has. */
  tick: number
  unit: string
  layers: readonly Layer[]
  onGo: (phrase: string) => void
}) {
  const [found, setFound] = useState<SectionPhrases | null>(null)
  const draft = draftLayer(layers)
  useEffect(() => {
    // After a rest in the typing: the whole draft is looked through.
    const timer = window.setTimeout(() => setFound(draft ? sharedPhrases(getText(), layers.map((layer) => layer.name), draft, 'output', unit)[0] ?? null : null), tick === 0 ? 0 : 1000)
    return () => window.clearTimeout(timer)
  }, [getText, tick, unit, layers, draft])
  if (!found) return null
  const { phrases, words, text } = found
  if (phrases.length === 0) return <p className="session-shared">No phrase of {PHRASE_WORDS} words or more is in both.</p>
  return (
    <details className="session-shared">
      <summary>{phrases.length} {phrases.length === 1 ? 'phrase' : 'phrases'} shared with the draft · {words.toLocaleString()} words</summary>
      <ul>
        {phrases.map((phrase) => {
          const quote = text.slice(phrase.from, phrase.to)
          return (
            <li key={phrase.from}>
              <button type="button" className="link-button" title="Go to it in your text" onClick={() => onGo(quote)}>{quote}</button>
              {phrase.source !== found.title && !layers.find((layer) => layer.name === draft)?.whole && <span> in {phrase.source ?? 'the text before the first section'}</span>}
            </li>
          )
        })}
      </ul>
    </details>
  )
}
