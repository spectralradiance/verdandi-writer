import { type HfModel, type HfTreeEntry, type HfVariant, validRepoId, variantsFromTree } from '../shared/localModels'

/**
 * Searches Hugging Face for GGUF models and lists a repository's compression levels with
 * their sizes, through its public API (https://huggingface.co/docs/hub/api). No account or
 * key is needed. Ollama downloads the chosen file itself, by an hf.co/ name.
 */

type Fetch = typeof fetch

const API = 'https://huggingface.co/api'

interface SearchEntry {
  id: string
  downloads?: number
  likes?: number
  lastModified?: string
  gated?: boolean | string
  pipeline_tag?: string
}

export class HuggingFaceClient {
  private readonly fetcher: Fetch

  constructor(fetcher: Fetch = fetch) {
    this.fetcher = fetcher
  }

  private async get<T>(url: string): Promise<T> {
    const response = await this.fetcher(url, { signal: AbortSignal.timeout(15_000), headers: { Accept: 'application/json' } })
    if (!response.ok) {
      let message = response.statusText
      try {
        message = ((await response.json()) as { error?: string }).error ?? message
      } catch {
        // not JSON
      }
      throw new Error(`Hugging Face: ${message || `HTTP ${response.status}`}`)
    }
    return (await response.json()) as T
  }

  /** GGUF repositories matching the words, most downloaded first. */
  async search(query: string, limit = 20): Promise<HfModel[]> {
    const words = query.trim().slice(0, 100)
    if (!words) return []
    const params = new URLSearchParams({ search: words, filter: 'gguf', sort: 'downloads', direction: '-1', limit: String(limit) })
    for (const field of ['downloads', 'likes', 'lastModified', 'gated', 'pipeline_tag']) params.append('expand[]', field)
    const entries = await this.get<SearchEntry[]>(`${API}/models?${params}`)
    return entries.map((entry) => ({
      id: entry.id,
      downloads: entry.downloads ?? 0,
      likes: entry.likes ?? 0,
      lastModified: entry.lastModified ?? null,
      gated: Boolean(entry.gated),
      task: entry.pipeline_tag ?? null,
    }))
  }

  /** The repository's compression levels, smallest first. */
  async variants(repo: string): Promise<HfVariant[]> {
    if (!validRepoId(repo)) throw new Error(`“${repo}” isn't a Hugging Face model id.`)
    const entries = await this.get<HfTreeEntry[]>(`${API}/models/${repo}/tree/main?recursive=true`)
    return variantsFromTree(repo, entries)
  }
}
