// Contracts shared by the main process, preload script and renderer.

/** A graphics card, as nvidia-smi reports it (app/src/main/gpu.ts). */
export interface GpuDevice {
  index: number
  name: string
  memory_total_mb: number
  memory_used_mb: number
  memory_free_mb: number
  driver_version: string
}

export interface GpuStatus {
  available: boolean
  devices: GpuDevice[]
  error: string | null
}

export interface ProviderStatus {
  id: string
  label: string
  kind: 'cloud' | 'local'
  configured: boolean
  detail: string | null
}

/** What the AI can use now: the graphics card and the providers. */
export interface AiHealth {
  gpu: GpuStatus
  providers: ProviderStatus[]
}

/** A model Ollama has on disk (app/src/main/ollama.ts). */
export interface OllamaModel {
  name: string
  sizeBytes: number
  modifiedAt: string
  family: string | null
  /** As Ollama states it, e.g. "8.2B". */
  parameterSize: string | null
  /** e.g. "Q4_K_M". */
  quantization: string | null
  format: string | null
  /** The most the model can take, in tokens. */
  contextLength: number | null
  /** e.g. completion, tools, thinking, vision, embedding. */
  capabilities: string[]
  /** Set while the model is in memory. */
  loaded: { vramBytes: number; sizeBytes: number; expiresAt: string | null } | null
}

export interface OllamaStatus {
  url: string
  reachable: boolean
  version: string | null
  error: string | null
  models: OllamaModel[]
  /** Downloads in progress, by model name. */
  pulling: OllamaPullProgress[]
}

export interface OllamaPullProgress {
  name: string
  status: string
  completed: number | null
  total: number | null
  state: 'running' | 'done' | 'error' | 'cancelled'
  error?: string
}

/** On from launch, until turned off in Settings. */
export type AiServiceState = 'online' | 'stopped'

export interface AiServiceStatus {
  state: AiServiceState
  /** Null until first looked at, and while off. */
  health: AiHealth | null
  error: string | null
}

/** What the menu bar asks the window to do (the same things its shortcuts do). */
/** The height of the window's title bar, in CSS pixels: the page's bar and the system's window buttons. */
export const TITLE_BAR_HEIGHT = 38

/** CSS colors (`#rrggbb` or `rgb()`) for the window buttons the system draws over the title bar. */
export interface TitleBarColors {
  color: string
  symbolColor: string
}

export type MenuCommand = 'settings' | 'toggleSidebar' | 'search' | 'words' | 'lexicon' | 'ai' | 'notes' | 'toggleLive' | 'focus' | 'reading' | 'jot'

/** The menu items that are switches, and whether each is on. */
/** What the right-click menu for text offers (textMenu.ts). */
export interface TextMenuOptions {
  /** The word or short phrase to open in the dictionary, if any. */
  word: string | null
  /** Cut and Paste apply. */
  editable: boolean
  /** Something is selected, so Cut and Copy apply. */
  selection: boolean
  /** Offer Read aloud from here (start), Stop reading aloud (stop), or neither. */
  readAloud?: 'start' | 'stop' | null
}

/** The spell checker's setup, for the Spelling settings page. */
export interface SpellingState {
  /** Languages the checker can use; empty where the system chooses (macOS). */
  available: string[]
  /** The language used when none is chosen, if the checker has it. */
  systemLanguage: string | null
  /** Words added to the personal dictionary, sorted. */
  words: string[]
}

export type MenuState = Partial<Record<'toggleLive' | 'focus' | 'reading', boolean>>

export interface WorkspaceState {
  roots: string[]
  /** A document Verdandi was asked to open (named when it was started), once. */
  open?: string | null
}

export type TextEncodingName = 'utf-8' | 'utf-8-bom' | 'utf-16le' | 'utf-16be' | 'windows-1252'
export type LineEnding = '\n' | '\r\n' | '\r'

