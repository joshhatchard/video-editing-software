import { addMediaAssets, applyEditList, mainTrack } from '@shared/engine'
import { resolveEditList, type ResolveProblem } from '@shared/ai/resolve'
import type { Api } from '@shared/ipc'
import type {
  AiEditResponse,
  AiPresetId,
  AnalysisResult,
  ApplyOpResult,
  ChatMessage,
  EditList,
  EditOp,
  LibraryItem,
  MediaAsset,
  Project,
} from '@shared/schema'

/**
 * One AI turn, end to end, with every outside dependency injected so it runs in unit tests:
 *  1. prepare: put unused footage on the main track, transcribe footage that has no transcript, run the
 *     cut analysis and load the meme library (each step is optional and failures only skip it),
 *  2. ask the AI (`api.ai.edit`) with the prepared project,
 *  3. resolve library clips and voiceovers to media,
 *  4. apply footage placement + AI ops to the CURRENT project as one undo step.
 */
export type TurnApi = Pick<Api, 'ai' | 'transcribe' | 'analysis' | 'library' | 'tts' | 'media'>

export interface TurnDeps {
  api: TurnApi
  getProject(): Project
  /** One undoable step (the store's `replace`). */
  commit(next: Project, label: string): void
  /** Non-undoable bookkeeping on the project: cached transcripts, the AI session id. */
  patchQuietly(update: (p: Project) => Project): void
  onStatus(text: string): void
}

export interface TurnRequest {
  requestId: string
  instruction: string
  preset?: AiPresetId
  history: ChatMessage[]
}

export interface TurnOutcome {
  response: AiEditResponse
  /** The list as applied (library refs resolved), with a result per op. Null when the AI only answered. */
  applied: { editList: EditList; results: ApplyOpResult[]; problems: ResolveProblem[]; after: Project } | null
}

export async function runTurn(deps: TurnDeps, req: TurnRequest): Promise<TurnOutcome> {
  // Footage that's only in the bin goes onto the timeline first, as its own undo step. It's committed before
  // the AI runs so (1) it stays on the timeline whatever the AI does or if it fails, and (2) the clip ids the
  // AI sees are the ones its ops are applied to.
  const footageOps = footagePlacementOps(deps.getProject())
  if (footageOps.length) {
    const placed = applyEditList(deps.getProject(), footageOps)
    if (placed.changed) deps.commit(placed.project, 'Put footage on the timeline')
  }
  if (!mainTrack(deps.getProject())?.clips.length) {
    throw new Error('Add your footage first: drop a video into the media bin, then try again.')
  }
  // Every preset (and free chat) edits by the words, so footage without a transcript gets one first. Cached on the project.
  await transcribeMissing(deps)
  const prepared = deps.getProject()

  const [analysis, library] = await Promise.all([analyse(deps, prepared), loadLibrary(deps)])
  deps.onStatus('Thinking about the edit…')
  const settings = await deps.api.ai.getSettings()
  const session =
    prepared.aiSession?.provider === settings.provider ? prepared.aiSession.sessionId : undefined
  const response = await deps.api.ai.edit({
    requestId: req.requestId,
    instruction: req.instruction,
    preset: req.preset,
    projectJson: JSON.stringify(prepared),
    history: req.history,
    sessionId: session,
    analysis,
    library: library.map(({ id, name, tags, description, duration, role }) => ({
      id,
      name,
      tags,
      description,
      duration,
      role,
    })),
  })
  if (response.sessionId) {
    const s = { provider: response.provider, sessionId: response.sessionId }
    deps.patchQuietly((p) => ({ ...p, aiSession: s }))
  }
  if (!response.editList || response.editList.ops.length === 0) return { response, applied: null }

  deps.onStatus('Applying the edit…')
  const resolved = await resolveEditList(deps.getProject(), response.editList, {
    libraryToAsset: (id) => deps.api.library.toAsset(id),
    speak: (r) => deps.api.tts.speak(r),
    importAudio: async (path) => {
      const [asset] = await deps.api.media.import([path], 'voiceover')
      if (!asset) throw new Error('the voiceover file could not be imported')
      return asset
    },
  })

  // Apply to whatever the project is NOW (the user may have kept editing while the AI worked).
  const before = deps.getProject()
  const result = applyEditList(addMediaAssets(before, resolved.newAssets), resolved.editList)
  const lost = footageLost(before, result.project)
  if (lost) throw new Error(lost)
  const label = `AI: ${response.editList.summary || req.instruction || 'edit'}`.slice(0, 80)
  if (result.changed || resolved.newAssets.length) deps.commit(result.project, label)
  return {
    response,
    applied: {
      editList: resolved.editList,
      results: result.results,
      problems: resolved.problems,
      after: deps.getProject(),
    },
  }
}

