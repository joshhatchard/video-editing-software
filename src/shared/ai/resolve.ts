import type { EditList, EditOp, MediaAsset, Project, TtsRequest, TtsResult } from '../schema'

/**
 * Some ops in an AI edit list point at the outside world: a clip from the user's library, or
 * voiceover text that still has to be spoken. `applyEditList` is pure and synchronous, so the
 * renderer resolves those first: library items become project media, voiceover text becomes an
 * audio file placed with `insertMedia`. The result applies as one undo step (see `withAssets`).
 */
export interface ResolveDeps {
  /** `api.library.toAsset` */
  libraryToAsset(libraryItemId: string): Promise<MediaAsset>
  /** `api.tts.speak` */
  speak(request: TtsRequest): Promise<TtsResult>
  /** Probe a generated audio file into a project asset (`api.media.import([path], 'voiceover')[0]`). */
  importAudio(path: string): Promise<MediaAsset>
}

export interface ResolveProblem {
  /** Index of the op in the original list. */
  index: number
  op: EditOp['op']
  error: string
}

export interface ResolvedEdit {
  /** Only ops the engine can apply on its own: every library reference is now a mediaId. */
  editList: EditList
  /** Media to add to the project before applying the list (deduped, never already in the project). */
  newAssets: MediaAsset[]
  /** Ops that were dropped because their outside part failed (missing library clip, TTS error). */
  problems: ResolveProblem[]
}

export async function resolveEditList(
  project: Project,
  list: EditList,
  deps: ResolveDeps,
): Promise<ResolvedEdit> {
  const newAssets: MediaAsset[] = []
  const problems: ResolveProblem[] = []
  const byLibraryId = new Map<string, Promise<MediaAsset>>()

  const assetForLibraryItem = (id: string): Promise<MediaAsset> => {
    const existing = project.media.find((m) => m.libraryItemId === id)
    if (existing) return Promise.resolve(existing)
    let pending = byLibraryId.get(id)
    if (!pending) {
      pending = deps.libraryToAsset(id).then((asset) => {
        const withLink = asset.libraryItemId ? asset : { ...asset, libraryItemId: id }
        if (!project.media.some((m) => m.id === withLink.id) && !newAssets.some((m) => m.id === withLink.id))
          newAssets.push(withLink)
        return withLink
      })
      byLibraryId.set(id, pending)
    }
    return pending
  }

  const ops: EditOp[] = []
  for (const [index, op] of list.ops.entries()) {
    try {
      const resolved = await resolveOp(op, assetForLibraryItem, deps, newAssets)
      if (resolved) ops.push(resolved)
    } catch (err) {
      problems.push({ index, op: op.op, error: errorText(err) })
    }
  }
  return { editList: { summary: list.summary, ops }, newAssets, problems }
}

async function resolveOp(
  op: EditOp,
  assetForLibraryItem: (id: string) => Promise<MediaAsset>,
  deps: ResolveDeps,
  newAssets: MediaAsset[],
): Promise<EditOp | null> {
  switch (op.op) {
    case 'insertMedia':
    case 'addMusic': {
      if (op.mediaId) {
        const { libraryItemId: _drop, ...rest } = op
        return rest
      }
      if (!op.libraryItemId) throw new Error('needs a mediaId or a libraryItemId')
      const asset = await assetForLibraryItem(op.libraryItemId)
      const { libraryItemId: _drop, ...rest } = op
      return { ...rest, mediaId: asset.id }
    }
    case 'addVoiceover': {
      const spoken = await deps.speak({ text: op.text, voiceId: op.voiceId, rate: op.rate })
      const asset = await deps.importAudio(spoken.path)
      newAssets.push({ ...asset, role: 'voiceover' })
      return {
        op: 'insertMedia',
        mediaId: asset.id,
        start: op.start,
        sourceIn: 0,
        duration: spoken.duration > 0 ? spoken.duration : undefined,
        placement: 'audio',
        muteOriginal: false,
        reason: op.reason ?? `Voiceover: "${clip(op.text, 60)}"`,
      }
    }
    default:
      return op
  }
}

/** The project with extra media appended (ids already present are skipped). Pure. */
export function withAssets(project: Project, assets: MediaAsset[]): Project {
  const fresh = assets.filter((a) => !project.media.some((m) => m.id === a.id))
  return fresh.length ? { ...project, media: [...project.media, ...fresh] } : project
}

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err))
const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s)
