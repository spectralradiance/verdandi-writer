import type { AiContentBlock, AiEvent, AiMessage, AiRunRequest } from '../../shared/ai'
import { type ChatTurn, messageToName, nameFromReply, type SavedChat } from '../../shared/chat'
import { documentPath, movedPath, samePath } from '../../shared/paths'
import { AGENT_TOOLS, type AgentHost, AgentToolbox } from './agentTools'
import { readPref, writePref } from './prefs'
import { errorMessage } from './target'

export type { ChatPart, ChatTurn } from '../../shared/chat'

export interface ChatState {
  /** Names the chat's file in the history; a new one for each new chat. */
  id: string
  createdAt: string
  /** The document the chat is about; null in an old chat until its next message, or when nothing is open. */
  document: string | null
  /** The document open in the window, whose chats these are. */
  place: string | null
  /** The model's summary of the first message; null until it has written one. */
  name: string | null
  /** The model profile the chat uses; null until one is chosen. Saved with the chat. */
  profileId: string | null
  turns: ChatTurn[]
  /** A message is being answered (including between an agent's steps). */
  busy: boolean
  /** Goes up each time the chat is saved, so the history list knows to refresh. */
  saves: number
}

/** An agent stops after this many model steps in one answer, in case it loops. */
const MAX_STEPS = 30

/** Saving waits this long after a change, so a streaming reply is saved about once a second. */
const SAVE_DELAY_MS = 1000
/** The chat last open in each document (path → id, or '' for a new chat), so it comes back with the document. */
const OPEN_CHATS_PREF = 'aiChats'
/** The one open chat, from before each document had its own: shown once more, then forgotten. */
const OLD_OPEN_CHAT_PREF = 'aiChat'
/** The model last chosen for a chat, which a new chat starts with. */
const CHAT_MODEL_PREF = 'aiChatModel'

function newChatId(): string {
  return `${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 8)}`
}

function emptyChat(place: string | null): ChatState {
  return { id: newChatId(), createdAt: new Date().toISOString(), document: place, place, name: null, profileId: readPref(CHAT_MODEL_PREF), turns: [], busy: false, saves: 0 }
}

// The conversation lives outside React so it survives switching side-panel drawers, and
// keeps streaming while the AI panel is closed. It is saved as it changes (chats/ in the
// app's data folder) and reopened when the window loads.
let state: ChatState = emptyChat(null)
const listeners = new Set<() => void>()
/**
 * The conversation as the model sees it: user messages as rendered from the prompt
 * template, assistant turns with their tool calls and provider-native form, and tool
 * results. Only ever appended to, so each request resends exactly what came before
 * (Claude rejects thinking blocks whose earlier history was edited).
 */
let transcript: AiMessage[] = []

/** Handlers for runs in flight, by id, plus events that arrived before their run's id was known. */
const handlers = new Map<string, (event: AiEvent) => void>()
const early = new Map<string, AiEvent[]>()
/** Runs asked for whose ids have not come back yet; events are only kept while there are some. */
let starting = 0
let subscribed = false
let currentRun: string | null = null
/** The run naming the chat, which goes on beside the conversation. */
let namingRun: string | null = null
let stopRequested = false
// Bumped by clear(), so work still in flight knows its conversation is gone.
let generation = 0

let saveTimer: ReturnType<typeof setTimeout> | null = null
/** The open document changed while a reply was running: its own chat opens once that ends. */
let waiting = false
/** Goes up with each change of chat, so a slower one still loading gives way. */
let opening = 0

const pathKey = (path: string | null) => (path ?? '').toLowerCase()

function openChats(): Record<string, string> {
  try {
    return (JSON.parse(readPref(OPEN_CHATS_PREF) ?? '{}') ?? {}) as Record<string, string>
  } catch {
    return {}
  }
}

/** Remembers which chat is open in a document; '' is a new one. */
function remember(document: string | null, id: string) {
  const open = openChats()
  if (open[pathKey(document)] !== id) writePref(OPEN_CHATS_PREF, JSON.stringify({ ...open, [pathKey(document)]: id }))
}

