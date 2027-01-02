// AI configuration and run contracts shared by the main process and renderer.

export type AiProviderId = 'anthropic' | 'openai' | 'gemini' | 'openai_compat' | 'ollama'
export type AiTask = 'analyze' | 'synthesize' | 'lexical' | 'structure' | 'chat' | 'agent'

export interface AiProfile {
  id: string
  label: string
  provider: AiProviderId
  /** Model id as the provider names it; empty until the user fills it in. */
  model: string
  params: {
    /** Claude: low | medium | high | xhigh | max. */
    effort?: string
    /** Ollama: a fixed context window in tokens; unset sizes it to each request. */
    num_ctx?: number
    /** Ollama: let a thinking model think before it answers (off by default). */
    think?: boolean
    /** OpenAI-style hosts: an address of this model's own. */
    base_url?: string
    /** Claude: false keeps Anthropic from passing what a model declines to another Claude model. */
    fallbacks?: boolean
  }
}

export interface AiConfig {
  profiles: AiProfile[]
  /** Ordered profile ids per task; the router tries them in order. */
  routing: Record<AiTask | 'default', string[]>
}

export const AI_TASKS: { id: AiTask; label: string; description: string }[] = [
  { id: 'synthesize', label: 'Draft output', description: 'Turn a section’s notes into finished output' },
  { id: 'analyze', label: 'Analyze', description: 'Tone, structure, readability and style' },
  { id: 'lexical', label: 'Word choice', description: 'Alternatives for a word in context' },
  { id: 'structure', label: 'Structure', description: 'Order, balance and gaps across the whole document’s outline' },
  { id: 'chat', label: 'Chat', description: 'A conversation about the focused text' },
  { id: 'agent', label: 'Agent', description: 'Chat that reads your files and suggests edits (needs a model that can use tools)' },
]

export const PROVIDERS: { id: AiProviderId; label: string; kind: 'cloud' | 'local'; keyName: string | null }[] = [
  { id: 'anthropic', label: 'Anthropic (Claude)', kind: 'cloud', keyName: 'ANTHROPIC_API_KEY' },
  { id: 'openai', label: 'OpenAI', kind: 'cloud', keyName: 'OPENAI_API_KEY' },
  { id: 'gemini', label: 'Google Gemini', kind: 'cloud', keyName: 'GEMINI_API_KEY' },
  { id: 'openai_compat', label: 'OpenAI-compatible host', kind: 'cloud', keyName: 'VERDANDI_COMPAT_API_KEY' },
  { id: 'ollama', label: 'Ollama (local)', kind: 'local', keyName: null },
]

/** Secrets the app stores, encrypted. A key in the environment the app starts from works too, under the same name. */
export const SECRET_NAMES = ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'GEMINI_API_KEY', 'VERDANDI_COMPAT_API_KEY'] as const
export type SecretName = (typeof SECRET_NAMES)[number]

export const DEFAULT_AI_CONFIG: AiConfig = {
  profiles: [
    { id: 'claude', label: 'Claude Opus 5', provider: 'anthropic', model: 'claude-opus-5', params: {} },
    { id: 'openai', label: 'OpenAI', provider: 'openai', model: '', params: {} },
    { id: 'gemini', label: 'Gemini', provider: 'gemini', model: '', params: {} },
    { id: 'open-host', label: 'Open model host', provider: 'openai_compat', model: '', params: {} },
  ],
  routing: {
    synthesize: ['claude', 'gemini', 'openai', 'open-host'],
    analyze: ['claude', 'gemini', 'openai', 'open-host'],
    lexical: ['claude', 'gemini', 'openai', 'open-host'],
    structure: ['claude', 'gemini', 'openai', 'open-host'],
    chat: ['claude', 'gemini', 'openai', 'open-host'],
    agent: ['claude', 'openai', 'open-host'],
    default: ['claude'],
  },
}

/** Neutral content blocks: app/src/main/aiBridge.ts gives them to the shared core (@norn-apps/ai-core), which speaks to each provider. */
export type AiContentBlock =
  | { type: 'text'; text: string }
  | { type: 'tool_call'; id: string; name: string; input: Record<string, unknown> }
  | { type: 'tool_result'; tool_call_id: string; content: string; is_error?: boolean }

/** A turn as its provider gave it. */
export interface AiNative {
  provider: string
  content: unknown
  /** The model that said it, and a mark of the instructions and tools it had; none in chats saved before 2027. */
  model?: string
  setup?: string
}

export interface AiMessage {
  role: 'user' | 'assistant'
  content: string | AiContentBlock[]
  /** The turn in the provider's own format, sent back to that provider unchanged (keeps Claude's thinking blocks). */
  native?: AiNative
}

export interface AiToolSpec {
  name: string
  description: string
  /** JSON Schema for the tool's input. */
  input_schema: Record<string, unknown>
}

