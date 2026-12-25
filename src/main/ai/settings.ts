import { AiSettings } from '@shared/schema'
import { AiUserError } from './types'

export interface SettingsStoreDeps {
  read(path: string): Buffer | undefined
  write(path: string, data: Buffer | string): void
  remove(path: string): void
  /** Electron safeStorage. `secure` is false when the OS has no keychain (Linux without a keyring). */
  secure(): boolean
  encrypt(plain: string): Buffer
  decrypt(data: Buffer): string
  settingsPath: string
  keyPath: string
  /** CUTROOM_AI=mock forces the offline adapter (tests, CI, no AI installed). */
  forceMock: boolean
}

/**
 * AI settings live in the app's user-data folder as JSON. The optional API key is encrypted with the
 * OS keychain (safeStorage) in its own file, kept in the main process, and never returned to the renderer:
 * the renderer only sees `hasApiKey`.
 */
export class AiSettingsStore {
  private current: AiSettings
  private key: string | undefined

  constructor(private readonly deps: SettingsStoreDeps) {
    this.current = this.load()
    if (deps.forceMock) this.current = { ...this.current, provider: 'mock' }
  }

  get(): AiSettings {
    return { ...this.current, hasApiKey: this.apiKey() !== undefined }
  }

  update(patch: Partial<AiSettings> & { apiKey?: string }): AiSettings {
    const { apiKey, hasApiKey: _ignored, ...rest } = patch
    if (apiKey !== undefined) this.saveKey(apiKey.trim())
    const cleaned = Object.fromEntries(
      Object.entries(rest).map(([k, v]) => [k, typeof v === 'string' && v.trim() === '' ? undefined : v]),
    )
    this.current = AiSettings.parse({ ...this.current, ...cleaned })
    const { hasApiKey: _drop, ...toSave } = this.current
    // In forced-mock mode (tests, CI) nothing is written, so the user's real choice survives.
    if (!this.deps.forceMock) this.deps.write(this.deps.settingsPath, JSON.stringify(toSave, null, 2))
    return this.get()
  }

  apiKey(): string | undefined {
    if (this.key !== undefined) return this.key || undefined
    const data = this.deps.read(this.deps.keyPath)
    if (!data || !this.deps.secure()) {
      this.key = ''
      return undefined
    }
    try {
      this.key = this.deps.decrypt(data)
    } catch {
      this.key = ''
    }
    return this.key || undefined
  }

  private saveKey(key: string): void {
    if (!key) {
      this.deps.remove(this.deps.keyPath)
      this.key = ''
      return
    }
    if (!/^sk-ant-[\w-]{10,}$/.test(key))
      throw new AiUserError("That doesn't look like an Anthropic API key (it starts with sk-ant-).")
    if (!this.deps.secure()) {
      throw new AiUserError(
        "This computer has no secure keychain, so the key can't be stored safely. Use Claude Code or Codex instead.",
      )
    }
    this.deps.write(this.deps.keyPath, this.deps.encrypt(key))
    this.key = key
  }

  private load(): AiSettings {
    const raw = this.deps.read(this.deps.settingsPath)
    if (raw) {
      try {
        const parsed = AiSettings.safeParse(JSON.parse(raw.toString('utf8')))
        if (parsed.success) return parsed.data
      } catch {
        /* a broken settings file falls back to defaults */
      }
    }
    return AiSettings.parse({})
  }
}