function set(next: Partial<ChatState>) {
  state = { ...state, ...next }
  for (const listener of listeners) listener()
  if ((next.turns || next.name || 'profileId' in next) && state.turns.length) scheduleSave()
}

/** Saves the open chat a moment after it changes; a reply still streaming is saved as far as it has got. */
function scheduleSave() {
  if (saveTimer || !window.verdandi.chats) return
  saveTimer = setTimeout(saveNow, SAVE_DELAY_MS)
}

function saveNow() {
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = null
  const { id, createdAt, document, name, turns, profileId } = state
  if (!turns.length || !window.verdandi.chats) return
  if (document || !state.place) remember(document, id)
  void window.verdandi.chats.save({ id, name, createdAt, document, profileId, turns, transcript }).then(
    () => { if (state.id === id) set({ saves: state.saves + 1 }) },
    () => {},
  )
}

/**
 * A chat as it was saved, ready to continue. A reply cut off by the window closing is
 * marked as interrupted, and what it had said joins the transcript so the model sees it.
 */
export function reopen(chat: Pick<SavedChat, 'turns' | 'transcript'>): { turns: ChatTurn[]; transcript: AiMessage[] } {
  let messages = chat.transcript
  const turns = chat.turns.map((turn): ChatTurn => (turn.status === 'running'
    ? { ...turn, status: 'error', notice: undefined, error: 'Interrupted: the window closed before this reply finished.' }
    : turn))
  const last = chat.turns.at(-1)
  const partial = last?.status === 'running' ? last.parts.map((part) => (part.type === 'text' ? part.text : '')).join('').trim() : ''
  if (partial && messages.at(-1)?.role === 'user') messages = [...messages, { role: 'assistant', content: partial }]
  return { turns, transcript: messages }
}

/** Saves what has changed since the last save, before another chat takes its place. A chat only read keeps its date. */
function saveChanges() {
  if (saveTimer) saveNow()
}

function showNew() {
  saveChanges()
  reset()
  set({ ...emptyChat(state.place), saves: state.saves + 1 })
}

function show(chat: SavedChat) {
  saveChanges()
  reset()
  const reopened = reopen(chat)
  transcript = reopened.transcript
  if (chat.document) remember(chat.document, chat.id)
  // A chat saved before chats kept their model has none: it is chosen again before the next message.
  set({
    id: chat.id, createdAt: chat.createdAt, document: chat.document ?? null, name: chat.name ?? null, profileId: chat.profileId ?? null,
    turns: reopened.turns, busy: false, saves: state.saves + 1,
  })
  // Opening it changed nothing worth saving.
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = null
}

/** Shows the open document's chat: the one last open there, else its newest, else a new one. */
async function followDocument() {
  const mine = ++opening
  const place = state.place
  const elsewhere = () => pathKey(state.document) !== pathKey(place)
  waiting = state.busy && elsewhere()
  if (state.busy) return
  const chats = window.verdandi.chats
  const old = readPref(OLD_OPEN_CHAT_PREF)
  if (place) writePref(OLD_OPEN_CHAT_PREF, null)
  let id: string | undefined = old ?? openChats()[pathKey(place)]
  let chat: SavedChat | null = null
  try {
    if (id === undefined && place) id = (await chats?.list())?.find((item) => item.document && samePath(item.document, place))?.id
    if (id && id !== state.id) chat = await chats?.load(id) ?? null
  } catch {
    // Its chats can't be read now: a new one.
  }
  if (mine !== opening) return
  if (state.busy) {
    waiting = elsewhere()
    return
  }
  if (id && id === state.id) return
  if (chat) show(chat)
  else if (state.turns.length || elsewhere()) showNew()
}

/** Once a reply and the chat's naming are done, goes to the chat of a document opened meanwhile. */
function settle() {
  if (waiting && !state.busy && !namingRun) void followDocument()
}

function updateLast(change: (turn: ChatTurn) => ChatTurn) {
  const turns = state.turns.slice()
  turns[turns.length - 1] = change(turns[turns.length - 1])
  set({ turns })
}

