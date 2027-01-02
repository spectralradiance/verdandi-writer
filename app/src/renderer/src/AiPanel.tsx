import { type ReactNode, useCallback, useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from 'react'

import { insertDictation } from '@norn-apps/speech-listen'

import type { AiEvent, AiProfile, AiSettingsState, AiTask } from '../../shared/ai'
import { chatTitle } from '../../shared/chat'
import { samePath } from '../../shared/paths'
import type { AiServiceStatus } from '../../shared/ipc'
import { describeMetrics, measureText, type TextMetrics } from '../../shared/readability'
import type { WordInContext } from './editor/MarkdownEditor'
import { AiMarkdown } from './AiMarkdown'
import { ReadAloudMenu } from './ReadAloud'
import { READ_ROOT, type ReadingSource } from './readingSources'
import { AiStatusButton } from './AiStatus'
import type { AiPage } from './AiSettings'
import type { AgentHost } from './agentTools'
import { ATTACH_SCOPES, type AttachScope, type ActiveText, chatAttachment } from './chatAttachment'
import { AttachMenu } from './AttachMenu'
import { chatStore } from './chatStore'
import { ChatHistoryList, documentName } from './ChatHistoryList'
import { readPref, writePref } from './prefs'
import { errorMessage } from './target'
import { SPOKEN_NOTE, voiceChat } from './voice'
import type { VoiceMode } from './voice/voiceChat'
import { VoiceBar } from './VoiceBar'
import { ArrowLeft, AudioLines, Bot, History, Mic, Settings, SquarePen } from 'lucide-react'

export interface SectionMaterial {
  document: string
  section: string
  notes: string
  output: string
  documentNotes: string
  /** Where the draft goes: section `index` of the document at `path`. */
  target: { path: string; index: number }
}

/** What the AI panel can read from and write to, supplied by the app. */
export interface AiWorkspace {
  /** Short description of what is focused, for the panel header. */
  focus: { label: string; inSection: boolean } | null
  readActive(): (ActiveText & { document: string; section: string }) | null
  readSection(): Promise<SectionMaterial | null>
  currentWord(): WordInContext | null
  /** Shows a draft as suggested changes in that editor; how many, or null if it is no longer open. */
  suggestOutput(target: SectionMaterial['target'], text: string, label: string): number | 'locked' | 'own' | null
  /** Whether the open document takes only the writer's own words, and the switch; null when it can't say. */
  ownWords: { on: boolean; set: (on: boolean) => void } | null
  replaceWord(word: string): boolean
  /** The open document's outline, for structure analysis. */
  outline: { title: string; sections: number; markdown(): string } | null
  /** What the chat's agent mode can read and suggest edits to. */
  agent: AgentHost
}

interface RunState {
  id: string
  task: AiTask
  status: 'running' | 'done' | 'error' | 'cancelled'
  text: string
  start: Extract<AiEvent, { type: 'start' }> | null
  notices: string[]
  error: string | null
  usage: { input: number | null; output: number | null } | null
  metrics?: TextMetrics
  material?: SectionMaterial
  word?: string
  /** A finished draft has been shown in its editor as suggestions. */
  placed?: boolean
}

function reduce(state: RunState, event: AiEvent): RunState {
  switch (event.type) {
    case 'start':
      return { ...state, start: event, text: '' }
    case 'text':
      return { ...state, text: state.text + event.text }
    case 'usage':
      return { ...state, usage: { input: event.input_tokens, output: event.output_tokens } }
    case 'done':
      return { ...state, status: 'done' }
    case 'notice':
      return { ...state, notices: [...state.notices, event.message] }
    case 'error':
      return { ...state, status: event.kind === 'cancelled' ? 'cancelled' : 'error', error: event.message }
    case 'tool_call':
    case 'assistant_message':
      // Only agent runs (the chat) use tools.
      return state
  }
}

/** Parses "word — note" lines from a word-choice run. */
export function parseSuggestions(text: string): { word: string; note: string }[] {
  return text
    .split('\n')
    .map((line) => line.trim().replace(/^[-*•\d.)\s]+/, ''))
    .filter(Boolean)
    .map((line) => {
      const match = /^(.+?)\s+[—–-]\s+(.*)$/.exec(line) ?? /^(.+?):\s+(.*)$/.exec(line)
      return match ? { word: match[1].replace(/\*+/g, '').trim(), note: match[2].trim() } : { word: line.replace(/\*+/g, ''), note: '' }
    })
    .filter((suggestion) => suggestion.word.length > 0 && suggestion.word.length < 40)
}

