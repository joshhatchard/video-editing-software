import { safeStorage } from 'electron'
import { readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { AiEditRequest } from '@shared/schema'
import { contextFromRequest, createAdapters, safeId } from './context'
import { childEnv, findBinary } from './findBinary'
import { AiSettingsStore } from './settings'
import { AiUserError, type CliAdapterDeps } from './types'
import { emit, handle } from '../ipc'
import { dataDir } from '../paths'

export function registerAiIpc(): void {
  const dir = dataDir('ai')
  const store = new AiSettingsStore({
    settingsPath: join(dir, 'settings.json'),
    keyPath: join(dir, 'api-key.bin'),
    read: (p) => {
      try {
        return readFileSync(p)
      } catch {
        return undefined
      }
    },
    write: (p, data) => writeFileSync(p, data, { mode: 0o600 }),
    remove: (p) => {
      try {
        unlinkSync(p)
      } catch {
        /* already gone */
      }
    },
    secure: () =>
      safeStorage.isEncryptionAvailable() &&
      !(process.platform === 'linux' && safeStorage.getSelectedStorageBackend?.() === 'basic_text'),
    encrypt: (plain) => safeStorage.encryptString(plain),
    decrypt: (data) => safeStorage.decryptString(data),
    forceMock: process.env.CUTROOM_AI === 'mock',
  })
  const cli: CliAdapterDeps = {
    settings: () => store.get(),
    runDir: (requestId) => dataDir('ai-runs', safeId(requestId)),
    findBinary: (name, override) => findBinary(name, override),
    envFor: (bin) => childEnv(bin),
    writeFile: (p, data) => writeFileSync(p, data),
  }
  const adapters = createAdapters(store, cli)
  const running = new Map<string, AbortController>()

  handle('ai', {
    providers: async () => Promise.all(Object.values(adapters).map((a) => a.detect())),
    getSettings: async () => store.get(),
    setSettings: async (patch) => store.update(patch),
    edit: async (raw) => {
      const req = AiEditRequest.parse(raw)
      const adapter = adapters[store.get().provider]
      const ac = new AbortController()
      running.set(req.requestId, ac)
      const started = Date.now()
      try {
        const reply = await adapter.run(contextFromRequest(req), {
          requestId: req.requestId,
          sessionId: req.sessionId,
          signal: ac.signal,
          onEvent: (e) => emit('aiEvent', e),
        })
        return {
          requestId: req.requestId,
          message: reply.message,
          editList: reply.editList,
          provider: adapter.id,
          durationMs: Date.now() - started,
          sessionId: reply.sessionId,
        }
      } catch (err) {
        const message =
          err instanceof AiUserError
            ? err.message
            : `Something went wrong: ${err instanceof Error ? err.message : String(err)}`
        emit('aiEvent', { type: 'error', requestId: req.requestId, error: message })
        throw err instanceof AiUserError ? err : new Error(message)
      } finally {
        running.delete(req.requestId)
        rmSync(join(dataDir('ai-runs'), safeId(req.requestId)), { recursive: true, force: true })
      }
    },
    cancel: async (id) => running.get(id)?.abort(),
  })
}