function appendText(turn: ChatTurn, text: string): ChatTurn {
  const parts = turn.parts.slice()
  const last = parts.at(-1)
  if (last?.type === 'text') parts[parts.length - 1] = { type: 'text', text: last.text + text }
  else parts.push({ type: 'text', text })
  return { ...turn, parts }
}

function ensureSubscribed() {
  if (subscribed) return
  subscribed = true
  window.verdandi.ai.onEvent((runId, event) => {
    const handler = handlers.get(runId)
    if (handler) handler(event)
    else if (starting > 0) early.set(runId, [...(early.get(runId) ?? []), event])
  })
}

/** Neutral text of a message, for providers that cannot take tool blocks. */
function textOf(message: AiMessage): string {
  if (typeof message.content === 'string') return message.content
  return message.content
    .map((block) => (block.type === 'text' ? block.text : block.type === 'tool_result' ? `[Tool result]\n${block.content}` : ''))
    .filter(Boolean)
    .join('\n\n')
}

/**
 * The transcript as plain alternating text, for an ordinary chat run: tool calls and
 * native turns are dropped and same-role neighbours merged.
 */
export function flattenTranscript(messages: readonly AiMessage[]): AiMessage[] {
  const flat: AiMessage[] = []
  for (const message of messages) {
    const text = textOf(message).trim()
    if (!text) continue
    const last = flat.at(-1)
    if (last && last.role === message.role) last.content = `${last.content as string}\n\n${text}`
    else flat.push({ role: message.role, content: text })
  }
  while (flat[0]?.role === 'assistant') flat.shift()
  return flat
}

/** Starts a run and passes its events to `handle`, including any that came before its id did. */
async function start(request: AiRunRequest, handle: (event: AiEvent) => void, onId: (id: string) => void): Promise<string> {
  ensureSubscribed()
  starting += 1
  let buffered: AiEvent[]
  let id: string
  try {
    id = await window.verdandi.ai.run(request)
    buffered = early.get(id) ?? []
  } finally {
    starting -= 1
    if (starting === 0) early.clear()
  }
  handlers.set(id, handle)
  onId(id)
  for (const event of buffered) handle(event)
  return id
}

/**
 * Has the chat's own model summarize the first message as the chat's name, after its first
 * reply. Until then, or if that fails, the chat goes by a short form of the message.
 */
async function nameChat() {
  const message = messageToName(state.turns)
  if (state.name || namingRun || !message || !state.profileId) {
    settle()
    return
  }
  const started = generation
  let reply = ''
  let run: string | null = null
  const end = () => {
    if (run) handlers.delete(run)
    if (namingRun === run) namingRun = null
  }
  try {
    // Room for a model that thinks first; the title itself is a few words.
    await start({ task: 'title', variables: { message: message.slice(0, 4000) }, profileId: state.profileId, profileOnly: true, maxTokens: 2048 }, (event) => {
      if (event.type === 'text') reply += event.text
      if (event.type !== 'done' && event.type !== 'error') return
      end()
      const name = event.type === 'done' ? nameFromReply(reply) : null
      if (name && generation === started) set({ name })
      settle()
    }, (id) => {
      run = id
      if (generation === started) namingRun = id
      else void window.verdandi.ai.cancel(id)
    })
  } catch {
    // It keeps the name made from the message.
    settle()
  }
}

interface StepResult {
  text: string
  calls: Extract<AiEvent, { type: 'tool_call' }>[]
  native: AiMessage['native']
  /** The run's id, once it has one. */
  run: string | null
  stopReason: string | null
  /** Set when the run failed or was cancelled. */
  failure: { kind: string; message: string } | null
}

