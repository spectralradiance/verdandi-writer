import { useEffect, useRef, useState } from 'react'

import {
  AI_TASKS, type AiConfig, type AiEvent, type AiProfile, type AiProviderId, type AiSettingsState, type AiTask, PROVIDERS, type SecretName,
} from '../../shared/ai'
import type { ProviderStatus, SidecarStatus } from '../../shared/ipc'
import { AiServerSettings } from './AiServer'
import { errorMessage } from './target'
import { ArrowDown, ArrowUp, X } from 'lucide-react'
import { OllamaModels } from './OllamaModels'

/** The AI pages of the Settings dialog. */
export const AI_PAGES = [
  { id: 'ai-server', label: 'AI server' },
  { id: 'ai-keys', label: 'Keys' },
  { id: 'ai-local', label: 'Local models' },
  { id: 'ai-profiles', label: 'Models' },
  { id: 'ai-routing', label: 'Routing' },
  { id: 'ai-prompts', label: 'Prompts' },
] as const

export type AiPage = (typeof AI_PAGES)[number]['id']

const KEY_LABELS: Record<SecretName, string> = {
  ANTHROPIC_API_KEY: 'Anthropic (Claude)',
  OPENAI_API_KEY: 'OpenAI',
  GEMINI_API_KEY: 'Google Gemini',
  VERDANDI_COMPAT_API_KEY: 'OpenAI-compatible host (optional)',
}

const EFFORTS = ['', 'low', 'medium', 'high', 'xhigh', 'max']

interface AiSettingsPageProps {
  status: SidecarStatus | null
  page: AiPage
}

/** One AI page of the Settings dialog: server, keys, local models, model profiles, routing or prompts. */
export function AiSettingsPage({ status, page: tab }: AiSettingsPageProps) {
  const providers = status?.health?.providers ?? []
  const [state, setState] = useState<AiSettingsState | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    void window.verdandi.ai.settings().then(setState)
  }, [])

  const guard = (promise: Promise<AiSettingsState>) => {
    setError(null)
    promise.then(setState, (reason: unknown) => setError(errorMessage(reason)))
  }
  const saveConfig = (config: AiConfig) => guard(window.verdandi.ai.saveConfig(config))

  return (
    <>
        {error && <p className="lexical-message status-error">{error}</p>}
        {tab === 'ai-server' && <AiServerSettings status={status} />}
        {!state && tab !== 'ai-server' && <p className="lexical-message">Loading…</p>}
        {state && tab === 'ai-keys' && <KeysTab state={state} onChange={guard} />}
        {state && tab === 'ai-local' && <OllamaModels state={state} onState={guard} onSaveConfig={saveConfig} gpu={status?.health?.gpu ?? null} />}
        {state && tab === 'ai-profiles' && <ProfilesTab config={state.config} providers={providers} onSave={saveConfig} />}
        {state && tab === 'ai-routing' && <RoutingTab config={state.config} onSave={saveConfig} />}
        {state && tab === 'ai-prompts' && (
          <div className="settings-section">
            <p>Each AI task uses an editable Markdown template: the system prompt, a line <code>=== user ===</code>, then the message, with <code>{'{{placeholders}}'}</code> filled in. Delete a file to restore its default.</p>
            <p className="lexical-hint">{state.promptsDir}</p>
            <button type="button" onClick={() => void window.verdandi.ai.openPrompts()}>Open prompts folder</button>
          </div>
        )}
    </>
  )
}

