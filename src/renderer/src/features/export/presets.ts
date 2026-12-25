import { projectDuration } from '@shared/engine'
import type { ExportPreset, Project, RenderJob, RenderStatus } from '@shared/schema'

export type ExportQuality = 'high' | 'standard' | 'small'
export type ExportResolution = 'full' | '720'

/** x264 CRF per quality. 18 is visually lossless for phone footage; 26 keeps a 40 s reel well under 20 MB. */
export const QUALITY: Record<ExportQuality, { label: string; hint: string; crf: number; audioKbps: number }> =
  {
    high: { label: 'High', hint: 'Best for posting', crf: 18, audioKbps: 192 },
    standard: { label: 'Standard', hint: 'Smaller file, still sharp', crf: 22, audioKbps: 160 },
    small: { label: 'Small', hint: 'Quick drafts to share', crf: 26, audioKbps: 128 },
  }

const even = (n: number): number => Math.max(2, Math.round(n / 2) * 2)

/** Output size for a resolution choice. `720` scales so the short side is 720 (720x1280 for 9:16). */
export function outputSize(project: Project, res: ExportResolution): { width: number; height: number } {
  const { width, height } = project.settings
  if (res === 'full') return { width: even(width), height: even(height) }
  const k = 720 / Math.min(width, height)
  return k >= 1
    ? { width: even(width), height: even(height) }
    : { width: even(width * k), height: even(height * k) }
}

export function buildPreset(
  project: Project,
  choice: { resolution: ExportResolution; quality: ExportQuality },
): ExportPreset {
  const q = QUALITY[choice.quality]
  return {
    ...outputSize(project, choice.resolution),
    fps: project.settings.fps,
    crf: q.crf,
    audioBitrateKbps: q.audioKbps,
    container: 'mp4',
  }
}

/** "My reel: take 2" → "My reel take 2.mp4". Safe on macOS and Windows. */
export function defaultFileName(project: Project): string {
  const base = project.name
    .replace(/[<>:"/\\|?*]/g, ' ')
    .split('')
    .filter((ch) => ch.charCodeAt(0) >= 32)
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
  return `${base || 'Cutroom reel'}.mp4`
}

export const canExport = (project: Project): boolean => projectDuration(project) > 0

export const isFinished = (job: RenderJob | null): boolean =>
  !!job && (job.status === 'done' || job.status === 'failed' || job.status === 'cancelled')

const LABEL: Record<RenderStatus, string> = {
  queued: 'Getting ready…',
  'mixing-audio': 'Mixing audio…',
  'rendering-frames': 'Rendering frames…',
  encoding: 'Finishing the file…',
  done: 'Export finished',
  failed: 'Export failed',
  cancelled: 'Export cancelled',
}
export const statusLabel = (status: RenderStatus): string => LABEL[status]

/** Seconds left, from elapsed time and progress, once there is enough to go on. */
export function timeLeft(job: RenderJob, nowMs: number): number | null {
  if (!job.startedAt || job.progress < 0.05 || isFinished(job)) return null
  const elapsed = (nowMs - Date.parse(job.startedAt)) / 1000
  if (!(elapsed > 1)) return null
  return Math.max(0, (elapsed / job.progress) * (1 - job.progress))
}

export function formatTimeLeft(seconds: number): string {
  if (seconds < 10) return 'A few seconds left'
  if (seconds < 60) return `About ${Math.round(seconds / 5) * 5} seconds left`
  const m = Math.round(seconds / 60)
  return `About ${m} minute${m === 1 ? '' : 's'} left`
}
