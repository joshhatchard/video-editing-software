import { BrowserWindow, ipcMain } from 'electron'
import { channel, IPC_CHANNELS, IPC_EVENTS, type Api } from '@shared/ipc'

type Impl<NS extends keyof typeof IPC_CHANNELS> = Api[NS]

/** Register every method of one namespace. TypeScript forces the impl to match the shared Api. */
export function handle<NS extends keyof typeof IPC_CHANNELS>(ns: NS, impl: Impl<NS>): void {
  for (const method of IPC_CHANNELS[ns]) {
    const fn = (impl as Record<string, (...args: unknown[]) => unknown>)[method]
    if (typeof fn !== 'function') throw new Error(`IPC ${ns}:${method} has no handler`)
    ipcMain.handle(channel(ns, method), (_event, ...args: unknown[]) => fn.apply(impl, args))
  }
}

/** Push an event to every window. */
export function emit<K extends keyof typeof IPC_EVENTS>(
  event: K,
  payload: Parameters<Parameters<Api['on'][K]>[0]>[0],
): void {
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send(IPC_EVENTS[event], payload)
}
