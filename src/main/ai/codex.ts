import type { AiAdapter } from './types'
import { notImplemented } from '../notImplemented'

/** WS6 AI. `codex exec --json --output-schema <file> --skip-git-repo-check -s read-only -C <app-owned dir>` using the user's saved login. */
export const codexAdapter: AiAdapter = {
  id: 'codex',
  label: 'Codex',
  detect: async () => ({
    id: 'codex',
    label: 'Codex',
    available: false,
    detail: 'Detection not built yet (WS6)',
  }),
  run: async () => notImplemented('Codex editing', 'WS6'),
}