/** What a feature asks for; the main process renders the prompt template and adds routing. */
export interface AiRunRequest {
  /** `title` names a chat, `test` checks a connection and `ask` answers a question about words (routed as Word choice); none has routing of its own. */
  task: AiTask | 'title' | 'test' | 'ask'
  /** Values for the task's prompt template placeholders. */
  variables: Record<string, string>
  /** Earlier turns of a conversation, sent before the rendered user message (chat). */
  history?: AiMessage[]
  /**
   * Messages to send after the history instead of the rendered user message: an agent
   * continuing after tool calls. The template still supplies the system prompt.
   */
  continuation?: AiMessage[]
  /** Tools the model may call; the app runs them and starts the next run with the results. */
  tools?: AiToolSpec[]
  profileId?: string
  /** Use only profileId, never fall back to another model (connection tests). */
  profileOnly?: boolean
  maxTokens?: number
  /** File the run is about, recorded in the history. */
  source?: string | null
}

export type AiEvent =
  | { type: 'start'; profile: string; provider: string; provider_label: string; model: string; fallback: boolean; skipped: string[] }
  | { type: 'text'; text: string }
  | { type: 'usage'; input_tokens: number | null; output_tokens: number | null }
  | { type: 'done'; stop_reason: string | null }
  | { type: 'notice'; message: string }
  /** The model wants a tool run. input_error holds arguments that were not valid JSON. */
  | { type: 'tool_call'; id: string; name: string; input: Record<string, unknown>; input_error?: string }
  /** The finished turn in the provider's own format, for AiMessage.native. */
  | ({ type: 'assistant_message' } & AiNative)
  | { type: 'error'; kind: string; message: string; partial?: boolean }

/** Something the chat did, for the history all the Norn apps share. */
export interface AiUse {
  /** `chat` for an answer, or the tool used. */
  did: string
  /** One line for people. */
  summary: string
  /** The runs it took. */
  runs: string[]
  error?: string
}

export interface AiKeyStatus {
  name: SecretName
  /** A key is stored and can be decrypted. */
  set: boolean
  /** A key is stored but cannot be decrypted here (another user, machine or profile): enter it again. */
  unreadable: boolean
}

export interface AiSettingsState {
  config: AiConfig
  keys: AiKeyStatus[]
  compatBaseUrl: string
  ollamaUrl: string
  encryptionAvailable: boolean
  promptsDir: string
}

export const DEFAULT_OLLAMA_URL = 'http://127.0.0.1:11434'

// Quick tasks a local model handles well go to it first; the rest keep their order and fall back to it.
const LOCAL_FIRST: readonly string[] = ['analyze', 'lexical']

/**
 * Adds a profile for an Ollama model and puts it in every task's routing: first for
 * analysis and word choice, last elsewhere. The agent task only gets it when the model
 * can use tools. Returns the config unchanged if a profile for that model already exists.
 */
export function addOllamaProfile(config: AiConfig, model: string, canUseTools: boolean): AiConfig {
  if (config.profiles.some((profile) => profile.provider === 'ollama' && profile.model === model)) return config
  const taken = new Set(config.profiles.map((profile) => profile.id))
  const base = `ollama-${model.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase()}`
  let id = base
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`
  const routing = Object.fromEntries(Object.entries(config.routing).map(([task, ids]) => {
    if (task === 'agent' && !canUseTools) return [task, ids]
    return [task, LOCAL_FIRST.includes(task) ? [id, ...ids] : [...ids, id]]
  })) as AiConfig['routing']
  return {
    ...config,
    profiles: [...config.profiles, { id, label: `${model} (Ollama)`, provider: 'ollama', model, params: {} }],
    routing,
  }
}

/** Fills in missing pieces of a stored config (new tasks, removed profiles) from the defaults. */
export function normalizeAiConfig(raw: unknown): AiConfig {
  const value = (typeof raw === 'object' && raw !== null ? raw : {}) as Partial<AiConfig>
  const profiles = Array.isArray(value.profiles) && value.profiles.length > 0
    ? value.profiles.filter((profile) => profile && typeof profile.id === 'string' && PROVIDERS.some((p) => p.id === profile.provider))
      .map((profile) => ({ ...profile, label: profile.label || profile.id, model: profile.model ?? '', params: profile.params ?? {} }))
    : DEFAULT_AI_CONFIG.profiles
  const ids = new Set(profiles.map((profile) => profile.id))
  const routing = { ...DEFAULT_AI_CONFIG.routing }
  for (const task of Object.keys(routing) as (keyof AiConfig['routing'])[]) {
    const stored = value.routing?.[task]
    const list = Array.isArray(stored) ? stored : DEFAULT_AI_CONFIG.routing[task]
    routing[task] = list.filter((id) => ids.has(id))
  }
  return { profiles, routing }
}
