import { Sparkles } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'

import { describeGpu, formatMegabytes } from '../../shared/format'
import type { AiServiceState, AiServiceStatus } from '../../shared/ipc'
import { errorMessage } from './target'

export const AI_STATE_LABEL: Record<AiServiceState, string> = {
  online: 'AI on',
  stopped: 'AI off',
}

/** Whether the AI is on, by the AI panel's model: an icon with a dot (in words in its tooltip), and a way to its settings page. */
export function AiStatusButton({ status, onOpen }: { status: AiServiceStatus | null; onOpen: () => void }) {
  const state = status?.state ?? 'online'
  const ollama = status?.health?.providers.find((provider) => provider.id === 'ollama')
  const note = state !== 'online' ? status?.error ?? '' : !ollama ? '' : ollama.configured ? 'Ollama running' : 'cloud only (Ollama not running)'
  return (
    <button type="button" className="icon-button ai-chat-option ai-server-button" onClick={onOpen} aria-label={AI_STATE_LABEL[state]}
      title={`${AI_STATE_LABEL[state]}${note ? ` · ${note}` : ''} · Click for GPU, provider and log details`}>
      <Sparkles size={16} aria-hidden="true" />
      <span className={`dot dot-${state}`} aria-hidden="true" />
    </button>
  )
}

/** The AI settings' Status page: on or off, the GPU, the providers and the log. */
export function AiStatusSettings({ status }: { status: AiServiceStatus | null }) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [logs, setLogs] = useState<string[]>([])
  const state = status?.state ?? 'online'
  const health = status?.health

  const refreshLogs = useCallback(() => {
    void window.verdandi.aiService.getLogs().then(setLogs)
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
        <strong>{AI_STATE_LABEL[state]}</strong>
        <span className="ai-server-actions">
          {state === 'stopped' ? (
            <button type="button" onClick={() => act(() => window.verdandi.aiService.start())} disabled={busy}>Turn on</button>
          ) : (
            <button type="button" onClick={() => act(() => window.verdandi.aiService.stop())} disabled={busy}
              title="Stops anything running; AI features are unavailable until it is turned on, or Verdandi is started again">Turn off</button>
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
      <pre className="log">{logs.slice(-80).join('\n') || 'Nothing yet.'}</pre>
    </div>
  )
}
