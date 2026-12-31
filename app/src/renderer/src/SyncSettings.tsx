import { useEffect, useState } from 'react'
import { Check, Copy, RefreshCw, X } from 'lucide-react'

import { DRIVE_FOLDER, DRIVE_NAMES, type DriveKind, unregistered } from '../../shared/drives'
import type { SyncState } from '../../shared/ipc'
import type { SyncConflict, SyncStatus } from '../../shared/sync'
import { errorMessage } from './target'

/** The sync state, kept current. Null until it has loaded. */
export function useSyncState(): SyncState | null {
  const [state, setState] = useState<SyncState | null>(null)
  useEffect(() => {
    let live = true
    void window.verdandi.sync.state().then((next) => live && setState(next), () => {})
    const off = window.verdandi.sync.onChanged((next) => setState(next))
    return () => {
      live = false
      off()
    }
  }, [])
  return state
}

/** "2 min ago", "just now", or the date. */
export function sinceText(iso: string | undefined, now = Date.now()): string {
  if (!iso) return 'not yet'
  const seconds = Math.round((now - Date.parse(iso)) / 1000)
  if (seconds < 45) return 'just now'
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} h ago`
  return new Date(iso).toLocaleDateString()
}

/** One line for the status bar or a menu. */
export function syncLabel(status: SyncStatus): string {
  switch (status.state) {
    case 'off': return 'Sync off'
    case 'syncing': return 'Syncing…'
    case 'offline': return 'Offline'
    case 'error': return 'Sync failed'
    case 'idle': return `Synced ${sinceText(status.lastSynced)}`
  }
}

function ConflictRow({ conflict, onDismiss }: { conflict: SyncConflict; onDismiss: () => void }) {
  const [copied, setCopied] = useState(false)
  const copy = () => {
    void navigator.clipboard.writeText(conflict.theirs).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  }
  return (
    <li className="sync-conflict">
      <div className="sync-conflict-head">
        <strong>{conflict.path}</strong>
        <span className="lexical-hint">
          {conflict.kind === 'delete' ? 'deleted on the other device; kept here' : `line ${conflict.line}`} · {new Date(conflict.at).toLocaleString()}
        </span>
        <span className="sync-conflict-actions">
          {conflict.theirs && (
            <button type="button" className="icon-button" onClick={copy} aria-label="Copy the other device’s lines" title="Copy the other device’s lines">
              {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
            </button>
          )}
          <button type="button" className="icon-button" onClick={onDismiss} aria-label="Dismiss" title="Dismiss"><X size={14} aria-hidden="true" /></button>
        </span>
      </div>
      {conflict.kind === 'edit' && (
        <div className="sync-conflict-body">
          <div><span className="lexical-hint">Kept (this device)</span><pre>{conflict.ours || '(nothing)'}</pre></div>
          <div><span className="lexical-hint">Left out (the other device)</span><pre>{conflict.theirs || '(nothing)'}</pre></div>
        </div>
      )}
    </li>
  )
}

/** The places both devices edited. */
function Conflicts({ conflicts, run }: { conflicts: SyncConflict[]; run: (action: () => Promise<unknown>) => void }) {
  return (
    <>
      <h3 className="sync-heading">
        Edited on both devices
        {conflicts.length > 1 && <button type="button" className="sync-dismiss-all" onClick={() => run(() => window.verdandi.sync.dismiss(null))}>Dismiss all</button>}
      </h3>
      {conflicts.length === 0 ? (
        <p className="lexical-hint">Nothing to review. When both devices change the same lines before syncing, this device’s lines stay in the file and the other device’s are listed here, to copy back in if you want them.</p>
      ) : (
        <ul className="sync-conflicts">
          {conflicts.map((conflict) => (
            <ConflictRow key={conflict.id} conflict={conflict} onDismiss={() => run(() => window.verdandi.sync.dismiss(conflict.id))} />
          ))}
        </ul>
      )}
    </>
  )
}

/**
 * Settings › Sync: connect the workspace to a private Git repository (GitHub, GitLab, Codeberg
 * or another Forgejo), Dropbox or Google Drive, see the last sync, and review the places both devices edited.
 */
export function SyncSettings() {
  const state = useSyncState()
  const desktop = window.verdandi.window.platform !== 'web'
  const [place, setPlace] = useState<'git' | DriveKind>('git')
  const [drives, setDrives] = useState<Awaited<ReturnType<typeof window.verdandi.sync.drives>> | null>(null)
  /** Dropbox's page, while it has a code to give. */
  const [codeFrom, setCodeFrom] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [url, setUrl] = useState('')
  const [token, setToken] = useState('')
  const [folder, setFolder] = useState<string | null>(null)
  const [help, setHelp] = useState<{ url: string; steps: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  useEffect(() => {
    void window.verdandi.sync.drives().then(setDrives, () => {})
  }, [])

  useEffect(() => {
    let live = true
    const address = url.trim() || 'https://github.com/you/writing'
    void window.verdandi.sync.tokenHelp(address).then((next) => live && setHelp(next), () => {})
    return () => {
      live = false
    }
  }, [url])

  if (!state) return <div className="settings-section"><span className="lexical-hint">Loading…</span></div>

  const run = (action: () => Promise<unknown>) => {
    setBusy(true)
    setMessage(null)
    action().then(() => { setToken(''); setCode('') }, (reason: unknown) => setMessage(errorMessage(reason))).finally(() => setBusy(false))
  }
  const status = state.status

  if (!state.repo) {
    const target = folder ?? state.defaultFolder
    return (
      <div className="settings-section sync-settings">
        <p className="lexical-hint">
          Keep your workspace in a place of your own, to write on your phone and here. Both devices need the same one.
        </p>
        <label className="settings-row">
          <span className="settings-label">Sync with</span>
          <select value={place} disabled={busy} onChange={(event) => { setPlace(event.target.value as typeof place); setMessage(null); setCodeFrom(null) }}>
            <option value="git">Git repository</option>
            <option value="dropbox">Dropbox</option>
            <option value="googledrive">Google Drive</option>
          </select>
        </label>
        {place === 'git' ? <>
        <p className="lexical-hint sync-help">
          A private repository on GitHub, GitLab, Codeberg or another Forgejo. It keeps every version. No Git install is needed, and nothing is added to your folders.
        </p>
        <label className="settings-row">
          <span className="settings-label">Repository</span>
          <input value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://github.com/you/writing" spellCheck={false} autoCapitalize="off" autoCorrect="off" />
        </label>
        <label className="settings-row">
          <span className="settings-label">Access token</span>
          <input type="password" value={token} onChange={(event) => setToken(event.target.value)} placeholder="Paste the token" spellCheck={false} autoComplete="off" />
        </label>
        {help && (
          <p className="lexical-hint sync-help">
            {help.steps} <a href={help.url} target="_blank" rel="noreferrer">Make a token</a>
          </p>
        )}
        </> : (
          <p className="lexical-hint sync-help">
            {drives?.[place] === 'unregistered' ? unregistered(place)
              : drives?.[place] === 'desktop' ? `${DRIVE_NAMES[place]} works in the desktop app only: it doesn’t give a browser a lasting sign-in. To sync with a phone, use Dropbox or a Git repository.`
                : `Your documents go in a “${DRIVE_FOLDER}” folder in your ${DRIVE_NAMES[place]}, as ordinary files. Verdandi can’t see the rest of it. ${place === 'dropbox'
                  ? 'Dropbox keeps earlier versions for 30 days or more.'
                  : 'Files you add to that folder yourself don’t sync, but edits to files already there do. Google keeps earlier versions for 30 days.'}`}
          </p>
        )}
        {desktop && (
          <div className="settings-row">
            <span className="settings-label">Folder</span>
            <span className="sync-folder">
              <span title={target ?? undefined}>{target ?? 'Choose the folder that holds your workspace folders'}</span>
              <button type="button" onClick={() => void window.verdandi.sync.chooseFolder().then((chosen) => chosen && setFolder(chosen))}>Choose…</button>
            </span>
          </div>
        )}
        <div className="settings-row">
          <span className="settings-label" />
          {place === 'git' ? (
            <button type="button" disabled={busy || !url.trim() || !token.trim() || (desktop && !target)}
              onClick={() => run(() => window.verdandi.sync.connect(url.trim(), token.trim(), desktop ? target : null))}>
              {busy ? 'Connecting…' : 'Connect and sync'}
            </button>
          ) : (
            <button type="button" disabled={busy || drives?.[place] !== 'ready' || (desktop && !target)}
              onClick={() => run(async () => {
                const result = await window.verdandi.sync.signIn(place, desktop ? target : null)
                setCodeFrom('codeFrom' in result ? result.codeFrom : null)
              })}>
              {busy && !codeFrom ? 'Waiting for your browser…' : codeFrom ? 'Start again' : `Sign in to ${DRIVE_NAMES[place]}`}
            </button>
          )}
        </div>
        {codeFrom && (
          <form className="settings-row" onSubmit={(event) => { event.preventDefault(); run(() => window.verdandi.sync.finishSignIn(code)) }}>
            <label className="settings-label" htmlFor="sync-code">Code from <a href={codeFrom} target="_blank" rel="noreferrer">Dropbox</a></label>
            <span className="sync-folder">
              <input id="sync-code" value={code} onChange={(event) => setCode(event.target.value)} placeholder="Paste the code it shows" spellCheck={false} autoComplete="off" autoCapitalize="off" />
              <button type="submit" disabled={busy || !code.trim()}>{busy ? 'Connecting…' : 'Connect and sync'}</button>
            </span>
          </form>
        )}
        {message && <p className="sync-error" role="alert">{message}</p>}
        {/* Still here after disconnecting: they hold lines that are in no file on this device. */}
        {state.conflicts.length > 0 && <Conflicts conflicts={state.conflicts} run={run} />}
      </div>
    )
  }

  const drive = state.repo.host === 'dropbox' || state.repo.host === 'googledrive'
  return (
    <div className="settings-section sync-settings">
      <div className="settings-row">
        <span className="settings-label">{drive ? 'Synced with' : 'Repository'}</span>
        <span>
          <a href={state.repo.webUrl} target="_blank" rel="noreferrer">{state.repo.name}</a>
          {!state.repo.isPrivate && <strong className="sync-error"> · public: anyone can read it</strong>}
        </span>
      </div>
      {state.folder && (
        <div className="settings-row">
          <span className="settings-label">Folder</span>
          <span className="sync-folder"><span title={state.folder}>{state.folder}</span></span>
        </div>
      )}
      <div className="settings-row">
        <span className="settings-label">Last sync</span>
        <span className="sync-folder">
          <span>{status.state === 'syncing' ? 'Syncing…' : 'lastSynced' in status ? sinceText(status.lastSynced) : '—'}{status.state === 'offline' ? ' (offline)' : ''}</span>
          <button type="button" disabled={busy || status.state === 'syncing'} onClick={() => run(() => window.verdandi.sync.now())}>
            <RefreshCw size={13} aria-hidden="true" /> Sync now
          </button>
        </span>
      </div>
      {status.state === 'error' && (
        <p className="sync-error" role="alert">
          {status.message}
          {status.needsReconnect && ` Disconnect and ${drive ? 'sign in again' : 'connect again with a new token'}.`}
        </p>
      )}
      {message && <p className="sync-error" role="alert">{message}</p>}
      <div className="settings-row">
        <span className="settings-label" />
        <button type="button" disabled={busy} onClick={() => {
          if (window.confirm('Stop syncing? Your files stay where they are, here and in the ' + (drive ? 'drive.' : 'repository.'))) run(() => window.verdandi.sync.disconnect())
        }}>Disconnect</button>
      </div>
      <Conflicts conflicts={state.conflicts} run={run} />
    </div>
  )
}