const WORD_INSTRUCTIONS = [
  { id: 'vary', label: 'Alternatives', text: 'Offer varied alternatives that keep the meaning.' },
  { id: 'stronger', label: 'Stronger / more precise', text: 'Prefer stronger, more precise and concrete words than the original.' },
  { id: 'theme', label: 'Fits the theme', text: 'Prefer words that suit the theme and imagery of the paragraph.' },
] as const

type PanelView = 'tools' | 'chat'

const TOOLS_MODEL_PREF = 'aiToolsModel'

/** The model a chat or the Tools tab uses: one chosen model, never a routing order, so nothing falls back. */
function ModelPicker({ value, onChange, profiles, configured, disabled }: {
  value: string | null
  onChange: (profileId: string) => void
  profiles: AiProfile[]
  configured: (providerId: string) => boolean
  disabled?: boolean
}) {
  const known = profiles.some((profile) => profile.id === value)
  return (
    <label className="ai-field">
      <select aria-label="Model" value={known ? value! : ''} disabled={disabled} onChange={(event) => onChange(event.target.value)}
        title={disabled ? 'The model can be changed once the reply has finished' : 'Model'}>
        {!known && <option value="" disabled>{value ? 'Its model was removed: choose one…' : 'Choose a model…'}</option>}
        {profiles.map((profile) => (
          <option key={profile.id} value={profile.id}>
            {profile.label}{configured(profile.provider) ? '' : ' — not set up'}
          </option>
        ))}
      </select>
    </label>
  )
}

interface AiPanelProps {
  workspace: AiWorkspace
  status: AiServiceStatus | null
  /** Opens Settings at one of its AI pages. */
  onOpenSettings: (page: AiPage) => void
  /** Reads rendered replies aloud (from the right-click menu). */
  onReadAloud?: (source: ReadingSource) => void
  /** Not 0: show the chat, attaching the text, with the cursor in the message box; `onChatOpened` then says it has. */
  chatRequest?: number
  onChatOpened?: () => void
}

