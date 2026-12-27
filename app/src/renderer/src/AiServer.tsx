import { Server } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'

import { describeGpu, formatMegabytes } from '../../shared/format'
import type { SidecarState, SidecarStatus } from '../../shared/ipc'
import { errorMessage } from './target'

export const SERVER_STATE_LABEL: Record<SidecarState, string> = {
  starting: 'AI server starting…',
  online: 'AI server online',
  error: 'AI server offline',
  stopped: 'AI server stopped',
}

/** The server's state by the AI panel's model: an icon with a dot (in words in its tooltip), and a way to its settings tab. */
export function AiServerButton({ status, onOpen }: { status: SidecarStatus | null; onOpen: () => void }) {
  const state = status?.state ?? 'starting'
  const ollama = status?.health?.providers.find((provider) => provider.id === 'ollama')
  const note = state !== 'online' ? status?.error ?? '' : ollama?.configured ? 'Ollama running' : 'cloud only (Ollama not running)'
  return (
    <button type="button" className="icon-button ai-chat-option ai-server-button" onClick={onOpen} aria-label={SERVER_STATE_LABEL[state]}
      title={`${SERVER_STATE_LABEL[state]}${note ? ` · ${note}` : ''} · Click for server, GPU and provider settings`}>
      <Server size={16} aria-hidden="true" />
      <span className={`dot dot-${state}`} aria-hidden="true" />
    </button>
  )
}

/** The AI settings' Server tab: state, GPU and providers, with controls to run the server. */
export function AiServerSettings({ status }: { status: SidecarStatus | null }) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [logs, setLogs] = useState<string[]>([])
  const state = status?.state ?? 'starting'
  const health = status?.health

  const refreshLogs = useCallback(() => {
    void window.verdandi.sidecar.getLogs().then(setLogs)
  }, [])

  // Refresh on every state change.
  useEffect(() => {
    refreshLogs()
  }, [refreshLogs, status])

  const act = (action: () => Promise<void>) => {
    setBusy(true)
    setMessage(null)
    action().catch((error: unknown) => setMessage(errorMessage(error))).finally(() => setBusy(false))
  }

  return (
    <div className="settings-section ai-server">
      <div className="ai-server-head">
        <span className={`dot dot-${state}`} aria-hidden="true" />
        <strong>{SERVER_STATE_LABEL[state]}</strong>
        <span className="ai-server-actions">
          {(state === 'stopped' || state === 'error') && (
            <button type="button" onClick={() => act(() => window.verdandi.sidecar.restart())} disabled={busy}>Start</button>
          )}
          {(state === 'online' || state === 'starting') && (
            <>
              <button type="button" onClick={() => act(() => window.verdandi.sidecar.restart())} disabled={busy}
                title="Stop and start the AI server (picks up new keys and settings)">Restart</button>
              <button type="button" onClick={() => act(() => window.verdandi.sidecar.stop())} disabled={busy}
                title="Stop the AI server; AI features are unavailable until it is started">Stop</button>
            </>
          )}
        </span>
      </div>
      {status?.error && <p className="lexical-message status-error">{status.error}</p>}
      {message && <p className="lexical-message status-error">{message}</p>}

      {health && (
        <dl className="facts">
          <dt>GPU</dt>
          <dd>
            {describeGpu(health.gpu)}
            {health.gpu.devices[0] && <span className="ai-server-muted"> · {formatMegabytes(health.gpu.devices[0].memory_used_mb)} used · driver {health.gpu.devices[0].driver_version}</span>}
          </dd>
          <dt>Server</dt>
          <dd>
            {health.version} · Python {health.python} · {health.in_virtualenv ? 'virtual environment' : 'system Python (not a venv)'} · pid {health.pid}
          </dd>
        </dl>
      )}

      {health && (
        <>
          <h3 className="settings-subhead">Providers</h3>
          <ul className="providers">
            {health.providers.map((provider) => (
              <li key={provider.id}>
                <span className={`dot ${provider.configured ? 'dot-online' : 'dot-stopped'}`} aria-hidden="true" />
                <span className="provider-label">{provider.label}</span>
                <span className="provider-detail">{provider.configured ? 'ready' : provider.detail}</span>
              </li>
            ))}
          </ul>
        </>
      )}

      <h3 className="settings-subhead">
        Log <button type="button" className="link-button" onClick={refreshLogs}>refresh</button>
      </h3>
      <pre className="log">{logs.slice(-80).join('\n') || 'No output yet.'}</pre>
    </div>
  )
}
