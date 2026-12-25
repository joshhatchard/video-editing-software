import { handle } from '../ipc'
import { dataDir, ffmpegPath, ffprobePath } from '../paths'
import { makeAudioAnalyzer } from './audioFeatures'
import { makeFfmpegThumbnail, makeFfprobe } from './probe'
import { LibraryStore } from './store'
import { autoTagItems, fileNameTagger, makeFrameExtractor, mockTagger, type ClipTagger } from './tagging'

let store: LibraryStore | null = null

/** One store per app run, created on first use (dataDir needs the app to be ready). */
export function libraryStore(): LibraryStore {
  store ??= new LibraryStore({
    dir: dataDir('library'),
    probe: makeFfprobe(ffprobePath()),
    makeThumbnail: makeFfmpegThumbnail(ffmpegPath()),
    analyzeAudio: makeAudioAnalyzer(ffmpegPath()),
  })
  return store
}

let taggerSource: () => ClipTagger | null = () => null

/**
 * The AI side (WS6) registers a function that returns a tagger for the currently selected provider, or null
 * when that provider can't look at pictures. Without one, clips are tagged from their file names.
 */
export function setClipTaggerSource(source: () => ClipTagger | null): void {
  taggerSource = source
}

export function currentTagger(): ClipTagger {
  if (process.env.CUTROOM_AI === 'mock') return mockTagger
  return taggerSource() ?? fileNameTagger
}

/** WS8 library: items stored as JSON in dataDir('library'); files are referenced in place, never downloaded. */
export function registerLibraryIpc(): void {
  handle('library', {
    list: (query) => libraryStore().list(query),
    add: (paths, meta) => libraryStore().add(paths, meta),
    update: (id, patch) => libraryStore().update(id, patch),
    remove: (id) => libraryStore().remove(id),
    toAsset: (id) => libraryStore().toAsset(id),
    autoTag: (ids) =>
      autoTagItems(libraryStore(), ids, {
        tagger: currentTagger(),
        extractFrames: makeFrameExtractor(ffmpegPath()),
      }),
  })
}