export function AiPanel({ workspace, status, onOpenSettings, onReadAloud, chatRequest = 0, onChatOpened }: AiPanelProps) {
  const providers = status?.health?.providers ?? []
  const [settings, setSettings] = useState<AiSettingsState | null>(null)
  // The Tools tab's model, remembered between sessions. Each chat keeps its own (chatStore).
  const [profileId, setProfileIdState] = useState(() => readPref(TOOLS_MODEL_PREF) ?? '')
  const setProfileId = (id: string) => {
    writePref(TOOLS_MODEL_PREF, id || null)
    setProfileIdState(id)
  }
  const [instruction, setInstruction] = useState<(typeof WORD_INSTRUCTIONS)[number]['id']>('vary')
  const [run, setRun] = useState<RunState | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [view, setViewState] = useState<PanelView>(() => (readPref('aiView') === 'chat' ? 'chat' : 'tools'))
  const log = useRef(new Map<string, AiEvent[]>())
  const current = useRef<string | null>(null)
  // Draft runs still streaming, by run id: where their result goes once done.
  const drafts = useRef(new Map<string, SectionMaterial>())

  const refreshSettings = useCallback(() => window.verdandi.ai.settings().then(setSettings), [])

  useEffect(() => {
    void refreshSettings()
    // Settings saved elsewhere (the AI settings dialog) replace this copy, so it never goes stale.
    return window.verdandi.ai.onSettings(setSettings)
  }, [refreshSettings])

  /** Puts a finished draft into its editor as suggestions, after a restore point is saved to History. */
  const placeDraft = (runId: string, material: SectionMaterial, text: string) => {
    drafts.current.delete(runId)
    const count = workspace.suggestOutput(material.target, `${text.trim()}\n`, `Draft output · ${material.section}`)
    setRun((state) => (state && state.id === runId ? { ...state, placed: typeof count === 'number' } : state))
    setMessage(count === null
      ? 'That editor is no longer open, so the draft is not shown there. Open it and click “Suggest in the editor”.'
      : count === 'locked'
        ? 'The text is locked, so the draft is not shown there. Unlock it in Layers and click “Suggest in the editor”.'
      : count === 'own'
        ? 'This document takes only your own words, so the draft is not shown there.'
      : count === 0
        ? 'The draft matches the current output; there is nothing to change.'
        : `${count} suggested change${count === 1 ? '' : 's'} in the editor: ✓ or ✕ on each, or Accept all. The text before is in History.`)
  }

  const draftFinished = useEffectEvent((runId: string) => {
    const material = drafts.current.get(runId)
    const text = (log.current.get(runId) ?? []).map((event) => (event.type === 'text' ? event.text : '')).join('')
    if (material && text.trim()) placeDraft(runId, material, text)
  })

  // Events can arrive before run() resolves with the id, so every run's events are kept.
  useEffect(() => window.verdandi.ai.onEvent((runId, event) => {
    const events = log.current.get(runId) ?? []
    events.push(event)
    log.current.set(runId, events)
    if (runId === current.current) {
      setRun((state) => (state && state.id === runId ? reduce(state, event) : state))
      if (event.type === 'done') draftFinished(runId)
    }
  }), [])

  const start = async (task: AiTask, variables: Record<string, string>, extra: Partial<RunState>) => {
    setMessage(null)
    if (!profiles.some((profile) => profile.id === profileId)) {
      setMessage('Choose a model first.')
      return
    }
    try {
      // The chosen model only: no routing order and no fallback.
      const id = await window.verdandi.ai.run({ task, variables, profileId, profileOnly: true })
      current.current = id
      const initial: RunState = { id, task, status: 'running', text: '', start: null, notices: [], error: null, usage: null, ...extra }
      const state = (log.current.get(id) ?? []).reduce(reduce, initial)
      setRun(state)
      if (extra.material) {
        drafts.current.set(id, extra.material)
        // A run that finished before its id came back missed the listener's hand-off.
        if (state.status === 'done' && state.text.trim()) placeDraft(id, extra.material, state.text)
      }
    } catch (error) {
      setMessage(errorMessage(error))
    }
  }

  const draftOutput = async () => {
    const material = await workspace.readSection()
    if (!material) {
      setMessage('Click into a document first.')
      return
    }
    if (!material.notes.trim()) {
      setMessage('This section has no notes or other layers yet, so there is nothing to draft from.')
      return
    }
    const { document, section, notes, output, documentNotes } = material
    void start('synthesize', { document, section, notes, output, documentNotes }, { material })
  }

  const analyze = () => {
    const active = workspace.readActive()
    const text = active?.selection.trim() ?? ''
    if (!active || !text) {
      setMessage('Select a passage first. For a whole document, open its statistics: they have an AI review.')
      return
    }
    const metrics = measureText(text)
    void start('analyze', {
      document: active.document,
      section: active.section ? `Section: ${active.section}` : '',
      text,
      metrics: describeMetrics(metrics),
    }, { metrics })
  }

  const suggestWords = () => {
    const found = workspace.currentWord()
    if (!found) {
      setMessage('Put the cursor on a word (or select one) first.')
      return
    }
    const chosen = WORD_INSTRUCTIONS.find((option) => option.id === instruction) ?? WORD_INSTRUCTIONS[0]
    void start('lexical', { word: found.word, sentence: found.context, paragraph: found.context, instruction: chosen.text }, { word: found.word })
  }

  const [seenRequest, setSeenRequest] = useState(0)
  if (chatRequest !== seenRequest) {
    setSeenRequest(chatRequest)
    if (chatRequest) setViewState('chat')
  }
  const setView = (next: PanelView) => {
    writePref('aiView', next)
    setViewState(next)
  }

  const configured = (providerId: string) => providers.find((provider) => provider.id === providerId)?.configured ?? false
  const profiles = settings?.config.profiles ?? []
  const running = run?.status === 'running'
  const provenance = run?.start
    ? `${run.start.provider_label} · ${run.start.model || 'default model'}${run.start.fallback ? ' · fallback' : ''}`
    : ''

  const statusButton = <AiStatusButton status={status} onOpen={() => onOpenSettings('ai-status')} />

  return (
    <div className="lexical-panel ai-panel" aria-label="AI">
      <div className="lexical-tabs ai-tabs" role="tablist" aria-label="AI view">
        {(['tools', 'chat'] as const).map((id) => (
          <button key={id} type="button" role="tab" aria-selected={view === id} onClick={() => setView(id)}>
            {id === 'tools' ? 'Tools' : 'Chat'}
          </button>
        ))}
        <button type="button" className="icon-button ai-settings-button" onClick={() => onOpenSettings('ai-profiles')}
          title="AI settings: status, keys, models, routing, prompts" aria-label="AI settings"><Settings size={14} aria-hidden="true" /></button>
      </div>

      {view === 'chat' ? (
        <AiChat workspace={workspace} profiles={profiles} configured={configured} statusButton={statusButton} onReadAloud={onReadAloud}
          request={chatRequest} onOpened={onChatOpened} />
      ) : (
        <>
        <div className="lexical-body">
          <p className="lexical-hint">{workspace.focus ? `Working on: ${workspace.focus.label}` : 'Click into a document to work on it.'}</p>

          {workspace.ownWords && (
            <label className="ai-own-words" title="Kept with the document. The AI can still answer questions, find what is missing and check facts">
              <input type="checkbox" checked={workspace.ownWords.on} onChange={(event) => workspace.ownWords?.set(event.target.checked)} />
              <span>My words only <small>The AI can’t put words into this document. What you write or paste isn’t checked.</small></span>
            </label>
          )}
          <div className="ai-actions">
            <button type="button" onClick={() => void draftOutput()} disabled={running || !workspace.focus?.inSection || workspace.ownWords?.on}
              title="Write this section’s output from its notes; the changes appear in the editor as suggestions to accept or reject">
              Draft output from notes
            </button>
            <button type="button" onClick={analyze} disabled={running}
              title="Editorial feedback on the selected passage: tone, clarity, readability and style. For a whole document, see Statistics → AI review">
              Feedback on selection
            </button>
            <div className="ai-word-row">
              <button type="button" onClick={suggestWords} disabled={running} title="For the word at the cursor">Word choice</button>
              <select value={instruction} onChange={(event) => setInstruction(event.target.value as typeof instruction)} aria-label="Kind of suggestions">
                {WORD_INSTRUCTIONS.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
              </select>
            </div>
          </div>

          {message && <p className="lexical-message">{message}</p>}

          {run && (
            <ReadAloudMenu onReadAloud={onReadAloud}>
            <section className="ai-result" {...{ [READ_ROOT]: '' }}>
              <div className="ai-provenance">
                {run.start ? provenance : running ? 'Starting…' : ''}
                {running && <button type="button" className="link-button" onClick={() => void window.verdandi.ai.cancel(run.id)}>Cancel</button>}
              </div>
              {run.start && run.start.skipped.length > 0 && (
                <p className="lexical-hint" title={run.start.skipped.join('\n')}>Skipped: {run.start.skipped.map((entry) => entry.split(':')[0]).join(', ')}</p>
              )}
              {run.notices.map((notice, index) => <p key={index} className="lexical-hint">{notice}</p>)}

              {run.task === 'analyze' && run.metrics && <MetricsTable metrics={run.metrics} />}

              {run.task === 'lexical' ? (
                <div className="chips ai-suggestions">
                  {parseSuggestions(run.text).map((suggestion) => (
                    <span key={suggestion.word} className="chip" title={suggestion.note}>
                      <button type="button" onClick={() => setMessage(suggestion.note || suggestion.word)}>{suggestion.word}</button>
                      <button type="button" className="chip-replace" disabled={workspace.ownWords?.on} title={`Replace “${run.word}” with “${suggestion.word}”`}
                        onClick={() => setMessage(workspace.replaceWord(suggestion.word) ? null : 'Put the cursor back on the word to replace it.')}>↵</button>
                    </span>
                  ))}
                </div>
              ) : (
                run.text && <AiMarkdown text={run.text} />
              )}

              {run.task === 'synthesize' && run.status === 'done' && run.material && run.text.trim() && (
                <button type="button" onClick={() => run.material && placeDraft(run.id, run.material, run.text)}
                  title="Show the draft as suggested changes again, replacing any still waiting">
                  {run.placed ? 'Suggest again' : 'Suggest in the editor'}
                </button>
              )}
              {run.error && <p className="lexical-message status-error">{run.error}</p>}
              {run.usage && (run.usage.input !== null || run.usage.output !== null) && (
                <p className="lexical-hint">{run.usage.input ?? '?'} tokens in · {run.usage.output ?? '?'} out</p>
              )}
            </section>
            </ReadAloudMenu>
          )}
        </div>
        <footer className="ai-footer">
          <div className="ai-footer-line">
            {statusButton}
            <ModelPicker value={profileId} onChange={setProfileId} profiles={profiles} configured={configured} />
          </div>
        </footer>
        </>
      )}

    </div>
  )
}

function AiChat({ workspace, profiles, configured, statusButton, onReadAloud, request, onOpened }: {
  workspace: AiWorkspace
  profiles: AiProfile[]
  configured: (providerId: string) => boolean
  /** Whether the AI is on, among the message's options. */
  statusButton: ReactNode
  onReadAloud?: (source: ReadingSource) => void
  /** Not 0: attach the text and put the cursor in the message box, then call `onOpened`. */
  request: number
  onOpened?: () => void
}) {
  const chat = useSyncExternalStore(chatStore.subscribe, chatStore.snapshot)
  const [draft, setDraft] = useState('')
  const [attach, setAttach] = useState(true)
  const [agent, setAgentState] = useState(() => readPref('aiAgent') === 'on')
  const [showHistory, setShowHistory] = useState(false)
  const composer = useRef<HTMLTextAreaElement>(null)
  const [seenRequest, setSeenRequest] = useState(0)
  if (request !== seenRequest) {
    setSeenRequest(request)
    if (request) {
      setAttach(true)
      setShowHistory(false)
    }
  }
  const opened = useEffectEvent(() => onOpened?.())
  useEffect(() => {
    if (!request) return
    composer.current?.focus()
    opened()
  }, [request])
  const log = useRef<HTMLDivElement>(null)
  const busy = chat.busy
  const active = useActiveText(workspace)
  const [scope, setScopeState] = useState<AttachScope>(() => ATTACH_SCOPES.find((item) => item === readPref('aiAttachScope')) ?? 'layer')
  const setScope = (next: AttachScope) => {
    writePref('aiAttachScope', next)
    setScopeState(next)
  }
  const attachment = chatAttachment(active, scope, workspace.focus?.label ?? null)
  /** Said by the title when the chat isn't the open document's. */
  const about = chat.turns.length === 0 || !chat.place || (chat.document && samePath(chat.document, chat.place)) ? null
    : chat.document ? documentName(chat.document) : 'no document yet'
  const hasModel = profiles.some((profile) => profile.id === chat.profileId)

  const setAgent = (on: boolean) => {
    writePref('aiAgent', on ? 'on' : null)
    setAgentState(on)
  }

  // Follow the reply as it streams in.
  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight })
  }, [chat.turns])

  /** Sends a message, typed or spoken; false if it can't be sent now. */
  const sendMessage = (message: string, spoken: boolean): boolean => {
    if (!message || chatStore.snapshot().busy || !hasModel) return false
    const active = workspace.readActive()
    const attached = attach ? chatAttachment(active, scope, workspace.focus?.label ?? null) : null
    const variables = { document: active?.document ?? '', section: active?.section ? `Section: ${active.section}` : '', context: [attached?.context, spoken && SPOKEN_NOTE].filter(Boolean).join('\n\n') }
    setShowHistory(false)
    void chatStore.send(message, variables, { contextLabel: attached?.sentLabel, agent: agent ? workspace.agent : null })
    return true
  }

  const send = () => {
    if (sendMessage(draft.trim(), false)) setDraft('')
  }

  /** Puts dictated words where the cursor is in the message box. */
  const dictate = (words: string): boolean => {
    const box = composer.current
    const next = insertDictation(draft, box?.selectionStart ?? draft.length, box?.selectionEnd ?? draft.length, words)
    setDraft(next.text)
    // The cursor goes after them, once the box holds them.
    requestAnimationFrame(() => composer.current?.setSelectionRange(next.caret, next.caret))
    return true
  }

  const voiceMode = useSyncExternalStore(voiceChat.subscribe, voiceChat.snapshot).mode
  // The microphone stays on across renders, and uses what is attached and written by then.
  const take = useRef({ talk: (text: string) => sendMessage(text, true), dictate })
  useEffect(() => {
    take.current = { talk: (text) => sendMessage(text, true), dictate }
  })
  const toggleVoice = (mode: VoiceMode) => {
    if (voiceMode === mode) voiceChat.finish()
    else void voiceChat.start(mode, (text) => take.current[mode](text))
  }
  // Never on out of sight.
  useEffect(() => () => voiceChat.stop(), [])

  return (
    <div className="ai-chat">
      <ReadAloudMenu onReadAloud={onReadAloud}>
      <div className="ai-chat-log" ref={log} {...{ [READ_ROOT]: '' }}>
        {showHistory && <ChatHistoryList document={chat.place} currentId={chat.id} saves={chat.saves} busy={busy} onOpened={() => setShowHistory(false)} />}
        {!showHistory && chat.turns.length === 0 && (
          <p className="lexical-hint">
            Ask about the text you are working on: feedback, ideas, wording. The paperclip chooses what
            goes with each message; the line under the message box shows exactly what is sent, and selected text always goes
            first. Each document has its own chats, saved as you go; History lists them, and all the others. With the robot (Agent) on, it can also read your open files,
            search the workspace and suggest edits, which appear in the editor for you to accept or reject.
          </p>
        )}
        {!showHistory && chat.turns.map((turn, index) => (
          <div key={index} className={`ai-chat-turn ai-chat-${turn.role}`}>
            {turn.role === 'user' ? (
              <>
                <div className="ai-chat-bubble">{turn.text}</div>
                {(turn.context || turn.agent) && (
                  <span className="ai-chat-meta">{[turn.agent ? 'agent' : '', turn.context ?? ''].filter(Boolean).join(' · ')}</span>
                )}
              </>
            ) : (
              <>
                <span className="ai-chat-meta">
                  {turn.provenance ?? (turn.status === 'running' ? 'Starting…' : '')}
                  {turn.status === 'cancelled' && ' · stopped'}
                </span>
                {turn.parts.map((part, partIndex) => part.type === 'text'
                  ? <AiMarkdown key={partIndex} text={part.text} />
                  : <div key={partIndex} className={`ai-chat-tool${part.isError ? ' status-error' : ''}`}>↳ {part.summary}</div>)}
                {turn.status === 'running' && turn.provenance && turn.parts.at(-1)?.type !== 'text' && <span className="ai-chat-meta">{turn.notice ?? 'Working…'}</span>}
                {turn.status === 'error' && turn.error && <p className="lexical-message status-error">{turn.error}</p>}
              </>
            )}
          </div>
        ))}
      </div>
      </ReadAloudMenu>
      <form className="ai-chat-composer" onSubmit={(event) => { event.preventDefault(); send() }}
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || !voiceMode) return
          event.stopPropagation()
          voiceChat.finish()
        }}>
        <div className="ai-chat-bar">
          <button type="button" className="icon-button" aria-expanded={showHistory} onClick={() => setShowHistory((shown) => !shown)}
            aria-label={showHistory ? 'Back to the chat' : 'Chat history'}
            title={showHistory ? 'Back to the chat' : 'History: this document’s chats, or all of them; open one to read or continue it'}>
            {showHistory ? <ArrowLeft size={15} aria-hidden="true" /> : <History size={15} aria-hidden="true" />}
          </button>
          <span className="ai-chat-title" title={showHistory || !about ? undefined : chat.document ? `This chat is about “${about}”` : 'From before chats belonged to documents: your next message puts it with this one'}>{showHistory ? 'History' : chat.turns.length > 0 ? chatTitle(chat.turns, chat.name) : 'New Chat'}{!showHistory && about ? ` · ${about}` : ''}</span>
          <button type="button" className="icon-button" disabled={chat.turns.length === 0 && !showHistory}
            onClick={() => { chatStore.clear(); setShowHistory(false) }} aria-label="New chat" title="New chat about this document; this one stays in History">
            <SquarePen size={15} aria-hidden="true" />
          </button>
        </div>
        <VoiceBar />
        <textarea
          ref={composer}
          value={draft}
          rows={3}
          placeholder="Message… (Enter to send, Shift+Enter for a new line)"
          aria-label="Chat message"
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault()
              send()
            }
          }}
        />
        {attach && (
          <div className={`ai-chat-attachment ai-chat-attachment-${attachment.kind}`}
            title={attachment.kind === 'none' ? undefined : `Sent with each message: ${attachment.label} (${attachment.detail})`}>
            <span className="ai-chat-attachment-label">{attachment.label}</span>
            {attachment.detail && <span className="ai-chat-attachment-detail">{attachment.detail}</span>}
          </div>
        )}
        <div className="ai-chat-controls">
          <div className="ai-chat-options">
            <AttachMenu scope={attach ? scope : null} place={active?.place ?? null}
              onChoose={(next) => { setAttach(next !== null); if (next) setScope(next) }} />
            <button type="button" className="icon-button ai-chat-option" aria-pressed={agent} aria-label="Agent" onClick={() => setAgent(!agent)}
              title={`Agent ${agent ? 'on' : 'off'}: lets the model read open files, search the workspace and suggest edits (needs a model that can use tools)`}>
              <Bot size={16} aria-hidden="true" />
            </button>
            <button type="button" className="icon-button ai-chat-option" aria-pressed={voiceMode === 'dictate'} aria-label="Dictate" onClick={() => toggleVoice('dictate')}
              title={voiceMode === 'dictate' ? 'Stop dictating' : 'Dictate: what you say goes in the message box. It is written down on this computer'}>
              <Mic size={16} aria-hidden="true" />
            </button>
            <button type="button" className="icon-button ai-chat-option" aria-pressed={voiceMode === 'talk'} aria-label="Talk" onClick={() => toggleVoice('talk')}
              disabled={!hasModel && voiceMode !== 'talk'}
              title={voiceMode === 'talk' ? 'Stop talking' : hasModel ? 'Talk: say something, and the reply is spoken. Your voice stays on this computer; the words go to the chat’s model' : 'Choose a model for this chat first'}>
              <AudioLines size={16} aria-hidden="true" />
            </button>
            {statusButton}
          </div>
          <ModelPicker value={chat.profileId} onChange={(id) => chatStore.setProfile(id)} profiles={profiles} configured={configured} disabled={busy} />
          {busy
            ? <button type="button" onClick={() => chatStore.cancel()}>Stop</button>
            : <button type="submit" className="primary" disabled={!draft.trim() || !hasModel} title={hasModel ? undefined : 'Choose a model for this chat first'}>Send</button>}
        </div>
      </form>
    </div>
  )
}

