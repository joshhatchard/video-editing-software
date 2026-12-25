import { handle } from '../ipc'
import { notImplemented } from '../notImplemented'

/** WS8 library: items stored as JSON in dataDir('library'); files are referenced in place, never downloaded. */
export function registerLibraryIpc(): void {
  handle('library', {
    list: async () => [],
    add: async () => notImplemented('Adding to the clip library', 'WS8'),
    update: async () => notImplemented('Editing library items', 'WS8'),
    remove: async () => notImplemented('Removing library items', 'WS8'),
    toAsset: async () => notImplemented('Using library items', 'WS8'),
  })
}
