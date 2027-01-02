import type { ModelChoice, Provider } from '@norn-apps/ai-core'
import type { Option } from '@norn-apps/ai-core/models'

import { type AiProfile, type AiProviderId, PROVIDERS, type SecretName } from '../shared/ai'
import type { ProviderStatus } from '../shared/ipc'

/** Verdandi's providers as the shared core (@norn-apps/ai-core) names them, and as provenance shows them. */
const KNOWN_AS: Record<AiProviderId, { core: Provider; label: string }> = {
  anthropic: { core: 'anthropic', label: 'Anthropic (Claude)' },
  openai: { core: 'openai', label: 'OpenAI' },
  gemini: { core: 'gemini', label: 'Google Gemini' },
  openai_compat: { core: 'compatible', label: 'OpenAI-compatible' },
  ollama: { core: 'ollama', label: 'Ollama' },
}

const DEFAULT_CLAUDE = 'claude-opus-5'
const OLLAMA_CACHE_MS = 5_000

export const providerLabel = (id: AiProviderId): string => KNOWN_AS[id].label

interface ProviderDependencies {
  /** Keys saved in the app, decrypted (SecretStore.env). */
  keys: () => Partial<Record<string, string>>
  /** Keys and addresses already in the environment the app started from; the app's own settings go first. */
  env: Record<string, string | undefined>
  compatBaseUrl: () => string
  ollamaUrl: () => string
  fetcher?: typeof fetch
}

/** Which providers can be used now, and a model profile as the core asks for it. */
export class AiProviders {
  private readonly deps: ProviderDependencies
  private ollama: { at: number; url: string; running: Promise<boolean> } | null = null

  constructor(deps: ProviderDependencies) {
    this.deps = deps
  }

  private key(provider: AiProviderId): string | undefined {
    const name = PROVIDERS.find((item) => item.id === provider)?.keyName as SecretName | null | undefined
    if (!name) return undefined
    return this.deps.keys()[name] || this.deps.env[name] || (provider === 'gemini' ? this.deps.env.GOOGLE_API_KEY : undefined) || undefined
  }

  private address(provider: AiProviderId): string | undefined {
    const { env } = this.deps
    switch (provider) {
      case 'anthropic': return env.ANTHROPIC_BASE_URL || undefined
      case 'openai': return env.OPENAI_BASE_URL || undefined
      case 'gemini': return env.GEMINI_BASE_URL ? `${env.GEMINI_BASE_URL.replace(/\/+$/, '')}/v1beta/openai` : undefined
      case 'openai_compat': return this.deps.compatBaseUrl() || env.VERDANDI_COMPAT_BASE_URL || undefined
      case 'ollama': return this.deps.ollamaUrl()
    }
  }

  /** Whether Ollama answers; asked at most every few seconds. */
  private ollamaRunning(): Promise<boolean> {
    const url = this.deps.ollamaUrl()
    if (!this.ollama || this.ollama.url !== url || Date.now() - this.ollama.at > OLLAMA_CACHE_MS) {
      const ask = this.deps.fetcher ?? fetch
      const running = ask(`${url.replace(/\/+$/, '')}/api/version`, { signal: AbortSignal.timeout(2_000) }).then((response) => response.ok, () => false)
      this.ollama = { at: Date.now(), url, running }
    }
    return this.ollama.running
  }

  /** Why the provider can't be used now, or null when it can. */
  private async missing(provider: AiProviderId, address = this.address(provider)): Promise<string | null> {
    if (provider === 'ollama') return (await this.ollamaRunning()) ? null : `Ollama is not running at ${this.deps.ollamaUrl()}`
    if (provider === 'openai_compat') return address ? null : 'no base URL'
    return this.key(provider) ? null : 'no API key'
  }

  statuses(): Promise<ProviderStatus[]> {
    return Promise.all(PROVIDERS.map(async ({ id, kind }) => {
      const detail = await this.missing(id)
      return { id, label: providerLabel(id), kind, configured: detail === null, detail }
    }))
  }

  /** The profile as the core asks for it, with its key, or with why it can't be used. */
  async option(profile: AiProfile): Promise<Option> {
    const { provider, params } = profile
    const baseUrl = (provider === 'openai' || provider === 'openai_compat' ? params.base_url : undefined) || this.address(provider)
    const model = profile.model || (provider === 'anthropic' ? DEFAULT_CLAUDE : '')
    const choice: ModelChoice = {
      id: profile.id,
      provider: KNOWN_AS[provider].core,
      model,
      name: profile.label,
      ...(baseUrl ? { baseUrl } : {}),
      ...(provider === 'anthropic' && params.effort ? { effort: params.effort } : {}),
      ...(provider === 'anthropic' && params.fallbacks === false ? { fallbacks: false } : {}),
      ...(provider === 'ollama' ? { think: Boolean(params.think), ...(params.num_ctx ? { contextSize: Number(params.num_ctx) } : {}) } : {}),
    }
    const missing = (await this.missing(provider, baseUrl)) ?? (model ? null : 'no model name')
    return { choice, key: this.key(provider), ...(missing ? { missing } : {}) }
  }
}