function MetricsTable({ metrics }: { metrics: TextMetrics }) {
  const rows: [string, string][] = [
    ['Words / sentences', `${metrics.words} / ${metrics.sentences}`],
    ['Average sentence', `${metrics.averageSentenceWords} words (spread ${metrics.sentenceSpread})`],
    ['Long sentences', String(metrics.longSentences)],
    ['Reading ease', `${metrics.readingEase} (grade ${metrics.gradeLevel})`],
  ]
  if (metrics.repeated.length) rows.push(['Repeated', metrics.repeated.map((item) => `${item.word} ×${item.count}`).join(', ')])
  return (
    <dl className="facts ai-metrics">
      {rows.map(([label, value]) => (
        <div key={label} className="fact-row">
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  )
}

/**
 * The place and selection "Attach" would send from now, kept current as the selection or focused file changes.
 * Reads after the editor settles (selection changes, typing, clicks), not on every keystroke.
 */
function useActiveText(workspace: AiWorkspace): ActiveText | null {
  const [active, setActive] = useState<ActiveText | null>(() => workspace.readActive())
  const refresh = useEffectEvent(() => setActive(workspace.readActive()))
  const focusLabel = workspace.focus?.label

  useEffect(() => {
    let timer = 0
    const update = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(refresh, 200)
    }
    update()
    document.addEventListener('selectionchange', update)
    document.addEventListener('keyup', update)
    document.addEventListener('mouseup', update)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('selectionchange', update)
      document.removeEventListener('keyup', update)
      document.removeEventListener('mouseup', update)
    }
  }, [focusLabel])

  return active
}
