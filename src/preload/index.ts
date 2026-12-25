import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { channel, IPC_CHANNELS, IPC_EVENTS, type Api } from '../shared/ipc'

/** Builds window.api generically from the channel table, so new methods need no preload edits. */
const api: Record<string, unknown> = {}
for (const [ns, methods] of Object.entries(IPC_CHANNELS)) {
  const group: Record<string, unknown> = {}
  for (const m of methods) group[m] = (...args: unknown[]) => ipcRenderer.invoke(channel(ns, m), ...args)
  api[ns] = group
}
const on: Record<string, unknown> = {}
for (const [name, ch] of Object.entries(IPC_EVENTS)) {
  on[name] = (cb: (payload: unknown) => void) => {
    const listener = (_e: unknown, payload: unknown) => cb(payload)
    ipcRenderer.on(ch, listener)
    return () => ipcRenderer.removeListener(ch, listener)
  }
}
api.on = on
api.files = { pathFor: (file: File) => webUtils.getPathForFile(file) }

contextBridge.exposeInMainWorld('api', api as unknown as Api)