/** How a file was stored on disk, so saving can restore it exactly. */
export interface TextFormat {
  encoding: TextEncodingName
  eol: LineEnding
  mixedEol: boolean
}

export interface TextDocument {
  path: string
  /** Always uses "\n" line breaks; `format` records what the file really uses. */
  text: string
  format: TextFormat
  /** null when the file does not exist yet (read with `allowMissing`). */
  mtimeMs: number | null
  size: number
  /** A document folder shown as one text (PLAN.md §3c); `mtimeMs` then changes when any of its files does. */
  folder?: boolean
  /** A document folder's layers, in order. A one-file document has its notes alone. */
  layers?: Layer[]
  /** A document folder's layers that can't be edited (`output` is the text itself). */
  locked?: string[]
  /** A document folder's sections' fields (under `sections` in its main file, besides `heading`), by section id. */
  fields?: Record<string, Record<string, unknown>>
  /** A document folder whose files share sections, or are each a text of their own (shown as one section). */
  structure?: 'whole' | 'sections'
  /** A document folder whose units show a status and a reading mark (`track-units: true`). */
  trackUnits?: boolean
  /** The AI can’t put words into this document (`my-words-only: true`). */
  ownWords?: boolean
  /** A document folder's comments, by layer. */
  comments?: LayerComments
  /** When a document folder's files last changed: the latest of them. */
  modifiedMs?: number
  /** Headings in a layer file that match no section: kept in the file, not in the text. */
  strays?: { layer: string; name: string }[]
  /** Names under `sections` in the main file that match no heading. */
  orphanFields?: string[]
  /** Set when opening the document converted it from the earlier format: where the earlier files are now, in its folder. */
  converted?: string
}

export interface WriteRequest {
  path: string
  text: string
  format: TextFormat
  /**
   * The mtime the document was loaded or last saved with; a mismatch means someone
   * else changed the file. null means the file is expected not to exist yet.
   */
  expectedMtimeMs: number | null
  force?: boolean
  /** A document folder's comments, by layer; left out, the files keep theirs. */
  comments?: LayerComments
}

/** A folder's contents for the sidebar: subfolders and text files, in display order. */
/** A writing session from a document's record, with its place in the file. */
export type KeptSession = SessionRecord & { at: number }

export interface FolderListing {
  folders: string[]
  files: string[]
  /** The folder is itself a document folder (its main file is named after it). */
  document?: boolean
  /** Which of `files` are document folders. */
  documents: string[]
  /** The marks of the articles among `files` (whole documents that track their status), by name. */
  articles?: Record<string, Record<string, unknown>>
  /** The folder’s own marks, when it is itself such an article. */
  article?: Record<string, unknown> | null
}

export type WriteResult =
  /**
   * `text`: for a document folder, the saved text with ids given to new sections'
   * markers; the editor takes it if nothing was typed meanwhile. `fields`: the
   * sections' fields by their ids as saved.
   */
  | { ok: true; mtimeMs: number; size: number; format: TextFormat; notice: string | null; text?: string; fields?: Record<string, Record<string, unknown>> }
  | { ok: false; reason: 'conflict'; diskMtimeMs: number }

export interface DictionarySense {
  glosses: string[]
  examples: { text: string; translation?: string }[]
}

export interface DictionaryEntry {
  id: number
  word: string
  pos: string | null
  etymology: string | null
  senses: DictionarySense[]
  ipa: string[]
  synonyms: string[]
  antonyms: string[]
  derived: string[]
  related: string[]
}

export interface DictionarySearchResult {
  word: string
  pos: string | null
  gloss: string
}

/** Progress of building the dictionary from Wiktionary (a large download, streamed straight into the database). */
export interface DictionaryDownload {
  state: 'idle' | 'downloading' | 'indexing' | 'done' | 'error'
  received: number
  total: number | null
  entries: number
  error: string | null
}

export interface DictionaryStatus {
  available: boolean
  path: string | null
  error: string | null
}

