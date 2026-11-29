import { useCallback, useEffect, useState } from 'react'

import { addOllamaProfile, type AiConfig, type AiSettingsState } from '../../shared/ai'
import { formatBytes, formatTokens } from '../../shared/format'
import type { OllamaModel, OllamaPullProgress, OllamaStatus } from '../../shared/ipc'
import { errorMessage } from './target'

const REFRESH_MS = 10_000
// Capabilities worth a column; "completion" is every chat model.
const SHOWN_CAPABILITIES = ['tools', 'thinking', 'vision', 'embedding']

interface OllamaModelsProps {
  state: AiSettingsState
  onState: (promise: Promise<AiSettingsState>) => void
  onSaveConfig: (config: AiConfig) => void
}

/** The AI settings' Local models tab: what Ollama has, downloading, deleting and using models. */
export function OllamaModels({ state, onState, onSaveConfig }: OllamaModelsProps) {
  const [status, setStatus] = useState<OllamaStatus | null>(null)
  const [pulls, setPulls] = useState<Record<string, OllamaPullProgress>>({})
  const [name, setName] = useState('')
  const [url, setUrl] = useState(state.ollamaUrl)
  const [message, setMessage] = useState<string | null>(null)

  const refresh = useCallback(() => {
    void window.verdandi.ollama.status().then((next) => {
      setStatus(next)
      setPulls((current) => ({ ...Object.fromEntries(next.pulling.map((pull) => [pull.name, pull])), ...pickFinished(current) }))
    }, (reason: unknown) => setMessage(errorMessage(reason)))
  }, [])

  useEffect(() => {
    refresh()
    const timer = window.setInterval(refresh, REFRESH_MS)
    return () => window.clearInterval(timer)
  }, [refresh])

  useEffect(() => window.verdandi.ollama.onPull((progress) => {
    setPulls((current) => ({ ...current, [progress.name]: progress }))
    if (progress.state === 'done') refresh()
  }), [refresh])

  const act = (action: () => Promise<unknown>) => {
    setMessage(null)
    action().then(refresh, (reason: unknown) => setMessage(errorMessage(reason)))
  }

  const download = () => {
    const model = name.trim()
    if (!model) return
    setName('')
    act(() => window.verdandi.ollama.pull(model))
  }

  const profilesFor = (model: string) => state.config.profiles.filter((profile) => profile.provider === 'ollama' && profile.model === model)
  const remove = (model: OllamaModel) => {
    const using = profilesFor(model.name).length
    const question = `Delete ${model.name} from Ollama? This frees ${formatBytes(model.sizeBytes)}.`
      + (using ? `\n\n${using === 1 ? 'A model profile uses it' : `${using} model profiles use it`}; remove ${using === 1 ? 'it' : 'them'} in the Models tab.` : '')
    if (window.confirm(question)) act(() => window.verdandi.ollama.remove(model.name))
  }

  const models = status?.models ?? []
  const totalBytes = models.reduce((sum, model) => sum + model.sizeBytes, 0)
  const activePulls = Object.values(pulls)

  return (
    <div className="settings-section ollama">
      <p className="lexical-hint">
        Local models run in <a href="https://ollama.com/download" target="_blank" rel="noreferrer noopener">Ollama</a>, which
        downloads, stores and runs them on your graphics card or processor. Nothing you send leaves this computer.
      </p>
      <div className="settings-row">
        <span className={`dot ${status?.reachable ? 'dot-online' : 'dot-stopped'}`} aria-hidden="true" />
        <span className="settings-label">
          {status === null ? 'Checking Ollama…' : status.reachable ? `Ollama ${status.version} is running` : 'Ollama is not running'}
        </span>
        <input value={url} placeholder="http://127.0.0.1:11434" aria-label="Ollama address" onChange={(event) => setUrl(event.target.value)} />
        <button type="button" disabled={url.trim() === state.ollamaUrl} onClick={() => onState(window.verdandi.ollama.setUrl(url))}>Save</button>
      </div>
      {status && !status.reachable && (
        <p className="lexical-hint">
          <a href="https://ollama.com/download" target="_blank" rel="noreferrer noopener">Install Ollama</a> or start it, then{' '}
          <button type="button" className="link-button" onClick={refresh}>check again</button>.
        </p>
      )}
      {message && <p className="lexical-message status-error">{message}</p>}

      {status?.reachable && (
        <>
          <h3 className="settings-subhead">
            Downloaded <span className="lexical-hint">{models.length} {models.length === 1 ? 'model' : 'models'} · {formatBytes(totalBytes)} on disk</span>
          </h3>
          {models.length === 0 ? <p className="lexical-hint">None yet. Download one below.</p> : (
            <table className="settings-table ollama-models">
              <thead>
                <tr><th>Model</th><th>Size</th><th>Parameters</th><th>Compression</th><th>Context</th><th>Can</th><th>Memory</th><th /></tr>
              </thead>
              <tbody>
                {models.map((model) => {
                  const used = profilesFor(model.name).length > 0
                  const capabilities = model.capabilities.filter((capability) => SHOWN_CAPABILITIES.includes(capability))
                  const chat = model.capabilities.length === 0 || model.capabilities.includes('completion')
                  return (
                    <tr key={model.name}>
                      <td title={[model.family, model.format, `updated ${new Date(model.modifiedAt).toLocaleDateString()}`].filter(Boolean).join(' · ')}>
                        {model.name}
                      </td>
                      <td>{formatBytes(model.sizeBytes)}</td>
                      <td>{model.parameterSize ?? '—'}</td>
                      <td>{model.quantization ?? '—'}</td>
                      <td>{model.contextLength ? formatTokens(model.contextLength) : '—'}</td>
                      <td>{capabilities.join(', ') || '—'}</td>
                      <td title={model.loaded ? `${formatBytes(model.loaded.vramBytes)} of ${formatBytes(model.loaded.sizeBytes)} on the GPU` : undefined}>
                        {model.loaded ? (
                          <>
                            {model.loaded.vramBytes >= model.loaded.sizeBytes ? 'GPU' : model.loaded.vramBytes === 0 ? 'CPU' : 'GPU + CPU'}{' '}
                            <button type="button" className="link-button" onClick={() => act(() => window.verdandi.ollama.unload(model.name))}>unload</button>
                          </>
                        ) : '—'}
                      </td>
                      <td className="settings-cell-actions">
                        {chat && (
                          <button type="button" disabled={used} title={used ? 'A model profile uses it (Models tab)' : 'Add it as a model profile and to each task’s routing'}
                            onClick={() => onSaveConfig(addOllamaProfile(state.config, model.name, model.capabilities.includes('tools')))}>
                            {used ? 'In use' : 'Use'}
                          </button>
                        )}
                        <button type="button" onClick={() => remove(model)}>Delete</button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}

          <h3 className="settings-subhead">Download</h3>
          <form className="settings-row" onSubmit={(event) => { event.preventDefault(); download() }}>
            <input value={name} placeholder="Model name, e.g. qwen3:8b" aria-label="Model to download" onChange={(event) => setName(event.target.value)} />
            <button type="submit" disabled={!name.trim()}>Download</button>
            <a href="https://ollama.com/library" target="_blank" rel="noreferrer noopener">Browse models</a>
          </form>
          <p className="lexical-hint">
            The tag picks the size and compression: <code>qwen3:8b</code> is the default 4-bit build, about 5 GB. A model needs
            roughly its size in graphics memory to run fast; bigger ones spill onto the processor and slow down.
          </p>
          {activePulls.map((pull) => (
            <div key={pull.name} className="ollama-pull">
              <span>{pull.name}</span>
              {pull.state === 'running' ? (
                <>
                  <progress value={pull.total ? pull.completed ?? 0 : undefined} max={pull.total ?? undefined} />
                  <span className="lexical-hint">{describePull(pull)}</span>
                  <button type="button" className="link-button" onClick={() => void window.verdandi.ollama.cancelPull(pull.name)}>Cancel</button>
                </>
              ) : (
                <>
                  <span className={`lexical-hint${pull.state === 'error' ? ' status-error' : ''}`}>
                    {pull.state === 'done' ? 'Downloaded' : pull.state === 'cancelled' ? 'Cancelled (downloaded parts are kept for next time)' : pull.error}
                  </span>
                  <button type="button" className="link-button" onClick={() => setPulls((current) => Object.fromEntries(Object.entries(current).filter(([key]) => key !== pull.name)))}>Dismiss</button>
                </>
              )}
            </div>
          ))}
        </>
      )}
    </div>
  )
}

function describePull(pull: OllamaPullProgress): string {
  if (pull.total && pull.completed !== null) {
    return `${formatBytes(pull.completed)} of ${formatBytes(pull.total)} (${Math.floor((pull.completed / pull.total) * 100)}%)`
  }
  return pull.status
}

/** Finished downloads stay listed until dismissed; running ones come from Ollama's status. */
function pickFinished(pulls: Record<string, OllamaPullProgress>): Record<string, OllamaPullProgress> {
  return Object.fromEntries(Object.entries(pulls).filter(([, pull]) => pull.state !== 'running'))
}
