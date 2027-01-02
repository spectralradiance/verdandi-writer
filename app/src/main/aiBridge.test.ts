import { mkdtemp, readdir, readFile } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { HistoryEntry } from '@norn-apps/ai-core'
import { afterEach, describe, expect, it } from 'vitest'

import { type AiConfig, type AiEvent, type AiMessage, type AiProfile, type AiRunRequest, normalizeAiConfig } from '../shared/ai'
import { AiBridge, toCore } from './aiBridge'
import { AiProviders } from './aiProviders'
import { AiService } from './aiService'
import { parseNvidiaSmi } from './gpu'
import { PromptStore } from './prompts'

const servers: Server[] = []
afterEach(() => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections()
    server.close()
  }
})

type Answer = { status: number; body?: string } | string | 'hang'

/** An OpenAI-style host that gives these answers in turn and remembers what it was asked. */
async function host(...answers: Answer[]) {
  const asked: { body: Record<string, unknown>; key?: string }[] = []
  const server = createServer((request, response) => {
    let text = ''
    request.on('data', (chunk) => { text += chunk })
    request.on('end', () => {
      asked.push({ body: JSON.parse(text || '{}'), key: request.headers.authorization })
      const answer = answers.shift() ?? { status: 400 }
      if (answer === 'hang') {
        response.writeHead(200, { 'content-type': 'text/event-stream' })
        response.write(said({ content: 'Half' }))
        return
      }
      if (typeof answer === 'string') response.writeHead(200, { 'content-type': 'text/event-stream' }).end(answer)
      else response.writeHead(answer.status).end(answer.body ?? '{}')
    })
  })
  servers.push(server)
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return { asked, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1` }
}
const said = (delta: object, finish: string | null = null) => `data: ${JSON.stringify({ choices: [{ delta, finish_reason: finish }] })}\n\n`
const answer = (text: string, finish = 'stop') => `${said({ content: text })}${said({}, finish)}data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 7, completion_tokens: 3 } })}\n\ndata: [DONE]\n\n`

const profile = (id: string, url: string, more: Partial<AiProfile> = {}): AiProfile => ({
  id, label: id.toUpperCase(), provider: 'openai_compat', model: `${id}-model`, params: { base_url: url }, ...more,
})

async function bridge(config: Partial<AiConfig>, options: { on?: boolean; keys?: Record<string, string> } = {}) {
  const folder = await mkdtemp(path.join(tmpdir(), 'verdandi-ai-'))
  const shared: HistoryEntry[] = []
  const lines: string[] = []
  const events = new Map<string, AiEvent[]>()
  const waiting = new Map<string, () => void>()
  const providers = new AiProviders({ keys: () => options.keys ?? {}, env: {}, compatBaseUrl: () => '', ollamaUrl: () => 'http://127.0.0.1:9' })
  const ai = new AiBridge({
    on: () => options.on ?? true,
    prompts: new PromptStore(path.join(folder, 'prompts')),
    config: () => ({ ...normalizeAiConfig(undefined), ...config }),
    providers,
    historyDir: path.join(folder, 'ai-history'),
    share: async (entry) => shared.push(entry),
    log: (line) => lines.push(line),
    send: (id, event) => {
      events.set(id, [...(events.get(id) ?? []), event])
      if (event.type === 'done' || event.type === 'error') waiting.get(id)?.()
    },
  })
  const run = async (request: Partial<AiRunRequest>) => {
    const id = await ai.start({ task: 'chat', variables: { message: 'Hi' }, ...request })
    if (!events.get(id)?.some((event) => event.type === 'done' || event.type === 'error')) await new Promise<void>((resolve) => { waiting.set(id, resolve) })
    // The records are written just after the last event.
    await new Promise((resolve) => { setTimeout(resolve, 50) })
    return { id, events: events.get(id)! }
  }
  const log = async (): Promise<Record<string, unknown>[]> => {
    const dir = path.join(folder, 'ai-history')
    const text = (await Promise.all((await readdir(dir)).map((name) => readFile(path.join(dir, name), 'utf8')))).join('')
    return text.trim().split('\n').map((line) => JSON.parse(line) as Record<string, unknown>)
  }
  return { ai, run, shared, lines, log, events }
}
const types = (events: AiEvent[]) => events.map((event) => event.type)

describe('running a task', () => {
  it('tries the task’s models in order, and says which answered', async () => {
    const down = await host({ status: 401 })
    const up = await host(answer('Better words.'))
    const { run, shared, log } = await bridge({
      profiles: [profile('a', '', { provider: 'openai', params: {} }), profile('b', down.url), profile('c', up.url)],
      routing: { lexical: ['a', 'b', 'c'], default: [] } as unknown as AiConfig['routing'],
    })
    const { events } = await run({ task: 'lexical', variables: { word: 'nice', sentence: 'A nice day.' } })
    expect(types(events)).toEqual(['start', 'notice', 'start', 'text', 'usage', 'done'])
    expect(events[2]).toMatchObject({ profile: 'c', provider: 'openai_compat', model: 'c-model', fallback: true })
    expect((events[2] as Extract<AiEvent, { type: 'start' }>).skipped[0]).toBe('A: no API key')
    expect(events[4]).toEqual({ type: 'usage', input_tokens: 7, output_tokens: 3 })
    expect(events.at(-1)).toEqual({ type: 'done', stop_reason: 'end_turn' })
    expect(up.asked[0].body).toMatchObject({ model: 'c-model', max_tokens: 8192 })
    // Verdandi's own log keeps what was written; the shared one says what was done.
    expect(await log()).toMatchObject([{ task: 'lexical', profile: 'c', provider: 'openai_compat', model: 'c-model', fallback: true, usage: { input: 7, output: 3 }, stopReason: 'end_turn', output: 'Better words.' }])
    expect(shared).toMatchObject([{ app: 'verdandi', by: 'C', model: 'c-model', did: 'lexical', summary: 'Suggested words for “nice”', usage: { input: 7, output: 3 } }])
    expect(JSON.stringify(shared)).not.toContain('Better words')
  })

  it('uses a chosen model alone, or first', async () => {
    const config = async () => {
      const [a, b] = [await host({ status: 401 }, { status: 401 }), await host(answer('B'))]
      return { b, config: { profiles: [profile('a', a.url), profile('b', b.url)], routing: { default: ['b', 'a'] } as unknown as AiConfig['routing'] } }
    }
    const alone = await config()
    const only = await (await bridge(alone.config)).run({ profileId: 'a', profileOnly: true })
    expect(only.events.at(-1)).toMatchObject({ type: 'error', kind: 'auth' })
    expect(alone.b.asked).toHaveLength(0)
    const first = await config()
    const then = await (await bridge(first.config)).run({ profileId: 'a' })
    expect(types(then.events)).toEqual(['start', 'notice', 'start', 'text', 'usage', 'done'])
  })

  it('uses the default order for a chat’s name and the connection test, and word choice’s for a question', async () => {
    const [words, rest] = [await host(answer('w')), await host(answer('t'), answer('n'))]
    const { run, shared } = await bridge({
      profiles: [profile('w', words.url), profile('r', rest.url)],
      routing: { lexical: ['w'], default: ['r'] } as unknown as AiConfig['routing'],
    })
    await run({ task: 'ask', variables: { question: 'What is a fylgja?' } })
    await run({ task: 'test', variables: {}, maxTokens: 16 })
    await run({ task: 'title', variables: {}, maxTokens: 2048 })
    expect(words.asked).toHaveLength(1)
    expect(rest.asked.map(({ body }) => body.max_tokens)).toEqual([16, 2048])
    // Naming a chat and testing aren't things the user would look for in a history.
    expect(shared.map((entry) => entry.summary)).toEqual(['Was asked “What is a fylgja?”'])
  })

  it('keeps what was said before it was cancelled', async () => {
    const { url } = await host('hang')
    const { ai, events, log } = await bridge({ profiles: [profile('a', url)] })
    const id = await ai.start({ task: 'chat', variables: { message: 'Hi' }, profileId: 'a', profileOnly: true })
    await expect.poll(() => types(events.get(id) ?? [])).toContain('text')
    ai.cancel(id)
    await expect.poll(() => events.get(id)!.at(-1)).toMatchObject({ type: 'error', kind: 'cancelled' })
    await expect.poll(log).toMatchObject([{ error: 'cancelled', output: 'Half' }])
  })

  it('does nothing while the AI is off', async () => {
    const { url, asked } = await host(answer('No'))
    const { run } = await bridge({ profiles: [profile('a', url)] }, { on: false })
    expect((await run({ profileId: 'a', profileOnly: true })).events).toMatchObject([{ type: 'error', kind: 'unavailable' }])
    expect(asked).toHaveLength(0)
  })

  it('hands over a tool’s input, or what couldn’t be read of it', async () => {
    const call = (index: number, args: string) => said({ tool_calls: [{ index, id: `c${index}`, type: 'function', function: { name: 'read_file', arguments: args } }] })
    const { url } = await host(`${call(0, '{"path":"a.md"}')}${call(1, '{"path":')}${said({}, 'tool_calls')}data: [DONE]\n\n`)
    const { run } = await bridge({ profiles: [profile('a', url)] })
    const tools = [{ name: 'read_file', description: 'Reads.', input_schema: { type: 'object', properties: { path: { type: 'string' } } } }]
    const { events } = await run({ task: 'agent', profileId: 'a', profileOnly: true, tools })
    expect(events.filter((event) => event.type === 'tool_call')).toEqual([
      { type: 'tool_call', id: 'c0', name: 'read_file', input: { path: 'a.md' } },
      { type: 'tool_call', id: 'c1', name: 'read_file', input: {}, input_error: '{"path":' },
    ])
    expect(events.find((event) => event.type === 'assistant_message')).toMatchObject({ provider: 'compatible', model: 'a-model' })
    expect(events.at(-1)).toEqual({ type: 'done', stop_reason: 'tool_use' })
  })

  it('adds up the runs an answer in the chat took, for the shared history', async () => {
    const { url } = await host(answer('One'), answer('Two'))
    const { ai, run, shared } = await bridge({ profiles: [profile('a', url)] })
    const ids = [(await run({ profileId: 'a', profileOnly: true })).id, (await run({ profileId: 'a', profileOnly: true })).id]
    expect(shared).toEqual([])
    await ai.keep({ did: 'suggest_edit', summary: 'Suggested 2 changes', runs: ids.slice(0, 1) })
    await ai.keep({ did: 'chat', summary: 'Was asked “Hi”', runs: ids })
    expect(shared).toMatchObject([
      { did: 'suggest_edit', by: 'A', summary: 'Suggested 2 changes' },
      { did: 'chat', by: 'A', model: 'a-model', usage: { input: 14, output: 6 } },
    ])
  })
})

describe('saved chats', () => {
  it('go on as they were, tools and all', () => {
    const native = { provider: 'anthropic', content: [{ type: 'thinking', thinking: '', signature: 's' }] }
    const saved: AiMessage[] = [
      { role: 'user', content: 'Look at a.md' },
      { role: 'assistant', content: [{ type: 'text', text: 'Looking.' }, { type: 'tool_call', id: 't1', name: 'read_file', input: { path: 'a.md' } }], native },
      { role: 'user', content: [{ type: 'tool_result', tool_call_id: 't1', content: 'Body', is_error: false }] },
      { role: 'assistant', content: 'It reads well.' },
    ]
    expect(toCore(saved)).toEqual([
      { role: 'user', text: 'Look at a.md' },
      { role: 'assistant', text: 'Looking.', calls: [{ id: 't1', name: 'read_file', input: { path: 'a.md' } }], own: { ...native, model: '', setup: '' } },
      { role: 'tools', results: [{ id: 't1', name: 'read_file', content: 'Body', isError: false, summary: '' }] },
      { role: 'assistant', text: 'It reads well.' },
    ])
  })
})

describe('providers', () => {
  const providers = (over: Partial<ConstructorParameters<typeof AiProviders>[0]> = {}) => new AiProviders({
    keys: () => ({}), env: {}, compatBaseUrl: () => '', ollamaUrl: () => 'http://ollama.test', fetcher: async () => new Response('{}'), ...over,
  })
  const ready = async (subject: AiProviders) => Object.fromEntries((await subject.statuses()).map((status) => [status.id, status.detail ?? 'ready']))

  it('say what each still needs', async () => {
    expect(await ready(providers())).toEqual({ anthropic: 'no API key', openai: 'no API key', gemini: 'no API key', openai_compat: 'no base URL', ollama: 'ready' })
    const other = providers({ keys: () => ({ ANTHROPIC_API_KEY: 'k' }), env: { GOOGLE_API_KEY: 'g' }, compatBaseUrl: () => 'http://x/v1', fetcher: async () => { throw new Error('refused') } })
    expect(await ready(other)).toEqual({ anthropic: 'ready', openai: 'no API key', gemini: 'ready', openai_compat: 'ready', ollama: 'Ollama is not running at http://ollama.test' })
  })

  it('carry a model’s own settings, and prefer a saved key', async () => {
    const subject = providers({ keys: () => ({ ANTHROPIC_API_KEY: 'saved' }), env: { ANTHROPIC_API_KEY: 'outside', OPENAI_API_KEY: 'outside' } })
    const claude = await subject.option({ id: 'c', label: 'Claude', provider: 'anthropic', model: '', params: { effort: 'low', fallbacks: false } })
    expect(claude).toEqual({ key: 'saved', choice: { id: 'c', provider: 'anthropic', model: 'claude-opus-5', name: 'Claude', effort: 'low', fallbacks: false } })
    expect((await subject.option({ id: 'o', label: 'O', provider: 'openai', model: 'm', params: {} })).key).toBe('outside')
    const local = await subject.option({ id: 'q', label: 'Q', provider: 'ollama', model: 'qwen3:14b', params: { think: true, num_ctx: 16384 } })
    expect(local.choice).toMatchObject({ baseUrl: 'http://ollama.test', think: true, contextSize: 16384 })
    expect((await subject.option({ id: 'e', label: 'E', provider: 'ollama', model: '', params: {} })).missing).toBe('no model name')
  })
})

describe('the AI’s status', () => {
  it('is on from the start until turned off, which stops what’s running', async () => {
    let cancelled = 0
    const service = new AiService({ providers: async () => [], gpu: async () => ({ available: false, devices: [], error: 'none' }), cancelAll: () => { cancelled += 1 } })
    await service.start()
    expect(service.getStatus()).toMatchObject({ state: 'online', health: { providers: [], gpu: { error: 'none' } } })
    service.stop()
    expect([service.enabled, cancelled, service.getStatus().state]).toEqual([false, 1, 'stopped'])
    expect(service.getLogs()).toHaveLength(2)
  })

  it('reads the graphics card from nvidia-smi', () => {
    expect(parseNvidiaSmi('0, NVIDIA GeForce RTX 4080, 16376, 2048, 14328, 560.94\r\n1, Odd, [N/A], 1, 2, 3\n')).toEqual([
      { index: 0, name: 'NVIDIA GeForce RTX 4080', memory_total_mb: 16376, memory_used_mb: 2048, memory_free_mb: 14328, driver_version: '560.94' },
    ])
    expect(parseNvidiaSmi('')).toEqual([])
  })
})