/** Share of the main track's length an AI turn may remove in one go. More than this is almost surely a mistake. */
export const MAX_AI_REMOVAL = 0.85

const mainLength = (p: Project): number => mainTrack(p)?.clips.reduce((n, c) => n + c.duration, 0) ?? 0

/**
 * Guard against an AI edit that would wipe the reel: it empties the main track, drops media from the bin,
 * or cuts away nearly all the footage. Returns a message for the chat, or null when the edit is fine.
 */
export function footageLost(before: Project, after: Project): string | null {
  const keptIds = new Set(after.media.map((m) => m.id))
  if (before.media.some((m) => !keptIds.has(m.id)))
    return "The AI's edit would have removed files from your media bin, so I didn't apply it. Your footage is untouched."
  const was = mainLength(before)
  const now = mainLength(after)
  if (was > 0 && now === 0)
    return "The AI's edit would have removed all of your footage, so I didn't apply it. Your footage is untouched. Try again, or tell it what to keep."
  if (was > 2 && now < was * (1 - MAX_AI_REMOVAL))
    return `The AI's edit would have cut ${Math.round((1 - now / was) * 100)}% of your footage, so I didn't apply it. Your footage is untouched. If you really want it that short, ask for it in the chat.`
  return null
}

/** Footage that is in the project but on no track goes onto the main track, in import order. */
export function footagePlacementOps(p: Project): EditOp[] {
  const used = new Set(
    p.tracks.flatMap((t) => t.clips.flatMap((c) => (c.type === 'media' ? [c.mediaId] : []))),
  )
  const main = mainTrack(p)
  let end = main?.clips.reduce((n, c) => Math.max(n, c.start + c.duration), 0) ?? 0
  const ops: EditOp[] = []
  for (const m of p.media) {
    if (m.role !== 'footage' || m.kind !== 'video' || used.has(m.id) || m.duration <= 0) continue
    ops.push({
      op: 'insertMedia',
      mediaId: m.id,
      start: end,
      sourceIn: 0,
      placement: 'main',
      muteOriginal: false,
      reason: `Put ${m.name} on the timeline`,
    })
    end += m.duration
  }
  return ops
}

/** Footage the AI should hear: on the main track, or not yet placed. */
export function spokenFootage(p: Project): MediaAsset[] {
  const onMain = new Set(mainTrack(p)?.clips.flatMap((c) => (c.type === 'media' ? [c.mediaId] : [])) ?? [])
  return p.media.filter((m) => m.hasAudio && m.kind === 'video' && (onMain.has(m.id) || m.role === 'footage'))
}

/** Transcribe spoken footage that has no transcript yet; cached on the project, failures only skip a file. */
export async function transcribeMissing(
  deps: Pick<TurnDeps, 'api' | 'getProject' | 'patchQuietly' | 'onStatus'>,
): Promise<void> {
  for (const asset of spokenFootage(deps.getProject())) {
    if (deps.getProject().transcripts[asset.id]) continue
    deps.onStatus(`Listening to ${asset.name}…`)
    try {
      const t = await deps.api.transcribe.run(asset)
      deps.patchQuietly((p) => ({ ...p, transcripts: { ...p.transcripts, [asset.id]: t } }))
    } catch {
      deps.onStatus(`Couldn't transcribe ${asset.name}; editing without words for it.`)
    }
  }
}

async function analyse(deps: TurnDeps, p: Project): Promise<AnalysisResult[]> {
  const out: AnalysisResult[] = []
  for (const asset of spokenFootage(p)) {
    deps.onStatus(`Finding pauses and mistakes in ${asset.name}…`)
    try {
      out.push(await deps.api.analysis.run(asset, p.transcripts[asset.id] ?? null))
    } catch {
      /* analysis is a hint for the AI; without it the AI still has the transcript */
    }
  }
  return out
}

async function loadLibrary(deps: TurnDeps): Promise<LibraryItem[]> {
  try {
    return await deps.api.library.list({ limit: 200 })
  } catch {
    return []
  }
}

/** Electron wraps errors from the main process; keep only the part written for the user. */
export function cleanError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err)
  return raw
    .replace(/^Error invoking remote method '[^']+':\s*/, '')
    .replace(/^(AiUserError|Error):\s*/, '')
    .trim()
}
