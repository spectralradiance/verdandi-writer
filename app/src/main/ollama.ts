import type { OllamaModel, OllamaPullProgress, OllamaStatus } from '../shared/ipc'

/**
 * Manages Ollama's models through its HTTP API (https://github.com/ollama/ollama/blob/main/docs/api.md):
 * what is on disk and in memory, downloads with progress, deleting and unloading.
 * Chatting goes through the AI server (sidecar/verdandi_ai/providers/ollama.py).
 * Nothing here needs Python, so it can move to a shared package for web and mobile.
 */

type Fetch = typeof fetch

interface TagsResponse {
  models?: {
    name: string
    size: number
    modified_at: string
    details?: { family?: string; parameter_size?: string; quantization_level?: string; format?: string }
  }[]
}

interface PsResponse {
  models?: { name: string; size: number; size_vram: number; expires_at?: string }[]
}

interface ShowResponse {
  capabilities?: string[]
  model_info?: Record<string, unknown>
}

/** A model name as Ollama accepts it: registry/namespace/model:tag, nothing else. */
export function validModelName(name: string): boolean {
  return /^[a-z0-9][a-z0-9._\-/]*(:[a-z0-9._-]+)?$/i.test(name) && !name.includes('..') && name.length <= 200
}

export function contextLength(info: Record<string, unknown> | undefined): number | null {
  for (const [key, value] of Object.entries(info ?? {})) {
    if (key.endsWith('.context_length') && typeof value === 'number') return value
  }
  return null
}

export class OllamaClient {
  private readonly pulls = new Map<string, { controller: AbortController; progress: OllamaPullProgress }>()
  private readonly url: () => string
  private readonly onProgress: (progress: OllamaPullProgress) => void
  private readonly fetcher: Fetch

  constructor(url: () => string, onProgress: (progress: OllamaPullProgress) => void, fetcher: Fetch = fetch) {
    this.url = url
    this.onProgress = onProgress
    this.fetcher = fetcher
  }

  private async call<T>(path: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<T> {
    const response = await this.fetcher(`${this.url().replace(/\/+$/, '')}${path}`, {
      ...init,
      headers: init.body ? { 'Content-Type': 'application/json' } : undefined,
      signal: init.signal ?? AbortSignal.timeout(init.timeoutMs ?? 10_000),
    })
    if (!response.ok) {
      const text = await response.text()
      let message = text
      try {
        message = (JSON.parse(text) as { error?: string }).error ?? text
      } catch {
        // not JSON
      }
      throw new Error(`Ollama: ${message || response.statusText}`)
    }
    const text = await response.text()
    return (text ? JSON.parse(text) : {}) as T
  }

  async status(): Promise<OllamaStatus> {
    const base: OllamaStatus = { url: this.url(), reachable: false, version: null, error: null, models: [], pulling: this.pulling() }
    let version: string
    try {
      version = (await this.call<{ version: string }>('/api/version', { timeoutMs: 2_000 })).version
    } catch (error) {
      return { ...base, error: error instanceof Error ? error.message : String(error) }
    }
    const [tags, ps] = await Promise.all([
      this.call<TagsResponse>('/api/tags'),
      this.call<PsResponse>('/api/ps').catch((): PsResponse => ({})),
    ])
    const loaded = new Map((ps.models ?? []).map((model) => [model.name, model]))
    const models = await Promise.all((tags.models ?? []).map(async (model): Promise<OllamaModel> => {
      const show = await this.call<ShowResponse>('/api/show', { method: 'POST', body: JSON.stringify({ model: model.name }) })
        .catch((): ShowResponse => ({}))
      const running = loaded.get(model.name)
      return {
        name: model.name,
        sizeBytes: model.size,
        modifiedAt: model.modified_at,
        family: model.details?.family ?? null,
        parameterSize: model.details?.parameter_size || null,
        quantization: model.details?.quantization_level || null,
        format: model.details?.format ?? null,
        contextLength: contextLength(show.model_info),
        capabilities: show.capabilities ?? [],
        loaded: running ? { vramBytes: running.size_vram, sizeBytes: running.size, expiresAt: running.expires_at ?? null } : null,
      }
    }))
    models.sort((a, b) => a.name.localeCompare(b.name))
    return { ...base, reachable: true, version, models }
  }

  pulling(): OllamaPullProgress[] {
    return [...this.pulls.values()].map((pull) => pull.progress)
  }

  /** Starts a download and reports progress until it ends; a second call for the same model is ignored. */
  pull(name: string): void {
    if (!validModelName(name)) throw new Error(`“${name}” isn't a model name Ollama accepts.`)
    if (this.pulls.has(name)) return
    const controller = new AbortController()
    const entry = { controller, progress: { name, status: 'starting', completed: null, total: null, state: 'running' } as OllamaPullProgress }
    this.pulls.set(name, entry)
    const report = (patch: Partial<OllamaPullProgress>) => {
      entry.progress = { ...entry.progress, ...patch }
      this.onProgress(entry.progress)
    }
    report({})
    // Off the running list before the last report, so a status fetched in response doesn't show it running.
    const end = (patch: Partial<OllamaPullProgress>) => {
      this.pulls.delete(name)
      report(patch)
    }
    void this.streamPull(name, controller.signal, report).then(
      () => end({ state: 'done', status: 'success' }),
      (error: unknown) => end(controller.signal.aborted
        ? { state: 'cancelled', status: 'cancelled' }
        : { state: 'error', error: error instanceof Error ? error.message : String(error) }),
    )
  }

  cancelPull(name: string): void {
    this.pulls.get(name)?.controller.abort()
  }

  private async streamPull(name: string, signal: AbortSignal, report: (patch: Partial<OllamaPullProgress>) => void): Promise<void> {
    const response = await this.fetcher(`${this.url().replace(/\/+$/, '')}/api/pull`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: name, stream: true }),
      signal,
    })
    if (!response.ok || !response.body) throw new Error(`Ollama: ${(await response.text()) || response.statusText}`)
    const decoder = new TextDecoder()
    let buffer = ''
    let lastReport = 0
    let lastStatus: string | undefined
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      buffer += decoder.decode(chunk, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const line of lines) {
        if (!line.trim()) continue
        const event = JSON.parse(line) as { status?: string; completed?: number; total?: number; error?: string }
        if (event.error) throw new Error(event.error)
        // Ollama sends many progress lines a second for each file; a few a second are plenty
        // for a progress bar, but a new step or file is always shown.
        const now = Date.now()
        if (event.status !== lastStatus || now - lastReport > 250) {
          lastReport = now
          lastStatus = event.status
          report({ status: event.status ?? '', completed: event.completed ?? null, total: event.total ?? null })
        }
      }
    }
  }

  async remove(name: string): Promise<void> {
    if (!validModelName(name)) throw new Error(`“${name}” isn't a model name Ollama accepts.`)
    await this.call('/api/delete', { method: 'DELETE', body: JSON.stringify({ model: name }) })
  }

  async unload(name: string): Promise<void> {
    if (!validModelName(name)) throw new Error(`“${name}” isn't a model name Ollama accepts.`)
    await this.call('/api/generate', { method: 'POST', body: JSON.stringify({ model: name, keep_alive: 0 }), timeoutMs: 30_000 })
  }
}
