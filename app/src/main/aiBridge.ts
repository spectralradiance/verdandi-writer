import { createHash, randomUUID } from 'node:crypto'
import { appendFile, mkdir } from 'node:fs/promises'
import path from 'node:path'

import type { HistoryEntry, Message, Problem, ToolSpec } from '@norn-apps/ai-core'
import { ModelError } from '@norn-apps/ai-core'
import { askInOrder, type Trying } from '@norn-apps/ai-core/models'

import type { AiConfig, AiEvent, AiMessage, AiProfile, AiRunRequest, AiUse } from '../shared/ai'
import { type AiProviders, providerLabel } from './aiProviders'
import { type PromptStore, renderTemplate } from './prompts'

/** What went wrong, as AiEvent names it. */
const KINDS: Record<Problem, string> = {
  key: 'auth',
  limit: 'rate_limit',
  'too-long': 'context_too_long',
  unavailable: 'unavailable',
  refused: 'refusal',
  request: 'bad_request',
  stopped: 'cancelled',
}
const STOPS = { end: 'end_turn', tools: 'tool_use', length: 'max_tokens' } as const

/** Runs kept in mind until the chat says which answer they were part of. */
const REMEMBERED_RUNS = 200

/**
 * The conversation as the shared core takes it. Made the same way every time from the same
 * messages: Claude checks that what came before its own words is as it was.
 */
export function toCore(messages: readonly AiMessage[]): Message[] {
  const names = new Map<string, string>()
  return messages.flatMap((message): Message[] => {
    const blocks = typeof message.content === 'string' ? [{ type: 'text' as const, text: message.content }] : message.content
    const text = blocks.map((block) => (block.type === 'text' ? block.text : '')).join('')
    if (message.role === 'assistant') {
      const calls = blocks.flatMap((block) => (block.type === 'tool_call' ? [{ id: block.id, name: block.name, input: block.input }] : []))
      for (const call of calls) names.set(call.id, call.name)
      const { native } = message
      return [{
        role: 'assistant',
        text,
        ...(calls.length ? { calls } : {}),
        // A turn saved before Verdandi used the core has no model or setup: its thinking is left out.
        ...(native ? { own: { provider: native.provider as 'anthropic', model: native.model ?? '', setup: native.setup ?? '', content: native.content } } : {}),
      }]
    }
    const results = blocks.flatMap((block) => (block.type === 'tool_result'
      ? [{ id: block.tool_call_id, name: names.get(block.tool_call_id) ?? '', content: block.content, isError: block.is_error ?? false, summary: '' }]
      : []))
    return [
      ...(results.length ? [{ role: 'tools' as const, results }] : []),
      ...(text || !results.length ? [{ role: 'user' as const, text }] : []),
    ]
  })
}

/** One line for the history all the Norn apps share; null for runs the chat tells of itself, and ones not worth a line. */
export function summaryOf({ task, variables }: Pick<AiRunRequest, 'task' | 'variables'>): string | null {
  const document = variables.document ? `“${variables.document}”` : 'a document'
  switch (task) {
    case 'synthesize': return `Drafted “${variables.section ?? ''}” of ${document}`
    case 'analyze': return `Gave feedback on ${document}`
    case 'structure': return `Looked at the structure of ${document}`
    case 'lexical': return `Suggested words for “${variables.word ?? ''}”`
    case 'ask': return `Was asked “${short(variables.question ?? '')}”`
    default: return null
  }
}

const short = (text: string) => {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > 80 ? `${line.slice(0, 79)}…` : line
}

interface BridgeDependencies {
  /** False once the AI is turned off in Settings. */
  on: () => boolean
  prompts: PromptStore
  config: () => AiConfig
  providers: Pick<AiProviders, 'option'>
  /** Verdandi's own full log of runs, with what was written. */
  historyDir: string
  /** The history all the Norn apps share: a line for each thing done. */
  share: (entry: HistoryEntry) => Promise<unknown>
  log: (line: string) => void
  send: (runId: string, event: AiEvent) => void
}

interface Ran { by: string; model: string; input: number; output: number }

/** Runs AI tasks through the shared core and relays their events to the renderer. */
export class AiBridge {
  private readonly runs = new Map<string, AbortController>()
  private readonly ran = new Map<string, Ran>()
  private readonly deps: BridgeDependencies

  constructor(deps: BridgeDependencies) {
    this.deps = deps
  }

  async start(request: AiRunRequest): Promise<string> {
    const runId = randomUUID()
    const controller = new AbortController()
    this.runs.set(runId, controller)
    void this.execute(runId, request, controller.signal).finally(() => this.runs.delete(runId))
    return runId
  }

  cancel(runId: string): void {
    this.runs.get(runId)?.abort()
  }

  cancelAll(): void {
    for (const run of this.runs.values()) run.abort()
  }

  /** Puts what the chat did in the shared history: an answer, with the runs it took, or a tool it used. */
  async keep(use: AiUse): Promise<void> {
    const runs = use.runs.flatMap((id) => this.ran.get(id) ?? [])
    // A tool is used in the middle of an answer, which still needs its runs.
    if (use.did === 'chat') for (const id of use.runs) this.ran.delete(id)
    const last = runs.at(-1)
    const usage = use.did === 'chat' ? { input: runs.reduce((sum, run) => sum + run.input, 0), output: runs.reduce((sum, run) => sum + run.output, 0) } : undefined
    await this.share(use.did, use.summary, last, usage, use.error)
  }

