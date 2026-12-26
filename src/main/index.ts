import { app, BrowserWindow, shell } from 'electron'
import { join } from 'node:path'
import { registerAppIpc } from './app'
import { registerAiIpc } from './ai/ipc'
import { registerAnalysisIpc } from './analysis/ipc'
import { registerLibraryIpc } from './library/ipc'
import { registerMediaIpc } from './media/ipc'
import { handleMediaProtocol, registerMediaScheme } from './protocol'
import { registerProjectIpc } from './project/ipc'
import { registerRenderIpc } from './render/ipc'
import { registerTranscribeIpc } from './transcribe/ipc'
import { registerTtsIpc } from './tts/ipc'

registerMediaScheme()

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    show: false,
    backgroundColor: '#0b0b0f',
    title: 'Cutroom',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  })
  win.once('ready-to-show', () => win.show())
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })
  // End-to-end tests ask for a test hook (window.__cutroom) with ?e2e=1; normal runs never set it.
  const query = process.env.CUTROOM_E2E === '1' ? { e2e: '1' } : undefined
  if (process.env.ELECTRON_RENDERER_URL)
    void win.loadURL(process.env.ELECTRON_RENDERER_URL + (query ? '?e2e=1' : ''))
  else void win.loadFile(join(__dirname, '../renderer/index.html'), { query })
  return win
}

void app.whenReady().then(() => {
  handleMediaProtocol()
  registerAppIpc()
  registerProjectIpc()
  registerMediaIpc()
  registerTranscribeIpc()
  registerAnalysisIpc()
  registerAiIpc()
  registerLibraryIpc()
  registerTtsIpc()
  registerRenderIpc()
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
