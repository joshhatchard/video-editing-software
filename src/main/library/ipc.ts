import { handle } from '../ipc'
import { notImplemented } from '../notImplemented'
import { dataDir, ffmpegPath, ffprobePath } from '../paths'
import { makeAudioAnalyzer } from './audioFeatures'
import { makeFfmpegThumbnail, makeFfprobe } from './probe'
import { LibraryStore } from './store'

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

/** WS8 library: items stored as JSON in dataDir('library'); files are referenced in place, never downloaded. */
export function registerLibraryIpc(): void {
  handle('library', {
    list: (query) => libraryStore().list(query),
    add: (paths, meta) => libraryStore().add(paths, meta),
    update: (id, patch) => libraryStore().update(id, patch),
    remove: (id) => libraryStore().remove(id),
    toAsset: (id) => libraryStore().toAsset(id),
    autoTag: async () => notImplemented('Tagging clips with AI', 'WS8'),
  })
}
