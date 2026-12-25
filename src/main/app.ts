import { app, dialog, shell, BrowserWindow } from 'electron'
import { handle } from './ipc'

export function registerAppIpc(): void {
  handle('app', {
    version: async () => app.getVersion(),
    platform: async () => process.platform,
    openFiles: async (opts) => {
      const win = BrowserWindow.getFocusedWindow()
      const props: ('openFile' | 'multiSelections')[] =
        opts.multi === false ? ['openFile'] : ['openFile', 'multiSelections']
      const res = win
        ? await dialog.showOpenDialog(win, { title: opts.title, filters: opts.filters, properties: props })
        : await dialog.showOpenDialog({ title: opts.title, filters: opts.filters, properties: props })
      return res.canceled ? [] : res.filePaths
    },
    saveFile: async (opts) => {
      const res = await dialog.showSaveDialog({
        title: opts.title,
        defaultPath: opts.defaultPath,
        filters: opts.filters,
      })
      return res.canceled || !res.filePath ? null : res.filePath
    },
    revealInFolder: async (path) => shell.showItemInFolder(path),
  })
}