/** A word saved to the personal lexicon (one Markdown file per word). */
export interface LexiconEntry {
  word: string
  definition: string
  tags: string[]
  synonyms: string[]
  /** The sentence the word was found in. */
  context: string
  /** File the word was saved from, if any. */
  source: string | null
  /** ISO date. */
  added: string
  /** Free-form notes (the body of the Markdown file). */
  note: string
}

import type { WordAnswer } from './wordQuestion'
import type { LayerComments } from './comments'
import type { ChatSummary, SavedChat } from './chat'
import type { HfModel, HfVariant } from './localModels'
import type { FieldChange, Layer, LayerChange } from './layers'
import type { StyleMetrics, StylePoint } from './analysis'
import type { SavedView } from './views'
import type { AiConfig, AiEvent, AiMessage, AiRunRequest, AiSettingsState, AiUse, SecretName } from './ai'
import type { Preferences } from './preferences'
import type { DriveKind } from './drives'
import type { SyncSnapshot } from './sync'
import type { NotesEvent, NotesMode, NotesPassage, NotesResults, NotesState } from './notesAsk'
import type { SessionRecord } from './sessions'

export interface SearchHit {
  path: string
  /** 1-based line where the matching paragraph starts. */
  line: number
  /** Excerpt with matches wrapped in MATCH_START … MATCH_END (see main/searchIndex.ts). */
  snippet: string
}

export interface DailyWords {
  /** Local date, YYYY-MM-DD. */
  day: string
  /** Net words added (negative when more were cut). */
  notes: number
  output: number
}

export interface SectionStats {
  /** The section's heading; null for text before the first heading. */
  title: string | null
  /** 1-based line of the heading. */
  line: number
  /** Whether the section has any text besides its heading and notes. */
  hasText: boolean
  /** Words in every layer together. */
  notesWords: number
  /** Words in each layer that has any. */
  layerWords: Record<string, number>
  outputWords: number
}

/** One section's vocabulary and grammar measures now, and its history (one point per day). */
export interface SectionStyle {
  /** Its id in a document folder, else `title:` and its title. */
  key: string
  title: string
  /** 1-based line its heading or marker is on. */
  line: number
  /** Long enough to measure (short texts give numbers that mean little). */
  measured: boolean
  metrics: StyleMetrics
  history: StylePoint[]
}

export interface StyleReport {
  sections: SectionStyle[]
  document: SectionStyle
}

export interface DocumentStats {
  sections: SectionStats[]
  /** The document's layers, in order: its notes alone, for a one-file document. */
  layers: string[]
  notesWords: number
  layerWords: Record<string, number>
  outputWords: number
  /** ISO time the file last changed. */
  modified: string | null
  /** Output word goal, if set. */
  goal: number | null
}

export interface SnapshotEntry {
  id: string
  /** ISO time the version was captured. */
  at: string
  words: number
  chars: number
  /** Set for manual snapshots; null for automatic ones. */
  label: string | null
}

export type ExportContent = 'output' | 'notes' | `layer:${string}`

export interface ExportOptions {
  format: 'md' | 'html' | 'pdf'
  /**
   * The text itself (`output`), every layer under each section's title (`notes`),
   * or one layer (`layer:outline`).
   */
  content: ExportContent
  includeTitle: boolean
}

export interface ExportOutcome {
  path: string
  sections: number
  /** Sections left out because they have nothing to export. */
  skipped: string[]
}

export interface SearchStatus {
  files: number
  indexing: boolean
  done: number
  total: number
  /** True once a full pass has completed this session. */
  ready: boolean
}

