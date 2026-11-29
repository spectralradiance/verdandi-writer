import { describe, expect, it } from 'vitest'

import { addOllamaProfile, DEFAULT_AI_CONFIG, normalizeAiConfig } from '../shared/ai'
import type { OllamaPullProgress } from '../shared/ipc'
import { contextLength, OllamaClient, validModelName } from './ollama'

type Handler = (path: string, body: unknown) => Response | Promise<Response>

function fakeFetch(handler: Handler): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(input)).pathname
    return handler(path, init?.body ? JSON.parse(String(init.body)) : undefined)
  }) as typeof fetch
}

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status })

describe('OllamaClient', () => {
  it('lists models with size, compression, context, abilities and memory use', async () => {
    const client = new OllamaClient(() => 'http://ollama.test/', () => {}, fakeFetch((path, body) => {
      if (path === '/api/version') return json({ version: '0.40.16' })
      if (path === '/api/tags') {
        return json({ models: [
          { name: 'qwen3:8b', size: 5_200_000_000, modified_at: '2026-11-01T00:00:00Z', details: { family: 'qwen3', parameter_size: '8.2B', quantization_level: 'Q4_K_M', format: 'gguf' } },
          { name: 'all-minilm:latest', size: 45_000_000, modified_at: '2026-11-02T00:00:00Z', details: {} },
        ] })
      }
      if (path === '/api/ps') return json({ models: [{ name: 'qwen3:8b', size: 6_000_000_000, size_vram: 6_000_000_000, expires_at: '2026-11-28T18:00:00Z' }] })
      if (path === '/api/show') {
        return (body as { model: string }).model === 'qwen3:8b'
          ? json({ capabilities: ['completion', 'tools', 'thinking'], model_info: { 'qwen3.context_length': 40960 } })
          : json({ capabilities: ['embedding'], model_info: { 'bert.context_length': 512 } })
      }
      return json({ error: 'not found' }, 404)
    }))
    const status = await client.status()
    expect(status).toMatchObject({ reachable: true, version: '0.40.16', url: 'http://ollama.test/' })
    expect(status.models.map((model) => model.name)).toEqual(['all-minilm:latest', 'qwen3:8b'])
    expect(status.models[1]).toEqual({
      name: 'qwen3:8b', sizeBytes: 5_200_000_000, modifiedAt: '2026-11-01T00:00:00Z', family: 'qwen3', parameterSize: '8.2B',
      quantization: 'Q4_K_M', format: 'gguf', contextLength: 40960, capabilities: ['completion', 'tools', 'thinking'],
      loaded: { vramBytes: 6_000_000_000, sizeBytes: 6_000_000_000, expiresAt: '2026-11-28T18:00:00Z' },
    })
    expect(status.models[0]).toMatchObject({ quantization: null, contextLength: 512, capabilities: ['embedding'], loaded: null })
  })

  it('says why when Ollama is not running', async () => {
    const client = new OllamaClient(() => 'http://ollama.test', () => {}, (async () => { throw new TypeError('fetch failed') }) as typeof fetch)
    expect(await client.status()).toMatchObject({ reachable: false, error: 'fetch failed', models: [] })
  })

  it('reports download progress and how it ended', async () => {
    const lines = [{ status: 'pulling manifest' }, { status: 'pulling abc', completed: 50, total: 100 }, { status: 'verifying sha256 digest' }, { status: 'success' }]
    const events: OllamaPullProgress[] = []
    let finish: () => void = () => {}
    const finished = new Promise<void>((resolve) => { finish = resolve })
    const client = new OllamaClient(() => 'http://ollama.test', (progress) => {
      events.push(progress)
      if (progress.state !== 'running') finish()
    }, fakeFetch(() => new Response(lines.map((line) => JSON.stringify(line)).join('\n') + '\n')))
    client.pull('qwen3:8b')
    expect(client.pulling().map((pull) => pull.name)).toEqual(['qwen3:8b'])
    await finished
    expect(events.at(-1)?.state).toBe('done')
    expect(events.some((event) => event.completed === 50 && event.total === 100)).toBe(true)
    expect(client.pulling()).toEqual([])
  })

  it('reports a failed download', async () => {
    const done = new Promise<OllamaPullProgress>((resolve) => {
      const client = new OllamaClient(() => 'http://ollama.test', (progress) => { if (progress.state !== 'running') resolve(progress) },
        fakeFetch(() => new Response(JSON.stringify({ error: 'pull model manifest: file does not exist' }) + '\n')))
      client.pull('no-such-model')
    })
    expect(await done).toMatchObject({ state: 'error', error: 'pull model manifest: file does not exist' })
  })

  it('refuses names that are not model names', () => {
    expect(validModelName('qwen3:8b')).toBe(true)
    expect(validModelName('hf.co/bartowski/Llama-3.2-1B-Instruct-GGUF:Q4_K_M')).toBe(true)
    expect(validModelName('../etc')).toBe(false)
    expect(validModelName('a b')).toBe(false)
    expect(() => new OllamaClient(() => '', () => {}).pull('bad name')).toThrow()
  })

  it('finds the context length whatever the architecture', () => {
    expect(contextLength({ 'llama.context_length': 131072, 'llama.embedding_length': 4096 })).toBe(131072)
    expect(contextLength(undefined)).toBeNull()
  })
})

describe('addOllamaProfile', () => {
  it('adds a profile first for analysis and word choice, last elsewhere, and to the agent only with tools', () => {
    const config = addOllamaProfile(DEFAULT_AI_CONFIG, 'qwen3:8b', false)
    expect(config.profiles.at(-1)).toEqual({ id: 'ollama-qwen3-8b', label: 'qwen3:8b (Ollama)', provider: 'ollama', model: 'qwen3:8b', params: {} })
    expect(config.routing.analyze[0]).toBe('ollama-qwen3-8b')
    expect(config.routing.lexical[0]).toBe('ollama-qwen3-8b')
    expect(config.routing.chat.at(-1)).toBe('ollama-qwen3-8b')
    expect(config.routing.agent).not.toContain('ollama-qwen3-8b')
    expect(addOllamaProfile(DEFAULT_AI_CONFIG, 'qwen3:8b', true).routing.agent.at(-1)).toBe('ollama-qwen3-8b')
  })

  it('drops a stored transformers profile and its routing', () => {
    const stored = {
      mode: 'local',
      profiles: [...DEFAULT_AI_CONFIG.profiles, { id: 'local-qwen', label: 'Qwen', provider: 'local_hf', model: 'Qwen/Qwen2.5-7B-Instruct', params: { quant: '4bit' } }],
      routing: { ...DEFAULT_AI_CONFIG.routing, analyze: ['local-qwen', 'claude'] },
    }
    const config = normalizeAiConfig(stored)
    expect(config.profiles.some((profile) => profile.id === 'local-qwen')).toBe(false)
    expect(config.routing.analyze).toEqual(['claude'])
  })

  it('does nothing for a model that already has a profile', () => {
    const once = addOllamaProfile(DEFAULT_AI_CONFIG, 'qwen3:8b', true)
    expect(addOllamaProfile(once, 'qwen3:8b', true)).toBe(once)
  })
})