function KeysTab({ state, onChange }: { state: AiSettingsState; onChange: (promise: Promise<AiSettingsState>) => void }) {
  const [drafts, setDrafts] = useState<Partial<Record<SecretName, string>>>({})
  const [baseUrl, setBaseUrl] = useState(state.compatBaseUrl)
  return (
    <div className="settings-section">
      {!state.encryptionAvailable && (
        <p className="lexical-message status-error">This system cannot encrypt secrets, so keys cannot be stored.</p>
      )}
      <p className="lexical-hint">Keys are encrypted with Windows (DPAPI) and only passed to the AI server on this computer. Saving restarts the AI server.</p>
      {state.keys.map((key) => (
        <div key={key.name} className="settings-row">
          <span className="settings-label">{KEY_LABELS[key.name]}</span>
          <input
            type="password"
            autoComplete="off"
            placeholder={key.set ? 'Saved — type to replace' : key.unreadable ? 'Saved key cannot be read — paste it again' : 'Paste API key'}
            value={drafts[key.name] ?? ''}
            onChange={(event) => setDrafts((current) => ({ ...current, [key.name]: event.target.value }))}
          />
          <button type="button" disabled={!drafts[key.name]?.trim()} onClick={() => {
            onChange(window.verdandi.ai.setKey(key.name, drafts[key.name] ?? ''))
            setDrafts((current) => ({ ...current, [key.name]: '' }))
          }}>Save</button>
          <button type="button" disabled={!key.set && !key.unreadable} onClick={() => onChange(window.verdandi.ai.setKey(key.name, null))}>Clear</button>
          <span className={`dot ${key.set ? 'dot-online' : key.unreadable ? 'dot-error' : 'dot-stopped'}`}
            title={key.set ? 'Saved' : key.unreadable ? 'A key is saved but this profile cannot decrypt it (it was encrypted under another user, machine or app profile). Paste it again.' : 'Not set'} />
        </div>
      ))}
      <div className="settings-row">
        <span className="settings-label">OpenAI-compatible base URL</span>
        <input value={baseUrl} placeholder="https://host.example/v1 or http://localhost:1234/v1" onChange={(event) => setBaseUrl(event.target.value)} />
        <button type="button" disabled={baseUrl === state.compatBaseUrl} onClick={() => onChange(window.verdandi.ai.setCompatBaseUrl(baseUrl))}>Save</button>
      </div>
    </div>
  )
}