/** Runs one model step, streaming its text into the last turn, and resolves when it ends. */
async function step(request: AiRunRequest, started: number): Promise<StepResult> {
  const result: StepResult = { text: '', calls: [], native: undefined, run: null, stopReason: null, failure: null }
  let finish: () => void = () => {}
  const finished = new Promise<void>((resolve) => { finish = resolve })
  const handle = (event: AiEvent) => {
    if (generation !== started) return
    switch (event.type) {
      case 'start':
        updateLast((turn) => ({
          ...turn,
          provenance: turn.provenance ?? `${event.provider_label} · ${event.model || 'default model'}${event.fallback ? ' · fallback' : ''}`,
        }))
        return
      case 'notice':
        updateLast((turn) => ({ ...turn, notice: event.message }))
        return
      case 'text':
        result.text += event.text
        updateLast((turn) => appendText(turn, event.text))
        return
      case 'tool_call':
        result.calls.push(event)
        return
      case 'assistant_message':
        result.native = { provider: event.provider, model: event.model, setup: event.setup, content: event.content }
        return
      case 'done':
        result.stopReason = event.stop_reason
        finish()
        return
      case 'error':
        result.failure = { kind: event.kind, message: event.message }
        finish()
        return
      default:
    }
  }

  let id: string
  try {
    id = await start(request, handle, (run) => {
      currentRun = run
      if (stopRequested || generation !== started) void window.verdandi.ai.cancel(run)
    })
  } catch (error) {
    return { ...result, failure: { kind: 'bad_request', message: errorMessage(error) } }
  }
  result.run = id
  await finished
  handlers.delete(id)
  if (currentRun === id) currentRun = null
  return result
}

/** A message as one line, for the history. */
const shortMessage = (message: string) => {
  const line = message.replace(/\s+/g, ' ').trim()
  return line.length > 80 ? `${line.slice(0, 79)}…` : line
}

interface SendOptions {
  contextLabel?: string
  /** Let the model use tools (read files, search, suggest edits). */
  agent?: AgentHost | null
}

/** Stops whatever is running and forgets the conversation in memory. */
function reset() {
  if (currentRun) void window.verdandi.ai.cancel(currentRun)
  if (namingRun) void window.verdandi.ai.cancel(namingRun)
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = null
  generation += 1
  currentRun = null
  namingRun = null
  handlers.clear()
  transcript = []
}

