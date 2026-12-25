import { useState } from 'react'
import { RefreshCw } from 'lucide-react'
import type { AiProviderId } from '@shared/schema'
import { Button } from '../../components/ui/button'
import { cleanError } from './runTurn'
import { useAiChat } from './useAiChat'

const HELP: Partial<Record<AiProviderId, string>> = {
  'claude-code': 'Uses the Claude Code app on this computer and your own sign-in. Nothing to set up here.',
  codex: 'Uses the Codex app on this computer and your own sign-in. Nothing to set up here.',
  'anthropic-api': 'Uses your own Anthropic API key. Billed per use by Anthropic.',
  mock: 'A simple offline editor for trying the app. No AI involved.',
}

/** Pick the AI, see whether it's installed, and set the optional model, app path and API key. */
export function AiSettingsPanel({ onClose }: { onClose: () => void }) {
  const { settings, providers, saveSettings, loadSettings } = useAiChat()
  const [model, setModel] = useState(settings?.model ?? '')
  const [binaryPath, setBinaryPath] = useState(settings?.binaryPath ?? '')
  const [apiKey, setApiKey] = useState('')
  const [error, setError] = useState('')
  const [checking, setChecking] = useState(false)
  if (!settings) return null

  const save = async (patch: Parameters<typeof saveSettings>[0]) => {
    setError('')
    try {
      await saveSettings(patch)
    } catch (err) {
      setError(cleanError(err))
    }
  }
  const isCli = settings.provider === 'claude-code' || settings.provider === 'codex'

  return (
    <div
      className="space-y-3 rounded-md border border-line bg-panel-2/60 p-2 text-xs"
      data-testid="ai-settings"
    >
      <fieldset className="space-y-1">
        <legend className="mb-1 flex w-full items-center justify-between font-semibold text-muted">
          Editor
          <Button
            variant="ghost"
            size="sm"
            aria-label="Check again"
            disabled={checking}
            onClick={async () => {
              setChecking(true)
              await loadSettings().finally(() => setChecking(false))
            }}
          >
            <RefreshCw size={12} className={checking ? 'animate-spin' : ''} />
          </Button>
        </legend>
        {providers.map((p) => (
          <label key={p.id} className="flex cursor-pointer gap-2 rounded px-1 py-1 hover:bg-panel-2">
            <input
              type="radio"
              name="ai-provider"
              checked={settings.provider === p.id}
              onChange={() => void save({ provider: p.id })}
              className="mt-0.5 accent-[var(--color-accent)]"
            />
            <span className="min-w-0">
              <span className="flex items-center gap-1.5">
                <span className={`h-1.5 w-1.5 rounded-full ${p.available ? 'bg-emerald-400' : 'bg-muted'}`} />
                {p.label}
                {p.version && <span className="text-muted">{p.version}</span>}
              </span>
              <span className="block text-muted">{p.available ? HELP[p.id] : p.detail}</span>
            </span>
          </label>
        ))}
      </fieldset>

      {settings.provider !== 'mock' && (
        <label className="block space-y-1">
          <span className="text-muted">Model (optional)</span>
          <input
            className="w-full rounded border border-line bg-bg px-2 py-1"
            placeholder={settings.provider === 'anthropic-api' ? 'claude-opus-5-6' : 'The app’s default'}
            value={model}
            onChange={(e) => setModel(e.target.value)}
            onBlur={() => model !== (settings.model ?? '') && void save({ model })}
          />
        </label>
      )}

      {isCli && (
        <label className="block space-y-1">
          <span className="text-muted">App location (only if it isn’t found)</span>
          <input
            className="w-full rounded border border-line bg-bg px-2 py-1"
            placeholder={
              settings.provider === 'codex' ? '/opt/homebrew/bin/codex' : '/opt/homebrew/bin/claude'
            }
            value={binaryPath}
            onChange={(e) => setBinaryPath(e.target.value)}
            onBlur={() => binaryPath !== (settings.binaryPath ?? '') && void save({ binaryPath })}
          />
        </label>
      )}

      {settings.provider === 'anthropic-api' && (
        <div className="space-y-1">
          <span className="text-muted">
            API key{' '}
            {settings.hasApiKey
              ? '(saved, encrypted on this computer)'
              : '(stored encrypted, never shown again)'}
          </span>
          <div className="flex gap-1">
            <input
              type="password"
              autoComplete="off"
              className="min-w-0 flex-1 rounded border border-line bg-bg px-2 py-1"
              placeholder={settings.hasApiKey ? '••••••••' : 'sk-ant-…'}
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
            />
            <Button
              size="sm"
              disabled={!apiKey}
              onClick={async () => {
                await save({ apiKey })
                setApiKey('')
              }}
            >
              Save
            </Button>
            {settings.hasApiKey && (
              <Button size="sm" variant="ghost" onClick={() => void save({ apiKey: '' })}>
                Remove
              </Button>
            )}
          </div>
        </div>
      )}

      {error && <p className="text-amber-400">{error}</p>}
      <div className="flex justify-end">
        <Button size="sm" variant="outline" onClick={onClose}>
          Done
        </Button>
      </div>
    </div>
  )
}