  private async share(did: string, summary: string, ran: Pick<Ran, 'by' | 'model'> | undefined, usage?: HistoryEntry['usage'], error?: string): Promise<void> {
    const entry: HistoryEntry = {
      id: randomUUID(), at: new Date().toISOString(), app: 'verdandi', by: ran?.by ?? 'AI', did, summary,
      ...(ran ? { model: ran.model } : {}), ...(usage ? { usage } : {}), ...(error ? { error } : {}),
    }
    await this.deps.share(entry).catch(() => {
      // history is best-effort
    })
  }

  /** The profiles to try, in order: the task's own order, with a chosen one first or alone. */
  private candidates(request: AiRunRequest): AiProfile[] {
    const { profiles, routing } = this.deps.config()
    const task = request.task === 'test' || request.task === 'title' ? 'default' : request.task === 'ask' ? 'lexical' : request.task
    const order = routing[task]?.length ? routing[task] : routing.default ?? []
    const { profileId } = request
    const ids = !profileId ? order : request.profileOnly ? [profileId] : [profileId, ...order.filter((id) => id !== profileId)]
    return ids.flatMap((id) => profiles.find((profile) => profile.id === id) ?? [])
  }

  private async execute(runId: string, request: AiRunRequest, signal: AbortSignal): Promise<void> {
    const emit = (event: AiEvent) => this.deps.send(runId, event)
    if (!this.deps.on()) {
      emit({ type: 'error', kind: 'unavailable', message: 'The AI is turned off. Turn it on in Settings → AI.' })
      return
    }

    const record: Record<string, unknown> = { at: new Date().toISOString(), task: request.task, source: request.source ?? null }
    const began = Date.now()
    let output = ''
    let profile: AiProfile | undefined
    let answered: string | undefined
    let usage: { input?: number; output?: number } = {}
    let problem: string | undefined
    try {
      const rendered = renderTemplate(await this.deps.prompts.template(request.task), request.variables)
      const { system } = rendered
      const messages = [...(request.history ?? []), ...(request.continuation ?? rendered.messages)]
      record.inputSha256 = createHash('sha256').update(JSON.stringify({ system, messages })).digest('hex')

      const profiles = this.candidates(request)
      const options = await Promise.all(profiles.map((item) => this.deps.providers.option(item)))
      const on = (trying: Trying) => {
        const tried = profiles[options.indexOf(trying.option)]
        if (trying.type === 'failed') {
          this.deps.log(`${request.task}: ${tried.label} failed: ${trying.error.message}`)
          emit({ type: 'notice', message: `${tried.label}: ${trying.error.message} Trying the next model.` })
          return
        }
        profile = tried
        Object.assign(record, { profile: tried.id, provider: tried.provider, model: tried.model, fallback: trying.instead })
        emit({
          type: 'start', profile: tried.id, provider: tried.provider, provider_label: providerLabel(tried.provider), model: tried.model,
          fallback: trying.instead, skipped: trying.skipped,
        })
      }
      const reply = await askInOrder({
        system,
        messages: toCore(messages),
        tools: (request.tools ?? []).map((tool): ToolSpec => ({ name: tool.name, description: tool.description, input: tool.input_schema as unknown as ToolSpec['input'] })),
        maxTokens: request.maxTokens ?? 8192,
        // Only chats go on from what was sent.
        once: request.task !== 'chat' && request.task !== 'agent',
        signal,
        onText: (text) => {
          output += text
          emit({ type: 'text', text })
        },
      }, options, on)

      for (const call of reply.message.calls ?? []) {
        const valid = typeof call.input === 'object' && call.input !== null && !Array.isArray(call.input)
        emit({
          type: 'tool_call', id: call.id, name: call.name, input: valid ? call.input as Record<string, unknown> : {},
          ...(valid ? {} : { input_error: String(call.input) }),
        })
      }
      const { own } = reply.message
      if (request.tools?.length && own) emit({ type: 'assistant_message', ...own })
      usage = reply.usage
      answered = reply.answeredBy
      record.usage = { input: usage.input ?? null, output: usage.output ?? null }
      record.stopReason = STOPS[reply.stop]
      if (answered) record.answeredBy = answered
      emit({ type: 'usage', input_tokens: usage.input ?? null, output_tokens: usage.output ?? null })
      emit({ type: 'done', stop_reason: STOPS[reply.stop] })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (signal.aborted) {
        record.error = 'cancelled'
        problem = 'Stopped.'
        emit({ type: 'error', kind: 'cancelled', message: 'Cancelled.' })
      } else {
        const kind = error instanceof ModelError ? KINDS[error.problem] : 'unavailable'
        record.error = `${kind}: ${message}`
        problem = message
        emit({ type: 'error', kind, message, partial: output !== '' })
      }
    }
    const model = answered ?? profile?.model ?? ''
    const ran = profile && { by: profile.label, model, input: usage.input ?? 0, output: usage.output ?? 0 }
    if (ran) {
      this.ran.set(runId, ran)
      if (this.ran.size > REMEMBERED_RUNS) this.ran.delete(this.ran.keys().next().value!)
    }
    this.deps.log(`${request.task}: ${model || 'no model'}, ${((Date.now() - began) / 1000).toFixed(1)} s, ${problem ?? `${usage.input ?? '?'} tokens read, ${usage.output ?? '?'} written`}`)
    await this.log({ ...record, output })
    const summary = summaryOf(request)
    if (summary) await this.share(request.task, summary, ran, { input: usage.input, output: usage.output }, problem)
  }

  private async log(entry: Record<string, unknown>): Promise<void> {
    try {
      await mkdir(this.deps.historyDir, { recursive: true })
      const file = path.join(this.deps.historyDir, `${new Date().toISOString().slice(0, 7)}.jsonl`)
      await appendFile(file, `${JSON.stringify(entry)}\n`, 'utf8')
    } catch {
      // history is best-effort
    }
  }
}