export const chatStore = {
  subscribe(listener: () => void): () => void {
    ensureSubscribed()
    listeners.add(listener)
    return () => listeners.delete(listener)
  },
  snapshot: (): ChatState => state,

  async send(message: string, variables: Record<string, string>, options: SendOptions) {
    if (state.busy) return
    const profileId = state.profileId
    if (!profileId) return
    const started = generation
    const task = options.agent ? 'agent' : 'chat'
    stopRequested = false
    set({
      busy: true,
      // An old chat with no document becomes this one's when it goes on here.
      document: state.document ?? state.place,
      turns: [
        ...state.turns,
        { role: 'user', text: message, parts: [], context: options.contextLabel, agent: Boolean(options.agent) },
        { role: 'assistant', text: '', parts: [], status: 'running', error: null },
      ],
    })

    // For the history the Norn apps share. An answer left behind by opening another chat was stopped.
    const runs: string[] = []
    let problem: string | undefined = 'Stopped.'
    const keep = (did: string, summary: string, error?: string) => {
      void window.verdandi.ai.keep({ did, summary, runs, ...(error ? { error } : {}) }).catch(() => {})
    }
    const finish = (status: ChatTurn['status'], error: string | null = null) => {
      problem = status === 'done' ? undefined : error ?? 'Stopped.'
      if (generation !== started) return
      updateLast((turn) => ({ ...turn, status, error }))
      set({ busy: false })
      // A finished reply may still name the chat (nameChat), which settles after.
      if (status !== 'done') settle()
    }

    try {
      let rendered: { system: string; messages: AiMessage[] }
      try {
        rendered = await window.verdandi.ai.render(task, { ...variables, message })
      } catch (error) {
        finish('error', errorMessage(error))
        return
      }
      if (generation !== started) return
      transcript = [...transcript, ...rendered.messages]

      const toolbox = options.agent ? new AgentToolbox(options.agent, 'Agent') : null
      for (let count = 0; count < MAX_STEPS; count += 1) {
        const history = toolbox ? transcript : flattenTranscript(transcript)
        const result = await step({
          task,
          variables: { ...variables, message },
          history,
          continuation: [],
          tools: toolbox ? AGENT_TOOLS : undefined,
          // The chat's own model only: no routing order and no fallback to another model.
          profileId,
          profileOnly: true,
        }, started)
        if (result.run) runs.push(result.run)
        if (generation !== started) return

        // What the model said this step joins the transcript, even when cut short.
        const blocks: AiContentBlock[] = []
        if (result.text.trim()) blocks.push({ type: 'text', text: result.text })
        const runnable = toolbox && !result.failure && result.stopReason === 'tool_use' ? result.calls : []
        for (const call of runnable) blocks.push({ type: 'tool_call', id: call.id, name: call.name, input: call.input })
        if (blocks.length) {
          transcript = [...transcript, {
            role: 'assistant',
            content: runnable.length ? blocks : result.text,
            ...(result.native && !result.failure ? { native: result.native } : {}),
          }]
        }

        if (result.failure) {
          finish(result.failure.kind === 'cancelled' ? 'cancelled' : 'error', result.failure.kind === 'cancelled' ? null : result.failure.message)
          return
        }
        if (!runnable.length || !toolbox) {
          finish('done')
          void nameChat()
          return
        }

        // Run every call, then answer them all in one message.
        const results: AiContentBlock[] = []
        for (const call of runnable) {
          const outcome = call.input_error !== undefined
            ? { content: `The arguments were not valid JSON: ${call.input_error}`, isError: true, summary: `${call.name} had bad arguments` }
            : await toolbox.run(call.name, call.input)
          keep(call.name, outcome.summary, outcome.isError ? outcome.content.slice(0, 200) : undefined)
          if (generation !== started) return
          results.push({ type: 'tool_result', tool_call_id: call.id, content: outcome.content, is_error: outcome.isError })
          updateLast((turn) => ({ ...turn, parts: [...turn.parts, { type: 'tool', summary: outcome.summary, isError: outcome.isError }] }))
        }
        transcript = [...transcript, { role: 'user', content: results }]
        if (stopRequested) {
          finish('cancelled')
          return
        }
      }
      finish('error', `Stopped after ${MAX_STEPS} steps. Ask it to continue if it was not finished.`)
    } finally {
      if (runs.length) keep('chat', `Was asked “${shortMessage(message)}”`, problem)
    }
  },

  /** Sets the model this chat talks to from now on; new chats start with it too. */
  setProfile(profileId: string | null) {
    writePref(CHAT_MODEL_PREF, profileId)
    if (profileId !== state.profileId) set({ profileId })
  },

  cancel() {
    stopRequested = true
    if (currentRun) void window.verdandi.ai.cancel(currentRun)
  },

  /** Starts a new chat. The one that was open stays in the history. */
  clear() {
    opening += 1
    waiting = false
    remember(state.place, '')
    showNew()
  },

  /** The window has another document open (or none): its own chat takes this one's place, after a running reply ends. */
  setDocument(path: string | null) {
    const place = path ? documentPath(path) : null
    set({ place })
    void followDocument()
  },

  /** A document, or a folder around some, was renamed: their chats go with them. */
  moved(from: string, to: string) {
    const old = documentPath(from)
    const now = documentPath(to)
    const go = (path: string | null) => path && movedPath(path, old, now)
    writePref(OPEN_CHATS_PREF, JSON.stringify(Object.fromEntries(Object.entries(openChats()).map(([path, id]) => [pathKey(go(path)), id]))))
    set({ document: go(state.document), place: go(state.place) })
    void window.verdandi.chats?.moved(old, now).catch(() => {})
  },

  /** Opens a saved chat to read or continue; the open one is saved first. Not while a reply is running. */
  async open(id: string) {
    if (state.busy || id === state.id) return
    const mine = ++opening
    const chat = await window.verdandi.chats.load(id)
    if (!chat) throw new Error('That chat could not be found. It may have been deleted.')
    if (state.busy || mine !== opening) return
    show(chat)
  },

  /** Deletes a saved chat; deleting the open one starts a new chat. */
  async remove(id: string) {
    if (id === state.id) {
      if (state.busy) return
      opening += 1
      remember(state.document ?? state.place, '')
      reset()
      set(emptyChat(state.place))
    }
    await window.verdandi.chats.remove(id)
    set({ saves: state.saves + 1 })
  },
}
