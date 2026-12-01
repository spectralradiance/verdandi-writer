import { useState } from 'react'

import { formatBytes } from '../../shared/format'
import type { GpuStatus } from '../../shared/ipc'
import {
  describeQuant, GPU_FIT_DETAIL, GPU_FIT_LABEL, gpuFit, type HfModel, type HfVariant, SUGGESTED_MODELS,
} from '../../shared/localModels'
import { errorMessage } from './target'

interface DownloadProps {
  gpu: GpuStatus | null
  /** Names Ollama already has or is downloading, in lower case. */
  have: Map<string, 'downloaded' | 'downloading'>
  onDownload: (name: string) => void
}

/** Whether a download of this size runs on the graphics card, as a small badge. */
export function FitBadge({ sizeBytes, gpu }: { sizeBytes: number; gpu: GpuStatus | null }) {
  const fit = gpuFit(sizeBytes, gpu)
  return <span className={`fit-badge fit-${fit}`} title={GPU_FIT_DETAIL[fit]}>{GPU_FIT_LABEL[fit]}</span>
}

function DownloadButton({ name, have, onDownload }: { name: string } & Pick<DownloadProps, 'have' | 'onDownload'>) {
  const state = have.get(name.toLowerCase()) ?? have.get(`${name.toLowerCase()}:latest`)
  return (
    <button type="button" disabled={state !== undefined} onClick={() => onDownload(name)}>
      {state === 'downloaded' ? 'Downloaded' : state === 'downloading' ? 'Downloading…' : 'Download'}
    </button>
  )
}

/** A few models from Ollama's library to start with. */
export function SuggestedModels({ gpu, have, onDownload }: DownloadProps) {
  return (
    <table className="settings-table model-list">
      <tbody>
        {SUGGESTED_MODELS.map((model) => (
          <tr key={model.name}>
            <td><a href={`https://ollama.com/library/${model.name}`} target="_blank" rel="noreferrer noopener">{model.name}</a></td>
            <td>{formatBytes(model.sizeBytes)}</td>
            <td><FitBadge sizeBytes={model.sizeBytes} gpu={gpu} /></td>
            <td className="lexical-hint">{model.note}</td>
            <td className="settings-cell-actions"><DownloadButton name={model.name} have={have} onDownload={onDownload} /></td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 })

/** Search Hugging Face for GGUF builds and download one of their compression levels through Ollama. */
export function HuggingFaceSearch({ gpu, have, onDownload }: DownloadProps) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<HfModel[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const [variants, setVariants] = useState<Record<string, HfVariant[] | 'loading' | { error: string }>>({})
  const [message, setMessage] = useState<string | null>(null)

  const search = () => {
    const words = query.trim()
    if (!words) return
    setSearching(true)
    setMessage(null)
    setOpen(null)
    window.verdandi.ollama.searchHf(words).then(setResults, (reason: unknown) => setMessage(errorMessage(reason))).finally(() => setSearching(false))
  }

  const toggle = (repo: string) => {
    if (open === repo) return setOpen(null)
    setOpen(repo)
    if (variants[repo] && !('error' in (variants[repo] as object))) return
    setVariants((current) => ({ ...current, [repo]: 'loading' }))
    window.verdandi.ollama.hfVariants(repo).then(
      (list) => setVariants((current) => ({ ...current, [repo]: list })),
      (reason: unknown) => setVariants((current) => ({ ...current, [repo]: { error: errorMessage(reason) } })),
    )
  }

  return (
    <>
      <form className="settings-row" onSubmit={(event) => { event.preventDefault(); search() }}>
        <input value={query} placeholder="Search Hugging Face, e.g. mistral small" aria-label="Search Hugging Face for models"
          onChange={(event) => setQuery(event.target.value)} />
        <button type="submit" disabled={!query.trim() || searching}>{searching ? 'Searching…' : 'Search'}</button>
      </form>
      {message && <p className="lexical-message status-error">{message}</p>}
      {results && results.length === 0 && <p className="lexical-hint">No GGUF models match. Try fewer or different words.</p>}
      {results && results.length > 0 && (
        <ul className="hf-results">
          {results.map((model) => {
            const list = variants[model.id]
            return (
              <li key={model.id}>
                <div className="hf-result-head">
                  <button type="button" className="link-button" aria-expanded={open === model.id} onClick={() => toggle(model.id)}
                    disabled={model.gated} title={model.gated ? undefined : 'Show its sizes and compression levels'}>
                    {open === model.id ? '▾' : '▸'} {model.id}
                  </button>
                  <span className="lexical-hint">
                    {compact.format(model.downloads)} {model.downloads === 1 ? 'download' : 'downloads'} · {compact.format(model.likes)} {model.likes === 1 ? 'like' : 'likes'}
                    {model.task && ` · ${model.task}`}
                    {model.gated && ' · needs a Hugging Face sign-in, which Ollama can’t do'}
                  </span>
                  <a href={`https://huggingface.co/${model.id}`} target="_blank" rel="noreferrer noopener">page</a>
                </div>
                {open === model.id && (
                  list === 'loading' || list === undefined ? <p className="lexical-hint">Loading sizes…</p>
                    : 'error' in list ? <p className="lexical-message status-error">{list.error}</p>
                      : list.length === 0 ? <p className="lexical-hint">No GGUF files Ollama can use in this repository.</p>
                        : (
                          <table className="settings-table model-list">
                            <tbody>
                              {list.map((variant) => (
                                <tr key={variant.quant}>
                                  <td><code>{variant.quant}</code></td>
                                  <td className="lexical-hint">{describeQuant(variant.quant)}</td>
                                  <td>{formatBytes(variant.sizeBytes)}</td>
                                  <td><FitBadge sizeBytes={variant.sizeBytes} gpu={gpu} /></td>
                                  <td className="settings-cell-actions">
                                    {variant.ollamaName
                                      ? <DownloadButton name={variant.ollamaName} have={have} onDownload={onDownload} />
                                      : <span className="lexical-hint" title="Ollama loads single-file builds only">split into {variant.parts} parts</span>}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        )
                )}
              </li>
            )
          })}
        </ul>
      )}
    </>
  )
}
