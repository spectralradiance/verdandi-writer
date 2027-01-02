import { contextBridge, ipcRenderer, type IpcRendererEvent, webUtils } from 'electron'

import type { AiEvent, AiSettingsState } from '../shared/ai'
import type { NotesEvent } from '../shared/notesAsk'
import { type DailyWords, type SyncState, type DictionaryDownload, IPC, type OllamaPullProgress, type VerdandiApi, type SearchStatus, type MenuCommand, type AiServiceStatus, type WorkspaceState } from '../shared/ipc'

const api: VerdandiApi = {
  preferences: {
    get: () => ipcRenderer.invoke(IPC.preferencesGet),
    save: (preferences) => ipcRenderer.invoke(IPC.preferencesSave, preferences),
  },
  spelling: {
    state: () => ipcRenderer.invoke(IPC.spellingState),
    addWord: (word) => ipcRenderer.invoke(IPC.spellingAddWord, word),
    removeWord: (word) => ipcRenderer.invoke(IPC.spellingRemoveWord, word),
  },
  aiService: {
    getStatus: () => ipcRenderer.invoke(IPC.aiStatus),
    getLogs: () => ipcRenderer.invoke(IPC.aiLogs),
    start: () => ipcRenderer.invoke(IPC.aiStart),
    stop: () => ipcRenderer.invoke(IPC.aiStop),
    onStatus: (listener) => {
      const handler = (_event: IpcRendererEvent, status: AiServiceStatus): void => listener(status)
      ipcRenderer.on(IPC.aiStatusChanged, handler)
      return () => {
        ipcRenderer.removeListener(IPC.aiStatusChanged, handler)
      }
    },
  },
  workspace: {
    get: () => ipcRenderer.invoke(IPC.workspaceGet),
    addRoot: () => ipcRenderer.invoke(IPC.workspaceAddRoot),
    removeRoot: (path) => ipcRenderer.invoke(IPC.workspaceRemoveRoot, path),
    onChanged: (listener) => {
      const handler = (_event: IpcRendererEvent, state: WorkspaceState): void => listener(state)
      ipcRenderer.on(IPC.workspaceChanged, handler)
      return () => {
        ipcRenderer.removeListener(IPC.workspaceChanged, handler)
      }
    },
    onMenuCommand: (listener) => {
      const handler = (_event: IpcRendererEvent, command: MenuCommand): void => listener(command)
      ipcRenderer.on(IPC.menuCommand, handler)
      return () => {
        ipcRenderer.removeListener(IPC.menuCommand, handler)
      }
    },
  },
  window: {
    platform: process.platform,
    menuNames: () => ipcRenderer.invoke(IPC.windowMenuNames),
    showMenu: (x, y, index) => ipcRenderer.invoke(IPC.windowMenu, x, y, index),
    // Synchronous, so the main process has it before the browser's context-menu event that follows.
    setTextMenu: (options) => { ipcRenderer.sendSync(IPC.windowTextMenuContext, options) },
    onTextMenuDictionary: (listener) => {
      const handler = (_event: IpcRendererEvent, word: string): void => listener(word)
      ipcRenderer.on(IPC.windowTextMenuDictionary, handler)
      return () => {
        ipcRenderer.removeListener(IPC.windowTextMenuDictionary, handler)
      }
    },
    onTextMenuReadAloud: (listener) => {
      const handler = (): void => listener()
      ipcRenderer.on(IPC.windowTextMenuReadAloud, handler)
      return () => {
        ipcRenderer.removeListener(IPC.windowTextMenuReadAloud, handler)
      }
    },
    setMenuState: (state) => ipcRenderer.send(IPC.windowMenuState, state),
    setTitleBarColors: (colors) => ipcRenderer.send(IPC.windowTitleBar, colors),
  },
  files: {
    read: (path, options) => ipcRenderer.invoke(IPC.filesRead, path, options),
    write: (request) => ipcRenderer.invoke(IPC.filesWrite, request),
    rename: (path, name) => ipcRenderer.invoke(IPC.filesRename, path, name),
    move: (path, folder) => ipcRenderer.invoke(IPC.filesMove, path, folder),
    trash: (path) => ipcRenderer.invoke(IPC.filesTrash, path),
    restore: (undoId) => ipcRenderer.invoke(IPC.filesRestore, undoId),
    reveal: (path) => ipcRenderer.invoke(IPC.filesReveal, path),
    pathOf: (file) => webUtils.getPathForFile(file),
    onChanged: (listener) => {
      const handler = (_event: IpcRendererEvent, paths: string[]): void => listener(paths)
      ipcRenderer.on(IPC.filesChanged, handler)
      return () => {
        ipcRenderer.removeListener(IPC.filesChanged, handler)
      }
    },
  },
  folders: {
    read: (path) => ipcRenderer.invoke(IPC.foldersRead, path),
    create: (parent, name) => ipcRenderer.invoke(IPC.foldersCreate, parent, name),
    rename: (path, name) => ipcRenderer.invoke(IPC.foldersRename, path, name),
    trash: (path) => ipcRenderer.invoke(IPC.foldersTrash, path),
  },
  documents: {
    create: (parent, name) => ipcRenderer.invoke(IPC.documentsCreate, parent, name),
    convert: (path) => ipcRenderer.invoke(IPC.documentsConvert, path),
    undoConvert: (folder) => ipcRenderer.invoke(IPC.documentsUndoConvert, folder),
    changeLayers: (folder, change) => ipcRenderer.invoke(IPC.documentsChangeLayers, folder, change),
    setFields: (folder, id, change, expectedMtimeMs) => ipcRenderer.invoke(IPC.documentsSetFields, folder, id, change, expectedMtimeMs),
    setLocked: (folder, layer, locked, expectedMtimeMs) => ipcRenderer.invoke(IPC.documentsSetLocked, folder, layer, locked, expectedMtimeMs),
    setTrackUnits: (folder, on, expectedMtimeMs) => ipcRenderer.invoke(IPC.documentsSetTrackUnits, folder, on, expectedMtimeMs),
    setOwnWords: (folder, on, expectedMtimeMs) => ipcRenderer.invoke(IPC.documentsSetOwnWords, folder, on, expectedMtimeMs),
    readSessions: (folder) => ipcRenderer.invoke(IPC.documentsReadSessions, folder),
    addSession: (folder, record) => ipcRenderer.invoke(IPC.documentsAddSession, folder, record),
    removeSession: (folder, record) => ipcRenderer.invoke(IPC.documentsRemoveSession, folder, record.at, record.date, record.unit),
    readViews: (folder) => ipcRenderer.invoke(IPC.documentsReadViews, folder),
    saveViews: (folder, views) => ipcRenderer.invoke(IPC.documentsSaveViews, folder, views),
    addImages: (folder, files) => ipcRenderer.invoke(IPC.documentsAddImages, folder, files),
  },
  dictionary: {
    status: () => ipcRenderer.invoke(IPC.dictionaryStatus),
    choose: () => ipcRenderer.invoke(IPC.dictionaryChoose),
    download: () => ipcRenderer.invoke(IPC.dictionaryDownload),
    cancelDownload: () => ipcRenderer.invoke(IPC.dictionaryCancelDownload),
    onDownload: (listener) => {
      const handler = (_event: IpcRendererEvent, status: DictionaryDownload): void => listener(status)
      ipcRenderer.on(IPC.dictionaryDownloadProgress, handler)
      return () => {
        ipcRenderer.removeListener(IPC.dictionaryDownloadProgress, handler)
      }
    },
    lookup: (word) => ipcRenderer.invoke(IPC.dictionaryLookup, word),
    search: (text, limit) => ipcRenderer.invoke(IPC.dictionarySearch, text, limit),
    ask: (question) => ipcRenderer.invoke(IPC.dictionaryAsk, question),
  },
  lexicon: {
    location: () => ipcRenderer.invoke(IPC.lexiconLocation),
    list: () => ipcRenderer.invoke(IPC.lexiconList),
    save: (entry) => ipcRenderer.invoke(IPC.lexiconSave, entry),
    remove: (word) => ipcRenderer.invoke(IPC.lexiconRemove, word),
  },
  ai: {
    settings: () => ipcRenderer.invoke(IPC.aiSettings),
    saveConfig: (config) => ipcRenderer.invoke(IPC.aiSaveConfig, config),
    onSettings: (listener) => {
      const handler = (_event: IpcRendererEvent, state: AiSettingsState): void => listener(state)
      ipcRenderer.on(IPC.aiSettingsChanged, handler)
      return () => {
        ipcRenderer.removeListener(IPC.aiSettingsChanged, handler)
      }
    },
    setKey: (name, value) => ipcRenderer.invoke(IPC.aiSetKey, name, value),
    setCompatBaseUrl: (url) => ipcRenderer.invoke(IPC.aiSetCompatBaseUrl, url),
    openPrompts: () => ipcRenderer.invoke(IPC.aiOpenPrompts),
    run: (request) => ipcRenderer.invoke(IPC.aiRun, request),
    cancel: (runId) => ipcRenderer.invoke(IPC.aiCancel, runId),
    keep: (use) => ipcRenderer.invoke(IPC.aiKeep, use),
    render: (task, variables) => ipcRenderer.invoke(IPC.aiRender, task, variables),
    onEvent: (listener) => {
      const handler = (_event: IpcRendererEvent, runId: string, event: AiEvent): void => listener(runId, event)
      ipcRenderer.on(IPC.aiEvent, handler)
      return () => {
        ipcRenderer.removeListener(IPC.aiEvent, handler)
      }
    },
  },
  chats: {
    list: () => ipcRenderer.invoke(IPC.chatsList),
    load: (id) => ipcRenderer.invoke(IPC.chatsLoad, id),
    save: (chat) => ipcRenderer.invoke(IPC.chatsSave, chat),
    moved: (from, to) => ipcRenderer.invoke(IPC.chatsMoved, from, to),
    remove: (id) => ipcRenderer.invoke(IPC.chatsRemove, id),
  },
  ollama: {
    status: () => ipcRenderer.invoke(IPC.ollamaStatus),
    pull: (name) => ipcRenderer.invoke(IPC.ollamaPull, name),
    cancelPull: (name) => ipcRenderer.invoke(IPC.ollamaCancelPull, name),
    remove: (name) => ipcRenderer.invoke(IPC.ollamaRemove, name),
    unload: (name) => ipcRenderer.invoke(IPC.ollamaUnload, name),
    setUrl: (url) => ipcRenderer.invoke(IPC.ollamaSetUrl, url),
    searchHf: (query) => ipcRenderer.invoke(IPC.ollamaSearchHf, query),
    hfVariants: (repo) => ipcRenderer.invoke(IPC.ollamaHfVariants, repo),
    onPull: (listener) => {
      const handler = (_event: IpcRendererEvent, progress: OllamaPullProgress): void => listener(progress)
      ipcRenderer.on(IPC.ollamaPullProgress, handler)
      return () => {
        ipcRenderer.removeListener(IPC.ollamaPullProgress, handler)
      }
    },
  },
  stats: {
    document: (folder) => ipcRenderer.invoke(IPC.statsDocument, folder),
    setGoal: (folder, words) => ipcRenderer.invoke(IPC.statsSetGoal, folder, words),
    daily: (days) => ipcRenderer.invoke(IPC.statsDaily, days),
    style: (file) => ipcRenderer.invoke(IPC.statsStyle, file),
    onChanged: (listener) => {
      const handler = (_event: IpcRendererEvent, days: DailyWords[]): void => listener(days)
      ipcRenderer.on(IPC.statsChanged, handler)
      return () => {
        ipcRenderer.removeListener(IPC.statsChanged, handler)
      }
    },
  },
  history: {
    list: (path) => ipcRenderer.invoke(IPC.historyList, path),
    read: (path, id) => ipcRenderer.invoke(IPC.historyRead, path, id),
    snapshot: (path, text, label) => ipcRenderer.invoke(IPC.historySnapshot, path, text, label),
  },
  exports: {
    document: (folder, title, options) => ipcRenderer.invoke(IPC.exportDocument, folder, title, options),
    showInFolder: (path) => ipcRenderer.invoke(IPC.exportShow, path),
  },
  search: {
    status: () => ipcRenderer.invoke(IPC.searchStatus),
    sync: () => ipcRenderer.invoke(IPC.searchSync),
    query: (text) => ipcRenderer.invoke(IPC.searchQuery, text),
    related: (text, exclude) => ipcRenderer.invoke(IPC.searchRelated, text, exclude),
    onProgress: (listener) => {
      const handler = (_event: IpcRendererEvent, status: SearchStatus): void => listener(status)
      ipcRenderer.on(IPC.searchProgress, handler)
      return () => {
        ipcRenderer.removeListener(IPC.searchProgress, handler)
      }
    },
  },
  sync: {
    state: () => ipcRenderer.invoke(IPC.syncState),
    connect: (url, token, folder) => ipcRenderer.invoke(IPC.syncConnect, url, token, folder),
    drives: () => ipcRenderer.invoke(IPC.syncDrives),
    signIn: (drive, folder) => ipcRenderer.invoke(IPC.syncSignIn, drive, folder),
    finishSignIn: (code) => ipcRenderer.invoke(IPC.syncFinishSignIn, code),
    disconnect: () => ipcRenderer.invoke(IPC.syncDisconnect),
    now: () => ipcRenderer.invoke(IPC.syncNow),
    dismiss: (id) => ipcRenderer.invoke(IPC.syncDismiss, id),
    chooseFolder: () => ipcRenderer.invoke(IPC.syncChooseFolder),
    tokenHelp: (url) => ipcRenderer.invoke(IPC.syncTokenHelp, url),
    onChanged: (listener) => {
      const handler = (_event: IpcRendererEvent, state: SyncState): void => listener(state)
      ipcRenderer.on(IPC.syncChanged, handler)
      return () => {
        ipcRenderer.removeListener(IPC.syncChanged, handler)
      }
    },
  },
  notes: {
    state: () => ipcRenderer.invoke(IPC.notesState),
    addFolder: () => ipcRenderer.invoke(IPC.notesAddFolder),
    removeFolder: (path) => ipcRenderer.invoke(IPC.notesRemoveFolder, path),
    setFolderOn: (path, on) => ipcRenderer.invoke(IPC.notesSetFolderOn, path, on),
    allowFile: (path, allowed) => ipcRenderer.invoke(IPC.notesAllowFile, path, allowed),
    setModel: (name) => ipcRenderer.invoke(IPC.notesSetModel, name),
    search: (query, mode) => ipcRenderer.invoke(IPC.notesSearch, query, mode),
    around: (id) => ipcRenderer.invoke(IPC.notesAround, id),
    summarize: (runId, query, mode, ids) => ipcRenderer.invoke(IPC.notesSummarize, runId, query, mode, ids),
    cancel: () => ipcRenderer.invoke(IPC.notesCancel),
    reveal: (path) => ipcRenderer.invoke(IPC.notesReveal, path),
    onProgress: (listener) => {
      const handler = (_event: IpcRendererEvent, progress: { done: number; total: number } | null): void => listener(progress)
      ipcRenderer.on(IPC.notesProgress, handler)
      return () => {
        ipcRenderer.removeListener(IPC.notesProgress, handler)
      }
    },
    onEvent: (listener) => {
      const handler = (_event: IpcRendererEvent, runId: string, event: NotesEvent): void => listener(runId, event)
      ipcRenderer.on(IPC.notesEvent, handler)
      return () => {
        ipcRenderer.removeListener(IPC.notesEvent, handler)
      }
    },
  },
}

contextBridge.exposeInMainWorld('verdandi', api)