/** Exposed to the renderer as `window.verdandi` by the preload script. */
export interface VerdandiApi {
  preferences: {
    get(): Promise<Preferences>
    save(preferences: Preferences): Promise<Preferences>
  }
  /** The system spell checker that underlines words in editable text. */
  spelling: {
    state(): Promise<SpellingState>
    /** Adds a word to the personal dictionary and returns the dictionary. */
    addWord(word: string): Promise<string[]>
    /** Takes a word out of the personal dictionary and returns the dictionary. */
    removeWord(word: string): Promise<string[]>
  }
  aiService: {
    getStatus(): Promise<AiServiceStatus>
    getLogs(): Promise<string[]>
    start(): Promise<void>
    stop(): Promise<void>
    onStatus(listener: (status: AiServiceStatus) => void): () => void
  }
  workspace: {
    get(): Promise<WorkspaceState>
    addRoot(): Promise<WorkspaceState>
    removeRoot(path: string): Promise<WorkspaceState>
    /** The workspace changed from outside: Verdandi was started again, or the menu opened, folders or files. */
    onChanged(listener: (state: WorkspaceState) => void): () => void
    /** A command chosen in the menu bar. */
    onMenuCommand(listener: (command: MenuCommand) => void): () => void
  }
  /** The window's own title bar, drawn by the page (the system draws only its window buttons). */
  window: {
    /** `process.platform`: macOS keeps its menu at the top of the screen and its window buttons on the left. */
    platform: string
    /** The app menu's top-level names (`&File`, `&Edit`, `&View`), for the title bar. */
    menuNames(): Promise<string[]>
    /**
     * Opens the app menu at a point in the page: the whole of it (under the narrow
     * window's menu button), or the one at `index` of `menuNames` (under its name).
     * Settles when the menu closes.
     */
    showMenu(x: number, y: number, index?: number): Promise<void>
    /**
     * Says what the right-click menu for text about to open should offer, or null for no menu.
     * Call it from the page's contextmenu event without preventing the event: the menu opens on the
     * browser's own context-menu event, the only one that knows which word the spell checker flagged.
     */
    setTextMenu(options: TextMenuOptions | null): void
    /** Open in dictionary was chosen in the text menu. */
    onTextMenuDictionary(listener: (word: string) => void): () => void
    /** Read aloud from here, or Stop reading aloud, was chosen in the text menu. */
    onTextMenuReadAloud(listener: () => void): () => void
    /** Ticks the View menu's switches to match the window. */
    setMenuState(state: MenuState): void
    /** Colors the system's window buttons to match the title bar (Windows and Linux). */
    setTitleBarColors(colors: TitleBarColors): void
  }
  files: {
    read(path: string, options?: { allowMissing?: boolean }): Promise<TextDocument>
    write(request: WriteRequest): Promise<WriteResult>
    /** Renames a file in its folder (keeping its extension when `name` has none) and returns the new path. */
    rename(path: string, name: string): Promise<string>
    /** Moves a file, document or folder into another folder and returns its new path; nothing there is replaced. */
    move(path: string, folder: string): Promise<string>
    /** Moves a file to the Recycle Bin; the result can be passed to `restore`. */
    trash(path: string): Promise<{ undoId: string }>
    restore(undoId: string): Promise<void>
    /** Shows a file in the system file manager (selected), or opens a folder there. */
    reveal(path: string): Promise<void>
    /** The path on disk of a file dropped into the window, or '' for one that has none. */
    pathOf(file: File): string
    /** Paths changed on disk under any workspace root (debounced). */
    onChanged(listener: (paths: string[]) => void): () => void
  }
  folders: {
    /** Renames the folder and returns its new path. */
    rename(path: string, name: string): Promise<string>
    read(path: string): Promise<FolderListing>
    create(parent: string, name: string): Promise<string>
    /** Moves a folder and everything in it to the Recycle Bin. Workspace roots cannot be deleted. */
    trash(path: string): Promise<void>
  }
  /** Document folders (PLAN.md §3c): a main file with the text and one file per other layer. */
  documents: {
    /** Makes a new document folder with one empty section and returns its path. */
    create(parent: string, name: string): Promise<string>
    /** Turns a one-file document into a document folder and returns the folder's path. */
    convert(path: string): Promise<string>
    /** Puts the one-file original back, trashes the folder, and returns the file's path. */
    undoConvert(folder: string): Promise<string>
    /** Adds, renames, deletes or changes one of a document folder's layers (renaming or trashing its file). */
    changeLayers(folder: string, change: LayerChange): Promise<void>
    /**
     * Changes one section's fields (its file's frontmatter). `expectedMtimeMs` is the
     * document's token as last saved; returns the new token and the section's fields.
     */
    setFields(folder: string, id: string, change: FieldChange, expectedMtimeMs: number | null): Promise<{ mtimeMs: number; fields: Record<string, unknown> }>
    /** Locks or unlocks a layer (`output` is the text itself); returns the document's new token and its locked layers. */
    setLocked(folder: string, layer: string, locked: boolean, expectedMtimeMs: number | null): Promise<{ mtimeMs: number; locked: string[] }>
    /** Shows or puts away the units' marks (`track-units` in the main file); returns the document's new token. */
    setTrackUnits(folder: string, on: boolean, expectedMtimeMs: number | null): Promise<{ mtimeMs: number }>
    /** Keeps the AI from putting words into the document, or lets it (`my-words-only` in the main file); returns the document's new token. */
    setOwnWords(folder: string, on: boolean, expectedMtimeMs: number | null): Promise<{ mtimeMs: number }>
    /** The document's writing sessions (`.verdandi/sessions.yaml`), oldest first, each with its place in the file. Adding or taking one out returns them all. */
    readSessions(folder: string): Promise<KeptSession[]>
    addSession(folder: string, record: SessionRecord): Promise<KeptSession[]>
    removeSession(folder: string, record: KeptSession): Promise<KeptSession[]>
    /** A document folder's saved views (`.verdandi/views.yaml`). */
    readViews(folder: string): Promise<SavedView[]>
    saveViews(folder: string, views: SavedView[]): Promise<void>
    /**
     * Copies images into a document folder's `attachments/`, giving each a free name,
     * and returns the names they were saved under. Without `files` it asks which; an
     * empty list means nothing was chosen.
     */
    addImages(folder: string, files?: string[]): Promise<string[]>
  }
  dictionary: {
    status(): Promise<DictionaryStatus>
    /** Lets the user pick a wiktionary.db file. */
    choose(): Promise<DictionaryStatus>
    /** Downloads Wiktionary and builds the database; resolves when it is ready to use. */
    download(): Promise<DictionaryStatus>
    cancelDownload(): Promise<void>
    onDownload(listener: (status: DictionaryDownload) => void): () => void
    lookup(word: string): Promise<DictionaryEntry[]>
    search(text: string, limit?: number): Promise<DictionarySearchResult[]>
    /** Answers a question about words (wordQuestion.ts); null when it isn't one it understands. */
    ask(question: string): Promise<WordAnswer | null>
  }
  lexicon: {
    location(): Promise<string>
    list(): Promise<LexiconEntry[]>
    save(entry: LexiconEntry): Promise<LexiconEntry>
    remove(word: string): Promise<void>
  }
  ai: {
    settings(): Promise<AiSettingsState>
    saveConfig(config: AiConfig): Promise<AiSettingsState>
    /** Changes only the mode, leaving profiles and routing as stored. */
    /** Called whenever the AI settings are saved, from any view. */
    onSettings(listener: (state: AiSettingsState) => void): () => void
    /** Stores (or with null, clears) an API key, used from the next run on. */
    setKey(name: SecretName, value: string | null): Promise<AiSettingsState>
    setCompatBaseUrl(url: string): Promise<AiSettingsState>
    openPrompts(): Promise<void>
    /** Starts a run and returns its id; events arrive through onEvent. */
    run(request: AiRunRequest): Promise<string>
    cancel(runId: string): Promise<void>
    /** Puts what the chat did in the history all the Norn apps share. */
    keep(use: AiUse): Promise<void>
    /** Fills a task's prompt template, so a conversation can resend exactly what was sent. */
    render(task: AiRunRequest['task'], variables: Record<string, string>): Promise<{ system: string; messages: AiMessage[] }>
    onEvent(listener: (runId: string, event: AiEvent) => void): () => void
  }
  /** The AI panel's saved chats (app/src/main/chatHistory.ts). */
  chats: {
    /** Newest first. */
    list(): Promise<ChatSummary[]>
    load(id: string): Promise<SavedChat | null>
    /** Returns the chat's summary, or null when it has no messages yet (and so isn't kept). */
    save(chat: Pick<SavedChat, 'id' | 'name' | 'createdAt' | 'document' | 'profileId' | 'turns' | 'transcript'>): Promise<ChatSummary | null>
    /** Keeps chats with their document when it, or a folder around it, is renamed. */
    moved(from: string, to: string): Promise<void>
    remove(id: string): Promise<void>
  }
  /** Models in Ollama, managed through its API from the main process. */
  ollama: {
    status(): Promise<OllamaStatus>
    /** Starts downloading a model; progress arrives through onPull. */
    pull(name: string): Promise<void>
    cancelPull(name: string): Promise<void>
    remove(name: string): Promise<void>
    /** Frees the model's memory now; Ollama loads it again on next use. */
    unload(name: string): Promise<void>
    /** Where Ollama listens, used from the next run on. */
    setUrl(url: string): Promise<AiSettingsState>
    onPull(listener: (progress: OllamaPullProgress) => void): () => void
    /** GGUF models on Hugging Face matching the words, most downloaded first. */
    searchHf(query: string): Promise<HfModel[]>
    /** A Hugging Face repository's compression levels and sizes. */
    hfVariants(repo: string): Promise<HfVariant[]>
  }
  stats: {
    document(file: string): Promise<DocumentStats>
    setGoal(file: string, words: number | null): Promise<DocumentStats>
    daily(days?: number): Promise<DailyWords[]>
    /** Vocabulary and grammar measures per section, with their history. */
    style(file: string): Promise<StyleReport>
    /** Fires after each save that changed the word count, with the last 14 days. */
    onChanged(listener: (days: DailyWords[]) => void): () => void
  }
  history: {
    /** Versions of a file, newest first. */
    list(path: string): Promise<SnapshotEntry[]>
    read(path: string, id: string): Promise<string>
    snapshot(path: string, text: string, label: string): Promise<SnapshotEntry>
  }
  exports: {
    /** Asks where to save, then writes the document; null if cancelled. */
    document(file: string, title: string, options: ExportOptions): Promise<ExportOutcome | null>
    showInFolder(path: string): Promise<void>
  }
  search: {
    status(): Promise<SearchStatus>
    /** Starts (or joins) bringing the index up to date; resolves when done. */
    sync(): Promise<SearchStatus>
    query(text: string): Promise<SearchHit[]>
    related(text: string, exclude: string[]): Promise<SearchHit[]>
    onProgress(listener: (status: SearchStatus) => void): () => void
  }
  /** Git sync of the workspace with a private repository (shared/sync.ts). */
  sync: {
    state(): Promise<SyncState>
    /** Checks the address and token, saves them and runs the first sync; desktop syncs `folder`. */
    connect(url: string, token: string, folder: string | null): Promise<SyncState>
    /** Which cloud drives can be used here: `unregistered` needs a key in the build, `desktop` the desktop app. */
    drives(): Promise<Record<DriveKind, 'ready' | 'unregistered' | 'desktop'>>
    /**
     * Opens the drive's sign-in page in the browser. Google Drive then connects and syncs by itself;
     * Dropbox shows a code there to give to `finishSignIn`.
     */
    signIn(drive: DriveKind, folder: string | null): Promise<{ state: SyncState } | { codeFrom: string }>
    finishSignIn(code: string): Promise<SyncState>
    disconnect(): Promise<SyncState>
    /** Syncs now; resolves when done. */
    now(): Promise<SyncState>
    /** Forgets one conflict, or all of them with null. */
    dismiss(id: string | null): Promise<SyncState>
    /** Desktop: asks for the folder that holds the workspace folders. */
    chooseFolder(): Promise<string | null>
    /** Where to make a token for the repository at `url`, and what to give it. */
    tokenHelp(url: string): Promise<{ url: string; steps: string } | null>
    onChanged(listener: (state: SyncState) => void): () => void
  }
  /** "Ask my notes": folders apart from the workspace, searched here and summarized only by a model on this computer. */
  notes: {
    state(): Promise<NotesState>
    /** Asks for a folder and adds it; null if cancelled. */
    addFolder(): Promise<NotesState | null>
    removeFolder(path: string): Promise<NotesState>
    setFolderOn(path: string, on: boolean): Promise<NotesState>
    /** Lets a file that looks like it holds passwords into the index, or takes it out again. */
    allowFile(path: string, allowed: boolean): Promise<NotesState>
    setModel(name: string): Promise<NotesState>
    /** Brings the index up to date, then searches it. */
    search(query: string, mode: NotesMode): Promise<NotesResults>
    around(id: number): Promise<NotesPassage[]>
    /** Starts a summary of these passages, best first; it arrives through onEvent under the given id. */
    summarize(runId: string, query: string, mode: NotesMode, ids: number[]): Promise<void>
    cancel(): Promise<void>
    /** Shows the file in its folder. */
    reveal(path: string): Promise<void>
    onProgress(listener: (progress: { done: number; total: number } | null) => void): () => void
    onEvent(listener: (runId: string, event: NotesEvent) => void): () => void
  }
}

