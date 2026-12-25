import type {
  AiEditRequest,
  AiEditResponse,
  AiEvent,
  AiProviderId,
  AiProviderStatus,
  AiSettings,
  AnalysisResult,
  AnalysisSettings,
  ExportPreset,
  LibraryItem,
  LibraryQuery,
  MediaAsset,
  MediaRole,
  Project,
  RenderJob,
  Transcript,
  TranscribeProgress,
  TtsRequest,
  TtsResult,
  TtsVoice,
} from './schema'

/**
 * The renderer talks to the main process ONLY through `window.api`, typed by `Api` below.
 * Each namespace is owned by one workstream (see docs/WORKSTREAMS.md). To add a method:
 *   1. add it here,
 *   2. add the channel to IPC_CHANNELS,
 *   3. handle it in src/main/<area>/ipc.ts,
 *   4. it is exposed automatically by src/preload/index.ts.
 */
export interface Api {
  app: {
    version(): Promise<string>
    platform(): Promise<string>
    /** Opens a native file picker. */
    openFiles(opts: {
      title?: string
      filters?: { name: string; extensions: string[] }[]
      multi?: boolean
    }): Promise<string[]>
    saveFile(opts: {
      title?: string
      defaultPath?: string
      filters?: { name: string; extensions: string[] }[]
    }): Promise<string | null>
    revealInFolder(path: string): Promise<void>
  }
  project: {
    create(opts: { name: string; aspect?: Project['settings']['aspect']; brief?: string }): Promise<Project>
    open(path: string): Promise<{ project: Project; path: string }>
    save(project: Project, path?: string): Promise<{ path: string }>
    recent(): Promise<{ name: string; path: string; updatedAt: string }[]>
  }
  media: {
    /** Probe files, make thumbnails/waveforms, and return assets ready to add to the project. */
    import(paths: string[], role?: MediaRole): Promise<MediaAsset[]>
    /** URL the renderer can use in <video>/<img>/<audio> (custom `media://` protocol with range support). */
    url(path: string): Promise<string>
    waveform(asset: MediaAsset): Promise<number[]>
  }
  transcribe: {
    run(asset: MediaAsset, opts?: { language?: string }): Promise<Transcript>
    cancel(mediaId: string): Promise<void>
  }
  analysis: {
    run(
      asset: MediaAsset,
      transcript: Transcript | null,
      settings?: Partial<AnalysisSettings>,
    ): Promise<AnalysisResult>
  }
  ai: {
    providers(): Promise<AiProviderStatus[]>
    getSettings(): Promise<AiSettings>
    setSettings(settings: Partial<AiSettings> & { apiKey?: string }): Promise<AiSettings>
    edit(request: AiEditRequest): Promise<AiEditResponse>
    cancel(requestId: string): Promise<void>
  }
  library: {
    list(query?: LibraryQuery): Promise<LibraryItem[]>
    add(
      paths: string[],
      meta?: { tags?: string[]; description?: string; role?: MediaRole },
    ): Promise<LibraryItem[]>
    update(
      id: string,
      patch: Partial<Pick<LibraryItem, 'name' | 'tags' | 'description' | 'role'>>,
    ): Promise<LibraryItem>
    remove(id: string): Promise<void>
    /** Turns a library item into a MediaAsset the project can reference. */
    toAsset(id: string): Promise<MediaAsset>
    /**
     * Suggests tags and a description for each item from a few frames, its file name and any speech, using the
     * selected AI provider (the mock tagger in tests). Adds tags to the user's own and fills only an empty description.
     * Returns the updated items; items that couldn't be tagged are left out.
     */
    autoTag(ids: string[]): Promise<LibraryItem[]>
  }
  tts: {
    voices(): Promise<TtsVoice[]>
    speak(request: TtsRequest): Promise<TtsResult>
  }
  render: {
    start(project: Project, outputPath: string, preset: ExportPreset): Promise<RenderJob>
    cancel(jobId: string): Promise<void>
  }
  /** Synchronous helpers that run in the preload (no IPC round trip). */
  files: {
    /** Real path of a File from a drag-and-drop or <input type=file> (Electron 32+ removed File.path). Empty string if it has none. */
    pathFor(file: File): string
  }
  /** Main → renderer push events. Each returns an unsubscribe function. */
  on: {
    transcribeProgress(cb: (p: TranscribeProgress) => void): () => void
    aiEvent(cb: (e: AiEvent) => void): () => void
    renderProgress(cb: (job: RenderJob) => void): () => void
  }
}

/** Channel name = `${namespace}:${method}`. Kept as data so preload can expose everything generically. */
export const IPC_CHANNELS = {
  app: ['version', 'platform', 'openFiles', 'saveFile', 'revealInFolder'],
  project: ['create', 'open', 'save', 'recent'],
  media: ['import', 'url', 'waveform'],
  transcribe: ['run', 'cancel'],
  analysis: ['run'],
  ai: ['providers', 'getSettings', 'setSettings', 'edit', 'cancel'],
  library: ['list', 'add', 'update', 'remove', 'toAsset', 'autoTag'],
  tts: ['voices', 'speak'],
  render: ['start', 'cancel'],
} as const satisfies { [K in Exclude<keyof Api, 'on' | 'files'>]: readonly (keyof Api[K])[] }

export const IPC_EVENTS = {
  transcribeProgress: 'event:transcribeProgress',
  aiEvent: 'event:aiEvent',
  renderProgress: 'event:renderProgress',
} as const satisfies { [K in keyof Api['on']]: string }

export type InvokeNamespace = keyof typeof IPC_CHANNELS
export const channel = (ns: string, method: string): string => `${ns}:${method}`

/** Re-exported for adapter implementations. */
export type { AiProviderId }