function ProfilesTab({ config, providers, onSave }: { config: AiConfig; providers: ProviderStatus[]; onSave: (config: AiConfig) => void }) {
  const update = (index: number, patch: Partial<AiProfile>) => {
    onSave({ ...config, profiles: config.profiles.map((profile, i) => (i === index ? { ...profile, ...patch } : profile)) })
  }
  const add = () => {
    const id = `profile-${Date.now().toString(36)}`
    onSave({ ...config, profiles: [...config.profiles, { id, label: 'New model', provider: 'anthropic', model: '', params: {} }] })
  }
  const remove = (id: string) => {
    const routing = Object.fromEntries(Object.entries(config.routing).map(([task, ids]) => [task, ids.filter((item) => item !== id)])) as AiConfig['routing']
    onSave({ ...config, profiles: config.profiles.filter((profile) => profile.id !== id), routing })
  }
  const status = (provider: AiProviderId) => providers.find((item) => item.id === provider)

  return (
    <div className="settings-section">
      <p className="lexical-hint">A model profile is a provider plus a model id. Features never name a vendor; routing picks profiles per task.</p>
      <table className="settings-table">
        <thead>
          <tr><th>Name</th><th>Provider</th><th>Model id</th><th>Effort / thinking</th><th /></tr>
        </thead>
        <tbody>
          {config.profiles.map((profile, index) => {
            const health = status(profile.provider)
            return (
              <tr key={profile.id}>
                <td><DeferredInput value={profile.label} onCommit={(label) => update(index, { label })} /></td>
                <td>
                  <select value={profile.provider} onChange={(event) => update(index, { provider: event.target.value as AiProviderId })}>
                    {PROVIDERS.map((provider) => <option key={provider.id} value={provider.id}>{provider.label}</option>)}
                  </select>
                  {health && !health.configured && <div className="lexical-hint">{health.detail}</div>}
                </td>
                <td><DeferredInput value={profile.model} placeholder="required" onCommit={(model) => update(index, { model })} /></td>
                <td>
                  {profile.provider === 'anthropic' ? (
                    <select value={profile.params.effort ?? ''} onChange={(event) => update(index, { params: { ...profile.params, effort: event.target.value || undefined } })}>
                      {EFFORTS.map((effort) => <option key={effort} value={effort}>{effort || 'default'}</option>)}
                    </select>
                  ) : profile.provider === 'ollama' ? (
                    <select value={profile.params.think ? 'on' : ''} title="Let a thinking model reason before it answers: better on hard questions, slower"
                      onChange={(event) => update(index, { params: { ...profile.params, think: event.target.value === 'on' || undefined } })}>
                      <option value="">no thinking</option>
                      <option value="on">thinking</option>
                    </select>
                  ) : '—'}
                </td>
                <td className="settings-cell-actions">
                  <TestButton profileId={profile.id} />
                  <button type="button" className="icon-button" title="Remove profile" onClick={() => remove(profile.id)}><X size={14} aria-hidden="true" /></button>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <button type="button" onClick={add}>Add model</button>
    </div>
  )
}

/** A text input that saves on blur or Enter rather than on every keystroke. */
function DeferredInput({ value, placeholder, onCommit }: { value: string; placeholder?: string; onCommit: (value: string) => void }) {
  const [text, setText] = useState(value)
  const [shown, setShown] = useState(value)
  if (value !== shown) {
    setShown(value)
    setText(value)
  }
  const commit = () => {
    if (text.trim() !== value) onCommit(text.trim())
  }
  return (
    <input value={text} placeholder={placeholder} onChange={(event) => setText(event.target.value)} onBlur={commit}
      onKeyDown={(event) => { if (event.key === 'Enter') commit() }} />
  )
}

function TestButton({ profileId }: { profileId: string }) {
  const [result, setResult] = useState<string | null>(null)
  const runId = useRef<string | null>(null)
  const text = useRef('')

  useEffect(() => window.verdandi.ai.onEvent((id, event: AiEvent) => {
    if (id !== runId.current) return
    if (event.type === 'text') text.current += event.text
    if (event.type === 'start') text.current = `${event.provider_label} · ${event.model}: `
    if (event.type === 'done') setResult(`✓ ${text.current.trim().slice(0, 60) || 'replied'}`)
    if (event.type === 'error') setResult(`✗ ${event.message}`)
  }), [])

  const test = () => {
    setResult('…')
    text.current = ''
    window.verdandi.ai.run({ task: 'test', variables: {}, profileId, profileOnly: true, maxTokens: 16 }).then(
      (id) => { runId.current = id },
      (reason: unknown) => setResult(`✗ ${errorMessage(reason)}`),
    )
  }
  return (
    <span className="test-button">
      <button type="button" onClick={test}>Test</button>
      {result && <span className="lexical-hint" title={result}>{result}</span>}
    </span>
  )
}

function RoutingTab({ config, onSave }: { config: AiConfig; onSave: (config: AiConfig) => void }) {
  const byId = new Map(config.profiles.map((profile) => [profile.id, profile]))
  const tasks: { id: AiTask | 'default'; label: string; description: string }[] = [
    ...AI_TASKS,
    { id: 'default', label: 'Other', description: 'Anything without its own order, and connection tests' },
  ]
  const setOrder = (task: AiTask | 'default', ids: string[]) => onSave({ ...config, routing: { ...config.routing, [task]: ids } })

  return (
    <div className="settings-section">
      <p className="lexical-hint">
        Each task tries these models in order, skipping any that are not set up and falling back when one fails before writing anything.
      </p>
      {tasks.map((task) => {
        const order = config.routing[task.id] ?? []
        const unused = config.profiles.filter((profile) => !order.includes(profile.id))
        return (
          <div key={task.id} className="routing-task">
            <h3>{task.label} <span className="lexical-hint">{task.description}</span></h3>
            <ol className="routing-list">
              {order.map((id, index) => (
                <li key={id}>
                  <span>{byId.get(id)?.label ?? id}</span>
                  <button type="button" className="icon-button" disabled={index === 0} title="Earlier"
                    onClick={() => setOrder(task.id, swap(order, index, index - 1))}><ArrowUp size={14} aria-hidden="true" /></button>
                  <button type="button" className="icon-button" disabled={index === order.length - 1} title="Later"
                    onClick={() => setOrder(task.id, swap(order, index, index + 1))}><ArrowDown size={14} aria-hidden="true" /></button>
                  <button type="button" className="icon-button" title="Remove from this task"
                    onClick={() => setOrder(task.id, order.filter((item) => item !== id))}><X size={14} aria-hidden="true" /></button>
                </li>
              ))}
            </ol>
            {unused.length > 0 && (
              <select value="" onChange={(event) => event.target.value && setOrder(task.id, [...order, event.target.value])}>
                <option value="">Add a model…</option>
                {unused.map((profile) => <option key={profile.id} value={profile.id}>{profile.label}</option>)}
              </select>
            )}
          </div>
        )
      })}
    </div>
  )
}

function swap(list: string[], from: number, to: number): string[] {
  const next = [...list]
  ;[next[from], next[to]] = [next[to], next[from]]
  return next
}