export interface SyncState extends SyncSnapshot {
  /** Desktop: the folder being synced, which holds the workspace folders. */
  folder: string | null
  /** Desktop: the folder sync would use if none is chosen, the one holding the workspace folders. */
  defaultFolder: string | null
}

export const IPC = {
  preferencesGet: 'preferences:get',
  preferencesSave: 'preferences:save',
  spellingState: 'spelling:state',
  spellingAddWord: 'spelling:add-word',
  spellingRemoveWord: 'spelling:remove-word',
  aiStatus: 'ai:status',
  aiLogs: 'ai:logs',
  aiStart: 'ai:start',
  aiStop: 'ai:stop',
  aiStatusChanged: 'ai:status-changed',
  workspaceGet: 'workspace:get',
  workspaceAddRoot: 'workspace:add-root',
  workspaceRemoveRoot: 'workspace:remove-root',
  filesRead: 'files:read',
  filesWrite: 'files:write',
  filesChanged: 'files:changed',
  filesRename: 'files:rename',
  filesMove: 'files:move',
  filesTrash: 'files:trash',
  filesRestore: 'files:restore',
  filesReveal: 'files:reveal',
  foldersTrash: 'folders:trash',
  foldersRead: 'folders:read',
  workspaceChanged: 'workspace:changed',
  menuCommand: 'menu:command',
  windowMenu: 'window:menu',
  windowTextMenuContext: 'window:text-menu-context',
  windowTextMenuDictionary: 'window:text-menu-dictionary',
  windowTextMenuReadAloud: 'window:text-menu-read-aloud',
  windowMenuNames: 'window:menu-names',
  windowMenuState: 'window:menu-state',
  windowTitleBar: 'window:title-bar',
  foldersCreate: 'folders:create',
  foldersRename: 'folders:rename',
  documentsCreate: 'documents:create',
  documentsConvert: 'documents:convert',
  documentsUndoConvert: 'documents:undoConvert',
  documentsChangeLayers: 'documents:changeLayers',
  documentsSetFields: 'documents:setFields',
  documentsSetLocked: 'documents:setLocked',
  documentsSetTrackUnits: 'documents:setTrackUnits',
  documentsSetOwnWords: 'documents:setOwnWords',
  documentsReadSessions: 'documents:readSessions',
  documentsAddSession: 'documents:addSession',
  documentsRemoveSession: 'documents:removeSession',
  documentsReadViews: 'documents:readViews',
  documentsSaveViews: 'documents:saveViews',
  documentsAddImages: 'documents:addImages',
  dictionaryStatus: 'dictionary:status',
  dictionaryChoose: 'dictionary:choose',
  dictionaryDownload: 'dictionary:download',
  dictionaryCancelDownload: 'dictionary:cancel-download',
  dictionaryDownloadProgress: 'dictionary:download-progress',
  dictionaryLookup: 'dictionary:lookup',
  dictionarySearch: 'dictionary:search',
  dictionaryAsk: 'dictionary:ask',
  lexiconLocation: 'lexicon:location',
  lexiconList: 'lexicon:list',
  lexiconSave: 'lexicon:save',
  lexiconRemove: 'lexicon:remove',
  aiSettings: 'ai:settings',
  aiSaveConfig: 'ai:save-config',
  aiSettingsChanged: 'ai:settings-changed',
  aiSetKey: 'ai:set-key',
  aiSetCompatBaseUrl: 'ai:set-compat-base-url',
  aiOpenPrompts: 'ai:open-prompts',
  aiRun: 'ai:run',
  aiCancel: 'ai:cancel',
  aiKeep: 'ai:keep',
  aiRender: 'ai:render',
  aiEvent: 'ai:event',
  chatsList: 'chats:list',
  chatsLoad: 'chats:load',
  chatsSave: 'chats:save',
  chatsMoved: 'chats:moved',
  chatsRemove: 'chats:remove',
  ollamaStatus: 'ollama:status',
  ollamaPull: 'ollama:pull',
  ollamaCancelPull: 'ollama:cancel-pull',
  ollamaRemove: 'ollama:remove',
  ollamaUnload: 'ollama:unload',
  ollamaSetUrl: 'ollama:set-url',
  ollamaPullProgress: 'ollama:pull-progress',
  ollamaSearchHf: 'ollama:search-hf',
  ollamaHfVariants: 'ollama:hf-variants',
  statsDocument: 'stats:document',
  statsSetGoal: 'stats:set-goal',
  statsDaily: 'stats:daily',
  statsStyle: 'stats:style',
  statsChanged: 'stats:changed',
  historyList: 'history:list',
  historyRead: 'history:read',
  historySnapshot: 'history:snapshot',
  exportDocument: 'export:document',
  exportShow: 'export:show',
  searchStatus: 'search:status',
  searchSync: 'search:sync',
  searchQuery: 'search:query',
  searchRelated: 'search:related',
  searchProgress: 'search:progress',
  syncState: 'sync:state',
  syncConnect: 'sync:connect',
  syncDrives: 'sync:drives',
  syncSignIn: 'sync:sign-in',
  syncFinishSignIn: 'sync:finish-sign-in',
  syncDisconnect: 'sync:disconnect',
  syncNow: 'sync:now',
  syncDismiss: 'sync:dismiss',
  syncChooseFolder: 'sync:choose-folder',
  syncTokenHelp: 'sync:token-help',
  syncChanged: 'sync:changed',
  notesState: 'notes:state',
  notesAddFolder: 'notes:add-folder',
  notesRemoveFolder: 'notes:remove-folder',
  notesSetFolderOn: 'notes:set-folder-on',
  notesAllowFile: 'notes:allow-file',
  notesSetModel: 'notes:set-model',
  notesSearch: 'notes:search',
  notesAround: 'notes:around',
  notesSummarize: 'notes:summarize',
  notesCancel: 'notes:cancel',
  notesReveal: 'notes:reveal',
  notesProgress: 'notes:progress',
  notesEvent: 'notes:event',
} as const

/** Search snippet markers around matched words; control characters that cannot occur in normal text. */
export const MATCH_START = '\u0002'
export const MATCH_END = '\u0003'

/** Custom protocol that serves images from inside workspace roots to the editor. */
export const LOCAL_FILE_SCHEME = 'verdandi-file'
/** The speech models, for the page's workers. */
export const MODELS_SCHEME = 'verdandi-models'
