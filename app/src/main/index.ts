import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, net, protocol, safeStorage, session, shell, type OpenDialogOptions } from 'electron'
import { existsSync } from 'node:fs'
import { rm, stat, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { dirname, extname, join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { History } from '@norn-apps/ai-core/node'
import { modelFiles, speechModels } from '@norn-apps/speech-listen/models'

import { parseWordQuestion } from '../shared/wordQuestion'
import { type AiConfig, type AiMessage, type AiRunRequest, type AiSettingsState, type AiUse, DEFAULT_OLLAMA_URL, normalizeAiConfig, SECRET_NAMES, type SecretName } from '../shared/ai'
import type { SavedChat } from '../shared/chat'
import {
  type DictionaryDownload, type DictionaryStatus, type ExportOptions, IPC, LOCAL_FILE_SCHEME, type LexiconEntry, type SpellingState, type TextMenuOptions,
  MODELS_SCHEME, TITLE_BAR_HEIGHT, type WorkspaceState, type WriteRequest,
} from '../shared/ipc'
import { type FieldChange, type LayerChange, layerNamesOf } from '../shared/layers'
import type { NotesMode, NotesState } from '../shared/notesAsk'
import { pathFromLocalFileUrl } from '../shared/paths'
import { MARGIN_INCHES, normalizePreferences, type SpellingPreferences } from '../shared/preferences'
import { AiBridge } from './aiBridge'
import { AiProviders } from './aiProviders'
import { AiService } from './aiService'
import { APP_ORIGIN, appPage } from './appPage'
import { gpuStatus } from './gpu'
import { ChatHistory } from './chatHistory'
import { HuggingFaceClient } from './huggingFace'
import { OllamaClient } from './ollama'
import { Dictionary } from './dictionary'
import { exportMarkdown, plainLinks, writeExport } from './exporter'
import { BackupStore, documentNote, PathGuard, writeTextDocument } from './fileService'
import {
  addAttachments, changeLayers, convertFileToFolder, createLayerDocument, isFolderDocument, readDocument, readViews, renameLayerDocument, restoreFolderDocument,
  addSession, readSessions, removeSession, saveViews, setLayerLocked, setOwnWords, setSectionFields, setTrackUnits, trashFolderDocument, type TrashedFolder, undoConversion, writeLayerDocument,
} from './layerDocument'
import { LexiconStore } from './lexicon'
import { DEFAULT_PROMPTS, PromptStore, renderTemplate } from './prompts'
import { SearchIndex } from './searchIndex'
import { NotesIndex } from './notesIndex'
import { NotesModel } from './notesModel'
import { SnapshotStore } from './snapshots'
import { WritingStats } from './stats'
import { SecretStore } from './secrets'
import { SettingsStore } from './settings'
import { buildWiktionary } from './wiktionaryBuilder'
import { answerWordQuestion } from './wordAnswers'
import { LEGACY_PROFILE_NAME, migrateLegacyProfile } from './profileMigration'
import { StyleHistory } from './styleHistory'
import { DesktopSync, tokenHelpFor } from './syncService'
import { WorkspaceWatcher } from './watcher'
import { buildAppMenu } from './appMenu'
import { launchCandidates, planLaunch, shownDocument } from './launchPaths'
import { addRoot, removeRoot, samePath } from './workspaceRoots'
import {
  createFolder, moveEntry, readFolder, renameFile, renameFolder, restoreFile, trashFile, type TrashedFile, validateName,
} from './workspaceService'

// Lets tests and experiments run against a throwaway profile instead of the real one.
if (process.env.VERDANDI_USER_DATA) {
  app.setPath('userData', process.env.VERDANDI_USER_DATA)
} else {
  // Before anything (the single-instance lock included) writes to the new profile folder.
  const legacyProfile = join(app.getPath('appData'), LEGACY_PROFILE_NAME)
  if (migrateLegacyProfile(legacyProfile, app.getPath('userData')) === 'failed') {
    // Most likely the old app is still running and holds files open: keep using its profile this time.
    app.setPath('userData', legacyProfile)
  }
}

if (!app.requestSingleInstanceLock()) {
  app.exit(0)
}

const settings = new SettingsStore(join(app.getPath('userData'), 'settings.json'))
// scripts/dev.ps1 -Samples opens a copy of samples/ as a workspace root.
if (process.env.VERDANDI_ADD_ROOT) {
  const roots = addRoot(settings.get().workspaceRoots, process.env.VERDANDI_ADD_ROOT, process.platform)
  if (roots !== settings.get().workspaceRoots) settings.update({ workspaceRoots: roots })
}
const secrets = new SecretStore(join(app.getPath('userData'), 'keys.json'), {
  available: () => safeStorage.isEncryptionAvailable(),
  encrypt: (plain) => safeStorage.encryptString(plain),
  decrypt: (encrypted) => safeStorage.decryptString(encrypted),
})
const aiProviders = new AiProviders({
  keys: () => secrets.env(),
  env: process.env,
  compatBaseUrl: () => settings.get().compatBaseUrl,
  ollamaUrl,
})
const aiService = new AiService({ providers: () => aiProviders.statuses(), gpu: gpuStatus, cancelAll: () => ai.cancelAll() })
// What assistants did in any Norn app, in one folder. A profile of its own, as tests have, keeps its own.
const aiHistory = new History(process.env.VERDANDI_USER_DATA
  ? join(app.getPath('userData'), 'AI history')
  : join(app.getPath('documents'), 'Norns', 'AI history'))
const huggingFace = new HuggingFaceClient()
const ollama = new OllamaClient(ollamaUrl, (progress) => mainWindow?.webContents.send(IPC.ollamaPullProgress, progress))

function ollamaUrl(): string {
  return settings.get().ollamaUrl || DEFAULT_OLLAMA_URL
}
const prompts = new PromptStore(join(app.getPath('userData'), 'prompts'))
const snapshots = new SnapshotStore(join(app.getPath('userData'), 'snapshots'))
const chats = new ChatHistory(join(app.getPath('userData'), 'chats'))
const writingStats = new WritingStats(join(app.getPath('userData'), 'stats.json'))
const styleHistory = new StyleHistory(join(app.getPath('userData'), 'style-history.json'))
const ai = new AiBridge({
  on: () => aiService.enabled,
  providers: aiProviders,
  share: (entry) => aiHistory.add(entry),
  log: (line) => aiService.log(line),
  prompts,
  config: () => settings.get().ai,
  historyDir: join(app.getPath('userData'), 'ai-history'),
  send: (runId, event) => mainWindow?.webContents.send(IPC.aiEvent, runId, event),
})
const guard = new PathGuard(() => settings.get().workspaceRoots)
const backupsDir = join(app.getPath('userData'), 'backups')
const backups = new BackupStore(backupsDir, guard)
const BACKUP_RETENTION_DAYS = 30
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.avif', '.bmp'])
const watcher = new WorkspaceWatcher((paths) => {
  mainWindow?.webContents.send(IPC.filesChanged, paths)
  // Keep the search index current once it has been built.
  if (searchIndex?.status().ready) {
    for (const changed of paths) void searchIndex.updateFile(changed, settings.get().workspaceRoots).catch(() => {})
  }
})
let searchIndex: SearchIndex | null = null
const desktopSync = new DesktopSync({
  userData: app.getPath('userData'),
  cipher: {
    available: () => safeStorage.isEncryptionAvailable(),
    encrypt: (plain) => safeStorage.encryptString(plain),
    decrypt: (encrypted) => safeStorage.decryptString(encrypted),
  },
  roots: () => settings.get().workspaceRoots,
  addRoots: (folders) => {
    settings.update({ workspaceRoots: folders.reduce((roots, folder) => addRoot(roots, folder, process.platform), settings.get().workspaceRoots) })
    rootsChanged()
    mainWindow?.webContents.send(IPC.workspaceChanged, workspaceState())
  },
  trash: (target) => shell.trashItem(target),
  openPage: async (url) => {
    await shell.openExternal(url)
  },
  // The page left the app behind the browser; bring it back.
  signedIn: () => mainWindow?.focus(),
  send: (state) => mainWindow?.webContents.send(IPC.syncChanged, state),
})

function index(): SearchIndex {
  searchIndex ??= new SearchIndex(join(app.getPath('userData'), 'search.db'))
  return searchIndex
}

function syncIndex(): Promise<void> {
  return index().sync(settings.get().workspaceRoots, (status) => mainWindow?.webContents.send(IPC.searchProgress, status))
}

let notesIndex: NotesIndex | null = null
const notesModel = new NotesModel(ollamaUrl)

function notes(): NotesIndex {
  notesIndex ??= new NotesIndex(join(app.getPath('userData'), 'notes.db'))
  return notesIndex
}

/** Every folder is kept indexed, on or off, so turning one on again is instant; removing it drops its text. */
function syncNotes(): Promise<void> {
  const { folders, allowed } = settings.get().notes
  return notes().sync(folders.map((folder) => folder.path), allowed, () => mainWindow?.webContents.send(IPC.notesProgress, notes().progress))
}

async function notesState(): Promise<NotesState> {
  const { folders, allowed, model } = settings.get().notes
  const { models, problem } = await notesModel.models()
  const { files, skipped } = notes().counts()
  const chosen = models?.includes(model) ? model : models?.[0] ?? null
  return { folders, allowed, files, skipped, indexing: notes().progress, models, model: chosen, problem }
}

async function changeNotes(patch: Partial<ReturnType<typeof settings.get>['notes']>, sync: boolean): Promise<NotesState> {
  settings.update({ notes: { ...settings.get().notes, ...patch } })
  if (sync) await syncNotes()
  return notesState()
}

const notesMode = (mode: unknown): NotesMode => (mode === 'exact' ? 'exact' : 'words')

function rootsChanged(): void {
  watcher.setRoots(settings.get().workspaceRoots)
  if (searchIndex?.status().ready) void syncIndex()
}

/** A document or folder has a new path: what is kept by path (versions, goals, measures, the search index) goes along. */
async function relocated(from: string, to: string): Promise<void> {
  if (from === to) return
  await snapshots.moved(from, to).catch(() => {})
  try {
    writingStats.moved(from, to)
    styleHistory.moved(from, to)
  } catch {
    // Conveniences: the move itself is done.
  }
  const { workspaceRoots } = settings.get()
  if (workspaceRoots.some((root) => samePath(root, from, process.platform))) {
    settings.update({ workspaceRoots: workspaceRoots.map((root) => (samePath(root, from, process.platform) ? to : root)) })
    rootsChanged()
  } else if (searchIndex?.status().ready) void syncIndex()
}
let mainWindow: BrowserWindow | null = null
let dictionary: Dictionary | null = null
let dictionaryError: string | null = null

function aiSettingsState(): AiSettingsState {
  return {
    config: settings.get().ai,
    keys: secrets.status(),
    compatBaseUrl: settings.get().compatBaseUrl,
    ollamaUrl: ollamaUrl(),
    encryptionAvailable: safeStorage.isEncryptionAvailable(),
    promptsDir: prompts.location,
  }
}

/** Tells the window the AI settings changed, so every view of them stays current, and returns them. */
function aiSettingsChanged(): AiSettingsState {
  const state = aiSettingsState()
  mainWindow?.webContents.send(IPC.aiSettingsChanged, state)
  return state
}

/** Renders HTML to PDF in a hidden window with scripts disabled. */
async function printToPdf(html: string): Promise<Buffer> {
  const file = join(app.getPath('temp'), `verdandi-export-${randomUUID()}.html`)
  await writeFile(file, html, 'utf8')
  const window = new BrowserWindow({ show: false, webPreferences: { sandbox: true, javascript: false } })
  try {
    await window.loadFile(file)
    const style = settings.get().preferences.export
    const margin = MARGIN_INCHES[style.margins]
    return await window.webContents.printToPDF({
      pageSize: style.pageSize,
      printBackground: true,
      margins: { top: margin, bottom: margin, left: margin, right: margin },
    })
  } finally {
    window.destroy()
    await rm(file, { force: true })
  }
}

function lexicon(): LexiconStore {
  return new LexiconStore(settings.get().lexiconDir ?? join(app.getPath('userData'), 'lexicon'))
}

/** Where to look for wiktionary.db: the saved choice, then an override. */
function dictionaryCandidates(): string[] {
  return [
    settings.get().dictionaryPath,
    process.env.VERDANDI_DICTIONARY_DB,
  ].filter((candidate): candidate is string => Boolean(candidate))
}

function openDictionary(candidates = dictionaryCandidates()): DictionaryStatus {
  dictionary?.close()
  dictionary = null
  dictionaryError = null
  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue
    try {
      dictionary = new Dictionary(candidate)
      if (settings.get().dictionaryPath !== candidate) settings.update({ dictionaryPath: candidate })
      return dictionaryStatus()
    } catch (error) {
      dictionaryError = error instanceof Error ? error.message : String(error)
    }
  }
  dictionaryError ??= 'No wiktionary.db found. Download one or choose a file in the Words panel.'
  return dictionaryStatus()
}

function dictionaryStatus(): DictionaryStatus {
  return { available: dictionary !== null, path: dictionary ? settings.get().dictionaryPath : null, error: dictionary ? null : dictionaryError }
}

/** Recently deleted files, held so Undo can write them back. */
const trashedFiles = new Map<string, { file: TrashedFile } | { folder: TrashedFolder }>()

let dictionaryDownload: AbortController | null = null

async function downloadDictionary(): Promise<DictionaryStatus> {
  if (dictionaryDownload) throw new Error('Wiktionary is already downloading.')
  const controller = new AbortController()
  dictionaryDownload = controller
  const send = (status: DictionaryDownload) => mainWindow?.webContents.send(IPC.dictionaryDownloadProgress, status)
  const target = join(app.getPath('userData'), 'wiktionary.db')
  try {
    await buildWiktionary(target, send, controller.signal)
    const status = openDictionary([target])
    send({ state: 'done', received: 0, total: null, entries: 0, error: null })
    return status
  } catch (error) {
    const cancelled = controller.signal.aborted
    send({ state: cancelled ? 'idle' : 'error', received: 0, total: null, entries: 0, error: cancelled ? null : (error instanceof Error ? error.message : String(error)) })
    if (cancelled) return dictionaryStatus()
    throw error
  } finally {
    dictionaryDownload = null
  }
}

function requireDictionary(): Dictionary {
  if (!dictionary) openDictionary()
  if (!dictionary) throw new Error(dictionaryError ?? 'Dictionary unavailable.')
  return dictionary
}

protocol.registerSchemesAsPrivileged([
  { scheme: LOCAL_FILE_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
  { scheme: MODELS_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
])

/** The server the page comes from while the app is being worked on. */
const devServerUrl = (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) || undefined

function registerAppPage(): void {
  if (devServerUrl) return
  protocol.handle('http', async (request) =>
    (await appPage(join(__dirname, '../renderer'), request.url)) ?? net.fetch(request, { bypassCustomProtocolHandlers: true }))
}

/**
 * The speech models, from the folder the Norn apps on this computer share. One that isn't there yet
 * is downloaded as it is handed over, so the page shows how far it is.
 */
function registerModels(): void {
  const models = modelFiles(speechModels())
  protocol.handle(MODELS_SCHEME, async (request) => {
    const response = await models.respond(decodeURIComponent(new URL(request.url).pathname.slice(1)), { fetching: true })
    response.headers.set('access-control-allow-origin', '*')
    return response
  })
}

function registerLocalFileProtocol(): void {
  protocol.handle(LOCAL_FILE_SCHEME, async (request) => {
    const requested = pathFromLocalFileUrl(request.url)
    if (!requested || !IMAGE_EXTENSIONS.has(extname(requested).toLowerCase())) {
      return new Response('Not found', { status: 404 })
    }
    let target: string
    try {
      target = guard.resolve(requested)
    } catch {
      return new Response('Forbidden', { status: 403 })
    }
    return net.fetch(pathToFileURL(target).toString())
  })
}

function workspaceState(): WorkspaceState {
  return { roots: settings.get().workspaceRoots, open: launchOpen }
}

/** The document named when Verdandi was started, until the window has asked for it. */
let launchOpen: string | null = null
/** Settles once the command line has been applied, so the window's first look at the workspace includes it. */
let launchReady: Promise<void> = Promise.resolve()

/** Adds the folders and files named on a command line to the workspace; returns the document to open. */
async function applyLaunch(argv: readonly string[]): Promise<string | null> {
  const skip = [process.execPath, app.getAppPath()]
  const plan = await planLaunch(settings.get().workspaceRoots, launchCandidates(argv.slice(1), process.env.VERDANDI_OPEN, skip), isFolderDocument)
  if (plan.roots.length !== settings.get().workspaceRoots.length) {
    settings.update({ workspaceRoots: plan.roots })
    rootsChanged()
  }
  return plan.open ?? shownDocument(argv, plan.roots)
}

/** A CSS color the page sent for the window buttons: `#rgb`…`#rrggbbaa`, or `rgb()`/`rgba()`. */
const CSS_COLOR = /^(#[0-9a-f]{3,8}|rgba?\(\s*[\d.]+%?(\s*[,\s/]\s*[\d.]+%?){2,3}\s*\))$/i

/** The checker's language nearest the system's: `en-GB` for en-GB, else another `en-…`. */
function systemSpellingLanguage(available: readonly string[]): string | null {
  for (const locale of [...app.getPreferredSystemLanguages(), app.getLocale()]) {
    const lower = locale.toLowerCase()
    const base = lower.split('-')[0]
    const match = available.find((tag) => tag.toLowerCase() === lower)
      ?? available.find((tag) => tag.toLowerCase() === base)
      ?? available.find((tag) => tag.toLowerCase().startsWith(`${base}-`))
    if (match) return match
  }
  return null
}

/** Turns the spell checker on or off and sets its languages (macOS picks its own). */
function applySpelling({ enabled, languages }: SpellingPreferences): void {
  const checker = session.defaultSession
  checker.setSpellCheckerEnabled(enabled)
  if (!enabled || process.platform === 'darwin') return
  const available = checker.availableSpellCheckerLanguages
  const chosen = languages.filter((tag) => available.includes(tag))
  const system = systemSpellingLanguage(available)
  const next = chosen.length > 0 ? chosen : system ? [system] : []
  if (next.length > 0) checker.setSpellCheckerLanguages(next)
}

async function personalWords(): Promise<string[]> {
  const words = await session.defaultSession.listWordsInSpellCheckerDictionary()
  return words.sort((a, b) => a.localeCompare(b))
}

/** A single word for the personal dictionary, or null for anything else the page sent. */
function dictionaryWord(value: unknown): string | null {
  const word = typeof value === 'string' ? value.trim() : ''
  return word && word.length <= 64 && !/\s/.test(word) ? word : null
}

/** What the page found under the pointer for the next text menu, per window (textMenu.ts); null for no menu. */
const textMenuContexts = new WeakMap<Electron.WebContents, TextMenuOptions | null>()

function parseTextMenuOptions(options: unknown): TextMenuOptions | null {
  if (typeof options !== 'object' || options === null) return null
  const value = options as Record<string, unknown>
  const word = typeof value.word === 'string' && value.word.trim() ? value.word.trim().slice(0, 40) : null
  const readAloud = value.readAloud === 'start' || value.readAloud === 'stop' ? value.readAloud : null
  return { word, editable: value.editable === true, selection: value.selection === true, readAloud }
}

/**
 * The right-click menu for text: spelling suggestions for a misspelled word, Open in dictionary
 * (when the page found a word), Read aloud from here (in a document), then Cut, Copy and Paste. Only the browser's own context-menu event
 * knows what the spell checker flagged, so the page says what else to offer just before it fires.
 */
function showTextMenu(window: BrowserWindow, params: Electron.ContextMenuParams): void {
  const { webContents } = window
  const context = textMenuContexts.get(webContents)
  textMenuContexts.delete(webContents)
  if (!context) return
  const { word, selection } = context
  const editable = context.editable || params.isEditable
  const misspelled = editable ? params.misspelledWord : ''
  const template: Electron.MenuItemConstructorOptions[] = []
  if (misspelled) {
    const suggestions = params.dictionarySuggestions.slice(0, 6)
    if (suggestions.length === 0) template.push({ label: 'No spelling suggestions', enabled: false })
    for (const suggestion of suggestions) template.push({ label: suggestion, click: () => webContents.replaceMisspelling(suggestion) })
    template.push(
      { label: `Add “${misspelled}” to dictionary`, click: () => session.defaultSession.addWordToSpellCheckerDictionary(misspelled) },
      { type: 'separator' },
    )
  }
  if (word) template.push({ label: `Open “${word}” in dictionary`, click: () => webContents.send(IPC.windowTextMenuDictionary, word) })
  if (context.readAloud) {
    template.push({
      label: context.readAloud === 'stop' ? 'Stop reading aloud' : 'Read aloud from here',
      accelerator: 'CmdOrCtrl+Shift+U', registerAccelerator: false,
      click: () => webContents.send(IPC.windowTextMenuReadAloud),
    })
  }
  if (word || context.readAloud) template.push({ type: 'separator' })
  if (editable) template.push({ role: 'cut', enabled: selection })
  template.push({ role: 'copy', enabled: selection })
  if (editable) template.push({ role: 'paste' })
  Menu.buildFromTemplate(template).popup({ window })
}

function createWindow(): void {
  const dark = nativeTheme.shouldUseDarkColors
  const window = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 720,
    minHeight: 480,
    title: 'Verdandi Writer',
    icon: join(app.getAppPath(), 'resources', 'icon.png'),
    show: false,
    backgroundColor: dark ? '#1b1d1c' : '#f7f6f2',
    // The page draws the title bar, menu button included; the system draws only its window
    // buttons (over the bar's right end, or the traffic lights at its left on macOS).
    titleBarStyle: 'hidden',
    ...(process.platform === 'darwin'
      ? { trafficLightPosition: { x: 14, y: 12 } }
      : { titleBarOverlay: { color: dark ? '#242826' : '#efede6', symbolColor: dark ? '#9aa19c' : '#6b716c', height: TITLE_BAR_HEIGHT } }),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  })

  window.once('ready-to-show', () => window.show())
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  window.webContents.on('context-menu', (_event, params) => showTextMenu(window, params))
  window.webContents.on('will-navigate', (event, url) => {
    if (url !== window.webContents.getURL()) event.preventDefault()
  })
  window.on('closed', () => {
    if (mainWindow === window) mainWindow = null
  })
  window.on('focus', () => desktopSync.focused())

  void window.loadURL(devServerUrl ?? `${APP_ORIGIN}/`)
  mainWindow = window
}

function registerIpc(): void {
  ipcMain.handle(IPC.preferencesGet, () => settings.get().preferences)
  ipcMain.handle(IPC.preferencesSave, (_event, value: unknown) => {
    const preferences = normalizePreferences(value)
    settings.update({ preferences })
    // Switches prefers-color-scheme in every window, so the CSS follows.
    nativeTheme.themeSource = preferences.appearance.theme
    applySpelling(preferences.spelling)
    return preferences
  })
  ipcMain.handle(IPC.spellingState, async (): Promise<SpellingState> => {
    const available = process.platform === 'darwin' ? [] : [...session.defaultSession.availableSpellCheckerLanguages].sort()
    return { available, systemLanguage: systemSpellingLanguage(available), words: await personalWords() }
  })
  ipcMain.handle(IPC.spellingAddWord, (_event, value: unknown) => {
    const word = dictionaryWord(value)
    if (word) session.defaultSession.addWordToSpellCheckerDictionary(word)
    return personalWords()
  })
  ipcMain.handle(IPC.spellingRemoveWord, (_event, value: unknown) => {
    const word = dictionaryWord(value)
    if (word) session.defaultSession.removeWordFromSpellCheckerDictionary(word)
    return personalWords()
  })
  ipcMain.handle(IPC.aiStatus, () => aiService.getStatus())
  ipcMain.handle(IPC.windowMenuNames, () => Menu.getApplicationMenu()?.items.map((item) => item.label) ?? [])
  ipcMain.handle(IPC.windowMenu, (event, x: unknown, y: unknown, index: unknown) => new Promise<void>((resolve) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    const whole = Menu.getApplicationMenu()
    const menu = typeof index === 'number' ? whole?.items[index]?.submenu : whole
    if (!window || !menu || typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) return resolve()
    // The page's pixels are the window's times the zoom.
    const zoom = event.sender.getZoomFactor()
    menu.popup({ window, x: Math.round(x * zoom), y: Math.round(y * zoom), callback: () => resolve() })
  }))
  ipcMain.on(IPC.windowTextMenuContext, (event, options: unknown) => {
    textMenuContexts.set(event.sender, parseTextMenuOptions(options))
    event.returnValue = true
  })
  ipcMain.on(IPC.windowMenuState, (_event, state: unknown) => {
    if (typeof state !== 'object' || state === null) return
    const menu = Menu.getApplicationMenu()
    for (const id of ['toggleLive', 'focus', 'reading'] as const) {
      const value = (state as Record<string, unknown>)[id]
      const item = menu?.getMenuItemById(id)
      if (item && typeof value === 'boolean') item.checked = value
    }
  })
  ipcMain.on(IPC.windowTitleBar, (event, colors: unknown) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    if (!window || process.platform === 'darwin' || typeof colors !== 'object' || colors === null) return
    const { color, symbolColor } = colors as Record<string, unknown>
    if (typeof color !== 'string' || typeof symbolColor !== 'string' || !CSS_COLOR.test(color) || !CSS_COLOR.test(symbolColor)) return
    window.setTitleBarOverlay({ color, symbolColor, height: Math.round(TITLE_BAR_HEIGHT * event.sender.getZoomFactor()) })
  })
  ipcMain.handle(IPC.aiLogs, () => aiService.getLogs())
  ipcMain.handle(IPC.aiStart, () => aiService.start())
  ipcMain.handle(IPC.aiStop, () => aiService.stop())

  ipcMain.handle(IPC.workspaceGet, async () => {
    await launchReady
    const state = workspaceState()
    launchOpen = null
    return state
  })
  ipcMain.handle(IPC.workspaceAddRoot, async (event) => {
    const options: OpenDialogOptions = {
      title: 'Add folder to workspace',
      properties: ['openDirectory', 'multiSelections'],
    }
    const owner = BrowserWindow.fromWebContents(event.sender)
    const result = owner ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options)
    if (!result.canceled) {
      const roots = result.filePaths.reduce(
        (current, path) => addRoot(current, path, process.platform),
        settings.get().workspaceRoots,
      )
      settings.update({ workspaceRoots: roots })
      rootsChanged()
    }
    return workspaceState()
  })
  ipcMain.handle(IPC.workspaceRemoveRoot, (_event, path: unknown) => {
    if (typeof path !== 'string') throw new TypeError('path must be a string')
    settings.update({ workspaceRoots: removeRoot(settings.get().workspaceRoots, path, process.platform) })
    rootsChanged()
    return workspaceState()
  })

  ipcMain.handle(IPC.filesRead, (_event, path: unknown, options?: { allowMissing?: boolean }) =>
    readDocument(guard.resolve(path), options?.allowMissing === true, true))
  ipcMain.handle(IPC.filesWrite, async (_event, request: WriteRequest) => {
    const target = guard.resolve(request?.path)
    const previous = await readDocument(target, true).catch(() => null)
    const before = previous && previous.mtimeMs !== null ? previous.text : null
    const result = await isFolderDocument(target)
      ? await writeLayerDocument(target, request, backups)
      : await writeTextDocument(target, request, backups)
    if (result.ok) {
      void snapshots.afterSave(target, request.text).catch(() => {})
      writingStats.recordSave(before, request.text, layerNamesOf(previous))
      try {
        styleHistory.recordSave(target, before, request.text, layerNamesOf(previous))
      } catch {
        // the history is a convenience; a save never fails because of it
      }
      mainWindow?.webContents.send(IPC.statsChanged, writingStats.daily())
      desktopSync.saved()
    }
    return result
  })
  ipcMain.handle(IPC.syncState, () => desktopSync.state())
  ipcMain.handle(IPC.syncConnect, (_event, url: unknown, token: unknown, folder: unknown) =>
    desktopSync.connect(text(url), text(token), typeof folder === 'string' && folder ? folder : null))
  ipcMain.handle(IPC.syncDrives, () => desktopSync.drives())
  ipcMain.handle(IPC.syncSignIn, (_event, drive: unknown, folder: unknown) => {
    if (drive !== 'dropbox' && drive !== 'googledrive') throw new TypeError('Unknown drive')
    return desktopSync.signIn(drive, typeof folder === 'string' && folder ? folder : null)
  })
  ipcMain.handle(IPC.syncFinishSignIn, (_event, code: unknown) => desktopSync.finishSignIn(text(code)))
  ipcMain.handle(IPC.syncDisconnect, () => desktopSync.disconnect())
  ipcMain.handle(IPC.syncNow, () => desktopSync.now())
  ipcMain.handle(IPC.syncDismiss, (_event, id: unknown) => desktopSync.dismiss(typeof id === 'string' ? id : null))
  ipcMain.handle(IPC.syncTokenHelp, (_event, url: unknown) => tokenHelpFor(text(url)))
  ipcMain.handle(IPC.syncChooseFolder, async (event) => {
    const options: OpenDialogOptions = { title: 'Folder that holds your workspace folders', properties: ['openDirectory'] }
    const owner = BrowserWindow.fromWebContents(event.sender)
    const result = owner ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options)
    return result.canceled ? null : result.filePaths[0] ?? null
  })
  ipcMain.handle(IPC.statsDocument, (_event, folder: unknown) => writingStats.documentStats(guard.resolve(folder)))
  ipcMain.handle(IPC.statsSetGoal, (_event, folder: unknown, words: unknown) => {
    const target = guard.resolve(folder)
    writingStats.setGoal(target, typeof words === 'number' && Number.isFinite(words) ? words : null)
    return writingStats.documentStats(target)
  })
  ipcMain.handle(IPC.statsStyle, async (_event, file: unknown) => {
    const target = guard.resolve(file)
    const document = await readDocument(target, true)
    return styleHistory.report(target, document.text, layerNamesOf(document))
  })
  ipcMain.handle(IPC.statsDaily, (_event, days: unknown) => writingStats.daily(typeof days === 'number' ? Math.min(Math.max(days, 1), 366) : 14))
  ipcMain.handle(IPC.historyList, (_event, file: unknown) => snapshots.list(guard.resolve(file)))
  ipcMain.handle(IPC.historyRead, (_event, file: unknown, id: unknown) => snapshots.read(guard.resolve(file), text(id)))
  ipcMain.handle(IPC.historySnapshot, (_event, file: unknown, content: unknown, label: unknown) =>
    snapshots.manual(guard.resolve(file), text(content), typeof label === 'string' ? label : ''))

  ipcMain.handle(IPC.foldersRename, async (_event, folder: unknown, name: unknown) => {
    const source = guard.resolve(folder)
    const target = await renameFolder(source, text(name))
    await relocated(source, target)
    return target
  })
  ipcMain.handle(IPC.foldersRead, async (_event, folder: unknown) => {
    const target = guard.resolve(folder)
    const note = await documentNote(target)
    return { ...await readFolder(target), document: note !== null, article: note?.article ?? null }
  })
  ipcMain.handle(IPC.foldersCreate, (_event, parent: unknown, name: unknown) =>
    createFolder(guard.resolve(parent), text(name)))
  ipcMain.handle(IPC.dictionaryStatus, () => (dictionary ? dictionaryStatus() : openDictionary()))
  ipcMain.handle(IPC.dictionaryChoose, async (event) => {
    const options: OpenDialogOptions = {
      title: 'Choose wiktionary.db',
      properties: ['openFile'],
      filters: [{ name: 'SQLite database', extensions: ['db', 'sqlite', 'sqlite3'] }],
    }
    const owner = BrowserWindow.fromWebContents(event.sender)
    const result = owner ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options)
    return result.canceled ? dictionaryStatus() : openDictionary([result.filePaths[0]])
  })
  ipcMain.handle(IPC.dictionaryDownload, () => downloadDictionary())
  ipcMain.handle(IPC.dictionaryCancelDownload, () => dictionaryDownload?.abort())
  ipcMain.handle(IPC.dictionaryLookup, (_event, word: unknown) => requireDictionary().lookup(text(word)))
  ipcMain.handle(IPC.dictionarySearch, (_event, query: unknown, limit: unknown) =>
    requireDictionary().search(text(query), typeof limit === 'number' ? limit : 20))
  ipcMain.handle(IPC.dictionaryAsk, (_event, asked: unknown) => {
    const question = parseWordQuestion(text(asked))
    return question && answerWordQuestion(requireDictionary(), question)
  })

  ipcMain.handle(IPC.lexiconLocation, () => lexicon().location)
  ipcMain.handle(IPC.lexiconList, () => lexicon().list())
  ipcMain.handle(IPC.lexiconSave, (_event, entry: LexiconEntry) => {
    if (!entry || typeof entry.word !== 'string') throw new TypeError('Expected a lexicon entry.')
    return lexicon().save(entry)
  })
  ipcMain.handle(IPC.lexiconRemove, (_event, word: unknown) => lexicon().remove(text(word), (file) => shell.trashItem(file)))

  ipcMain.handle(IPC.exportDocument, async (event, folder: unknown, title: unknown, options: ExportOptions) => {
    const source = guard.resolve(folder)
    const content = options?.content
    const validContent = content === 'output' || content === 'notes' || (typeof content === 'string' && /^layer:[a-z0-9-]+$/.test(content))
    if (!options || !['md', 'html', 'pdf'].includes(options.format) || !validContent) {
      throw new TypeError('Invalid export options.')
    }
    const name = text(title).replace(/[<>:"/\\|?*]/g, '_') || 'document'
    const suffix = content === 'notes' ? ' (notes)' : content.startsWith('layer:') ? ` (${content.slice('layer:'.length).replace(/-/g, ' ')})` : ''
    const dialogOptions = {
      title: 'Export document',
      defaultPath: join(app.getPath('documents'), `${name}${suffix}.${options.format}`),
      filters: [{ name: options.format.toUpperCase(), extensions: [options.format] }],
    }
    const owner = BrowserWindow.fromWebContents(event.sender)
    const choice = owner ? await dialog.showSaveDialog(owner, dialogOptions) : await dialog.showSaveDialog(dialogOptions)
    if (choice.canceled || !choice.filePath) return null
    const document = await readDocument(source)
    const names = layerNamesOf(document)
    if (content.startsWith('layer:') && !(names ?? ['notes']).includes(content.slice('layer:'.length))) {
      throw new TypeError('The document has no such layer.')
    }
    // A document folder's images are inside it (in `attachments/`, where Obsidian puts them); a file's are beside it.
    const base = document.folder ? source : dirname(source)
    const exported = exportMarkdown(document.text, text(title), options, names)
    const markdown = plainLinks(exported.markdown, (image) => (existsSync(join(base, 'attachments', image)) ? `attachments/${image}` : image))
    const { sections, skipped } = exported
    await writeExport(choice.filePath, options.format, markdown, text(title), base, printToPdf, settings.get().preferences.export)
    return { path: choice.filePath, sections, skipped }
  })
  ipcMain.handle(IPC.exportShow, (_event, file: unknown) => shell.showItemInFolder(text(file)))

  ipcMain.handle(IPC.searchStatus, () => index().status())
  ipcMain.handle(IPC.searchSync, async () => {
    await syncIndex()
    return index().status()
  })
  ipcMain.handle(IPC.searchQuery, (_event, query: unknown) => index().search(text(query)))
  ipcMain.handle(IPC.searchRelated, (_event, passage: unknown, exclude: unknown) =>
    index().related(text(passage), Array.isArray(exclude) ? exclude.filter((item): item is string => typeof item === 'string') : []))

  ipcMain.handle(IPC.notesState, () => notesState())
  ipcMain.handle(IPC.notesAddFolder, async (event) => {
    const options: OpenDialogOptions = { title: 'Add a folder of notes', properties: ['openDirectory'] }
    const owner = BrowserWindow.fromWebContents(event.sender)
    const result = owner ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options)
    if (result.canceled || !result.filePaths[0]) return null
    const chosen = result.filePaths[0]
    const { folders } = settings.get().notes
    if (folders.some((folder) => samePath(folder.path, chosen, process.platform))) return notesState()
    return changeNotes({ folders: [...folders, { path: chosen, on: true }] }, true)
  })
  ipcMain.handle(IPC.notesRemoveFolder, (_event, folder: unknown) =>
    changeNotes({ folders: settings.get().notes.folders.filter((item) => item.path !== text(folder)) }, true))
  ipcMain.handle(IPC.notesSetFolderOn, (_event, folder: unknown, on: unknown) =>
    changeNotes({ folders: settings.get().notes.folders.map((item) => (item.path === text(folder) ? { ...item, on: on === true } : item)) }, false))
  ipcMain.handle(IPC.notesAllowFile, (_event, file: unknown, allowed: unknown) => {
    const others = settings.get().notes.allowed.filter((item) => item !== text(file))
    return changeNotes({ allowed: allowed === true ? [...others, text(file)] : others }, true)
  })
  ipcMain.handle(IPC.notesSetModel, (_event, name: unknown) => changeNotes({ model: text(name) }, false))
  ipcMain.handle(IPC.notesSearch, async (_event, query: unknown, mode: unknown) => {
    await syncNotes()
    return notes().search(text(query), notesMode(mode), settings.get().notes.folders.filter((folder) => folder.on).map((folder) => folder.path))
  })
  ipcMain.handle(IPC.notesAround, (_event, id: unknown) => notes().around(Number(id)))
  ipcMain.handle(IPC.notesSummarize, async (_event, runId: unknown, query: unknown, mode: unknown, ids: unknown) => {
    const { model, problem } = await notesState()
    if (!model) throw new Error(problem ?? 'No local model is available.')
    const passages = notes().passages(Array.isArray(ids) ? ids.filter((id): id is number => typeof id === 'number') : [])
    if (!passages.length) throw new Error('There are no passages to summarize.')
    const run = text(runId)
    void notesModel.summarize(model, text(query), notesMode(mode) === 'exact', passages, (item) => mainWindow?.webContents.send(IPC.notesEvent, run, item))
  })
  ipcMain.handle(IPC.notesCancel, () => notesModel.cancel())
  ipcMain.handle(IPC.notesReveal, (_event, file: unknown) => {
    const inside = new PathGuard(() => settings.get().notes.folders.map((folder) => folder.path))
    shell.showItemInFolder(inside.resolve(file))
  })

  ipcMain.handle(IPC.aiSettings, () => aiSettingsState())
  ipcMain.handle(IPC.aiSaveConfig, (_event, config: AiConfig) => {
    settings.update({ ai: normalizeAiConfig(config) })
    return aiSettingsChanged()
  })
  ipcMain.handle(IPC.aiSetKey, async (_event, name: unknown, value: unknown) => {
    if (!SECRET_NAMES.includes(name as SecretName)) throw new TypeError('Unknown key name.')
    secrets.set(name as SecretName, typeof value === 'string' ? value : null)
    void aiService.refresh()
    return aiSettingsChanged()
  })
  ipcMain.handle(IPC.aiSetCompatBaseUrl, async (_event, url: unknown) => {
    const value = text(url).trim()
    if (value && !/^https?:\/\//i.test(value)) throw new Error('The base URL must start with http:// or https://')
    settings.update({ compatBaseUrl: value })
    void aiService.refresh()
    return aiSettingsChanged()
  })
  ipcMain.handle(IPC.aiOpenPrompts, async () => {
    await prompts.ensureDefaults()
    await shell.openPath(prompts.location)
  })
  ipcMain.handle(IPC.aiRun, (_event, request: AiRunRequest) => {
    if (!request || typeof request.task !== 'string' || typeof request.variables !== 'object') throw new TypeError('Expected an AI run request.')
    const messages = (list: unknown) => list === undefined || (Array.isArray(list) && list.every((message: Partial<AiMessage> | null) =>
      (message?.role === 'user' || message?.role === 'assistant') && (typeof message.content === 'string' || Array.isArray(message.content))))
    if (!messages(request.history) || !messages(request.continuation)) throw new TypeError('Expected the chat history as a list of messages.')
    if (request.tools !== undefined && !Array.isArray(request.tools)) throw new TypeError('Expected a list of tools.')
    return ai.start(request)
  })
  ipcMain.handle(IPC.aiCancel, (_event, runId: unknown) => ai.cancel(text(runId)))
  ipcMain.handle(IPC.aiKeep, (_event, use: Partial<AiUse> | null) => {
    if (!use || typeof use.did !== 'string' || typeof use.summary !== 'string' || !Array.isArray(use.runs) || !use.runs.every((id) => typeof id === 'string')) {
      throw new TypeError('Expected what the AI did.')
    }
    return ai.keep({ did: use.did.slice(0, 60), summary: use.summary.slice(0, 300), runs: use.runs, error: typeof use.error === 'string' ? use.error : undefined })
  })
  ipcMain.handle(IPC.aiRender, async (_event, task: unknown, variables: unknown) => {
    if (typeof task !== 'string' || !(task in DEFAULT_PROMPTS) || typeof variables !== 'object' || variables === null) {
      throw new TypeError('Expected a task and its variables.')
    }
    return renderTemplate(await prompts.template(task as AiRunRequest['task']), variables as Record<string, string>)
  })
  ipcMain.handle(IPC.chatsList, () => chats.list())
  ipcMain.handle(IPC.chatsLoad, (_event, id: unknown) => chats.load(text(id)))
  ipcMain.handle(IPC.chatsSave, (_event, chat: unknown) => {
    const value = chat as Partial<SavedChat> | null
    if (!value || typeof value.id !== 'string' || typeof value.createdAt !== 'string' || !Array.isArray(value.turns) || !Array.isArray(value.transcript)) {
      throw new TypeError('Not a chat.')
    }
    const profileId = typeof value.profileId === 'string' ? value.profileId : null
    const name = typeof value.name === 'string' ? value.name.slice(0, 100) : null
    const document = typeof value.document === 'string' ? value.document : null
    return chats.save({ id: value.id, name, createdAt: value.createdAt, document, profileId, turns: value.turns, transcript: value.transcript })
  })
  ipcMain.handle(IPC.chatsMoved, (_event, from: unknown, to: unknown) => chats.moved(text(from), text(to)))
  ipcMain.handle(IPC.chatsRemove, (_event, id: unknown) => chats.remove(text(id)))
  ipcMain.handle(IPC.ollamaStatus, () => ollama.status())
  ipcMain.handle(IPC.ollamaSearchHf, (_event, query: unknown) => huggingFace.search(text(query)))
  ipcMain.handle(IPC.ollamaHfVariants, (_event, repo: unknown) => huggingFace.variants(text(repo)))
  ipcMain.handle(IPC.ollamaPull, (_event, name: unknown) => ollama.pull(text(name).trim()))
  ipcMain.handle(IPC.ollamaCancelPull, (_event, name: unknown) => ollama.cancelPull(text(name)))
  ipcMain.handle(IPC.ollamaRemove, (_event, name: unknown) => ollama.remove(text(name)))
  ipcMain.handle(IPC.ollamaUnload, (_event, name: unknown) => ollama.unload(text(name)))
  ipcMain.handle(IPC.ollamaSetUrl, async (_event, url: unknown) => {
    const value = text(url).trim().replace(/\/+$/, '')
    if (value && !/^https?:\/\//i.test(value)) throw new Error('The Ollama address must start with http:// or https://')
    settings.update({ ollamaUrl: value === DEFAULT_OLLAMA_URL ? '' : value })
    void aiService.refresh()
    return aiSettingsChanged()
  })

  ipcMain.handle(IPC.filesRename, async (_event, file: unknown, name: unknown) => {
    const target = guard.resolve(file)
    const renamed = await ((await isFolderDocument(target)) ? renameLayerDocument(target, text(name).trim()) : renameFile(target, text(name)))
    await relocated(target, renamed)
    return renamed
  })
  ipcMain.handle(IPC.filesMove, async (_event, item: unknown, folder: unknown) => {
    const source = guard.resolve(item)
    if (settings.get().workspaceRoots.some((root) => samePath(root, source, process.platform))) throw new Error('A workspace folder can’t be moved from here.')
    const moved = await moveEntry(source, guard.resolve(folder))
    await relocated(source, moved)
    return moved
  })
  ipcMain.handle(IPC.filesTrash, async (_event, file: unknown) => {
    const target = guard.resolve(file)
    const trash = (item: string) => shell.trashItem(item)
    const trashed = (await isFolderDocument(target))
      ? { folder: await trashFolderDocument(target, trash) }
      : { file: await trashFile(target, trash) }
    const undoId = randomUUID()
    trashedFiles.set(undoId, trashed)
    if (trashedFiles.size > 20) trashedFiles.delete(trashedFiles.keys().next().value as string)
    return { undoId }
  })
  ipcMain.handle(IPC.filesRestore, async (_event, undoId: unknown) => {
    const entry = trashedFiles.get(text(undoId))
    if (!entry) throw new Error('That deletion can no longer be undone.')
    if ('folder' in entry) await restoreFolderDocument(entry.folder)
    else await restoreFile(entry.file)
    trashedFiles.delete(text(undoId))
  })
  ipcMain.handle(IPC.documentsCreate, async (_event, parent: unknown, name: unknown) => {
    const error = validateName(text(name))
    if (error) throw new Error(error)
    return createLayerDocument(guard.resolve(parent), text(name).trim())
  })
  ipcMain.handle(IPC.documentsConvert, async (_event, file: unknown) => {
    const converted = await convertFileToFolder(guard.resolve(file))
    return converted.folder
  })
  ipcMain.handle(IPC.documentsUndoConvert, (_event, folder: unknown) => undoConversion(guard.resolve(folder), (item) => shell.trashItem(item)))
  ipcMain.handle(IPC.documentsChangeLayers, (_event, folder: unknown, change: LayerChange) => {
    if (!change || typeof change !== 'object') throw new TypeError('change must be an object')
    return changeLayers(guard.resolve(folder), change, backups, (item) => shell.trashItem(item))
  })
  ipcMain.handle(IPC.documentsSetFields, (_event, folder: unknown, id: unknown, change: unknown, expected: unknown) => {
    if (typeof id !== 'string' || !id) throw new TypeError('id must be a section id')
    const value = change as Partial<FieldChange> | null
    if (!value || typeof value.set !== 'object' || value.set === null || Array.isArray(value.set) || !Array.isArray(value.remove)) {
      throw new TypeError('change must be { set, remove }')
    }
    const remove = value.remove.filter((key): key is string => typeof key === 'string')
    return setSectionFields(guard.resolve(folder), id, { set: value.set, remove }, typeof expected === 'number' ? expected : null, backups)
  })
  ipcMain.handle(IPC.documentsSetLocked, (_event, folder: unknown, layer: unknown, locked: unknown, expected: unknown) => {
    if (typeof layer !== 'string' || !layer || typeof locked !== 'boolean') throw new TypeError('layer must be a name and locked a boolean')
    return setLayerLocked(guard.resolve(folder), layer, locked, typeof expected === 'number' ? expected : null, backups)
  })
  ipcMain.handle(IPC.documentsSetTrackUnits, (_event, folder: unknown, on: unknown, expected: unknown) => {
    if (typeof on !== 'boolean') throw new TypeError('on must be a boolean')
    return setTrackUnits(guard.resolve(folder), on, typeof expected === 'number' ? expected : null, backups)
  })
  ipcMain.handle(IPC.documentsSetOwnWords, (_event, folder: unknown, on: unknown, expected: unknown) => {
    if (typeof on !== 'boolean') throw new TypeError('on must be a boolean')
    return setOwnWords(guard.resolve(folder), on, typeof expected === 'number' ? expected : null, backups)
  })
  ipcMain.handle(IPC.documentsReadSessions, (_event, folder: unknown) => readSessions(guard.resolve(folder)))
  ipcMain.handle(IPC.documentsAddSession, (_event, folder: unknown, record: unknown) => addSession(guard.resolve(folder), record))
  ipcMain.handle(IPC.documentsRemoveSession, (_event, folder: unknown, at: unknown, date: unknown, unit: unknown) => {
    if (typeof at !== 'number' || typeof date !== 'string' || typeof unit !== 'string') throw new TypeError('a session is named by its place, day and unit')
    return removeSession(guard.resolve(folder), at, date, unit)
  })
  ipcMain.handle(IPC.documentsReadViews, (_event, folder: unknown) => readViews(guard.resolve(folder)))
  ipcMain.handle(IPC.documentsSaveViews, (_event, folder: unknown, views: unknown) => saveViews(guard.resolve(folder), views))
  // Images come from anywhere the user picks or drops them; only image files are copied, and only into the document.
  ipcMain.handle(IPC.documentsAddImages, async (event, folder: unknown, files: unknown) => {
    const target = guard.resolve(folder)
    let sources = Array.isArray(files) ? files.filter((file): file is string => typeof file === 'string' && file.length > 0) : null
    if (!sources) {
      const options: OpenDialogOptions = {
        title: 'Add images',
        properties: ['openFile', 'multiSelections'],
        filters: [{ name: 'Images', extensions: [...IMAGE_EXTENSIONS].map((extension) => extension.slice(1)) }],
      }
      const owner = BrowserWindow.fromWebContents(event.sender)
      const result = owner ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options)
      if (result.canceled) return []
      sources = result.filePaths
    }
    return addAttachments(target, sources)
  })
  ipcMain.handle(IPC.filesReveal, async (_event, target: unknown) => {
    const resolved = guard.resolve(target)
    if ((await stat(resolved)).isDirectory()) {
      const error = await shell.openPath(resolved)
      if (error) throw new Error(error)
    } else {
      shell.showItemInFolder(resolved)
    }
  })
  ipcMain.handle(IPC.foldersTrash, async (_event, folder: unknown) => {
    const resolved = guard.resolve(folder)
    if (settings.get().workspaceRoots.some((root) => samePath(root, resolved, process.platform))) {
      throw new Error('This is a workspace folder. Use “Remove from workspace” instead; its files are not touched.')
    }
    if (!(await stat(resolved)).isDirectory()) throw new Error('That is not a folder.')
    await shell.trashItem(resolved)
  })
}

function text(value: unknown): string {
  if (typeof value !== 'string') throw new TypeError('Expected a string.')
  return value
}

aiService.on('status', (status) => {
  mainWindow?.webContents.send(IPC.aiStatusChanged, status)
})

/**
 * Opens folders and files in the running window: folders join the workspace (a
 * document folder also opens), and a file opens with its folder in the workspace.
 */
async function openPaths(paths: readonly string[]): Promise<void> {
  const window = mainWindow
  if (!window || paths.length === 0) return
  const plan = await planLaunch(settings.get().workspaceRoots, paths, isFolderDocument)
  if (plan.roots.length !== settings.get().workspaceRoots.length) {
    settings.update({ workspaceRoots: plan.roots })
    rootsChanged()
  }
  window.webContents.send(IPC.workspaceChanged, { roots: settings.get().workspaceRoots, open: plan.open })
}

/** The Open File… and Open Folder… dialogs of the menu bar. */
async function chooseAndOpen(kind: 'file' | 'folder'): Promise<void> {
  const window = mainWindow
  if (!window) return
  const options: OpenDialogOptions = kind === 'file'
    ? { title: 'Open file', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Markdown', extensions: ['md', 'markdown'] }, { name: 'All files', extensions: ['*'] }] }
    : { title: 'Open folder', properties: ['openDirectory', 'multiSelections'] }
  const result = await dialog.showOpenDialog(window, options)
  if (!result.canceled) await openPaths(result.filePaths)
}

app.on('second-instance', (_event, argv) => {
  if (!mainWindow) return
  // Started again with something to open: VERDANDI_OPEN belongs to the first start, so only the arguments count.
  void openPaths(launchCandidates(argv.slice(1), undefined, [process.execPath, app.getAppPath()]))
  void shownDocument(argv, settings.get().workspaceRoots).then((open) => {
    if (open) mainWindow?.webContents.send(IPC.workspaceChanged, { roots: settings.get().workspaceRoots, open })
  })
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.focus()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

// will-quit fires only after every window has closed, i.e. after the renderer has
// flushed unsaved edits, so nothing is stopped if a window refuses to close.
app.on('will-quit', () => {
  desktopSync.stop()
  watcher.close()
  dictionary?.close()
  searchIndex?.close()
  notesModel.cancel()
  notesIndex?.close()
  aiService.stop()
})

void app.whenReady().then(() => {
  nativeTheme.themeSource = settings.get().preferences.appearance.theme
  applySpelling(settings.get().preferences.spelling)
  registerLocalFileProtocol()
  registerModels()
  registerAppPage()
  registerIpc()
  Menu.setApplicationMenu(buildAppMenu({
    openFile: () => void chooseAndOpen('file'),
    openFolder: () => void chooseAndOpen('folder'),
    command: (command) => mainWindow?.webContents.send(IPC.menuCommand, command),
  }))
  void BackupStore.prune(backupsDir, BACKUP_RETENTION_DAYS)
  launchReady = applyLaunch(process.argv).then((open) => {
    launchOpen = open
  }, () => {})
  void prompts.ensureDefaults()
  createWindow()
  watcher.setRoots(settings.get().workspaceRoots)
  void aiService.start()
  void desktopSync.start()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})
