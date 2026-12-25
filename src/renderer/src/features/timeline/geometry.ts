/**
 * Pure helpers for mapping between timeline seconds and pixels, plus ruler tick spacing.
 * `zoom` is pixels per second (the editor store's `zoom`).
 */

export const MIN_ZOOM = 10
export const MAX_ZOOM = 600

export const timeToX = (t: number, zoom: number): number => t * zoom
export const xToTime = (x: number, zoom: number): number => Math.max(0, x / zoom)

export const clampZoom = (z: number): number => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z))

/** Zoom level that fits `duration` seconds into `widthPx` pixels, with a little room at the end. */
export function fitZoom(duration: number, widthPx: number): number {
  if (duration <= 0 || widthPx <= 0) return 80
  return clampZoom((widthPx * 0.92) / duration)
}

/**
 * New zoom and scroll offset after zooming by `factor` around a pointer at `anchorX` (pixels from the
 * scroll container's left edge), keeping the time under the pointer fixed.
 */
export function zoomAround(
  zoom: number,
  scrollLeft: number,
  anchorX: number,
  factor: number,
): { zoom: number; scrollLeft: number } {
  const next = clampZoom(zoom * factor)
  const anchorTime = (scrollLeft + anchorX) / zoom
  return { zoom: next, scrollLeft: Math.max(0, anchorTime * next - anchorX) }
}

/** Candidate major tick spacings in seconds. Frame-level spacing is added per fps. */
const STEPS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600]

/**
 * Pick a major tick spacing so labels are at least `minLabelPx` apart, and a minor spacing for the
 * small ticks between them.
 */
export function tickSpacing(zoom: number, fps = 30, minLabelPx = 70): { major: number; minor: number } {
  const frame = 1 / fps
  const steps = [frame, frame * 5, ...STEPS].sort((a, b) => a - b)
  const major = steps.find((s) => s * zoom >= minLabelPx) ?? STEPS[STEPS.length - 1]!
  const minorDivisions = major <= frame * 5 + 1e-9 ? 5 : major >= 60 ? 6 : major === 15 ? 3 : 5
  const minor = major / minorDivisions
  return { major, minor: minor * zoom >= 6 ? minor : major }
}

export interface Tick {
  time: number
  major: boolean
  label?: string
}

/** Ticks covering [from, to] seconds. */
export function ticks(from: number, to: number, zoom: number, fps = 30): Tick[] {
  const { major, minor } = tickSpacing(zoom, fps)
  const out: Tick[] = []
  const start = Math.max(0, Math.floor(from / minor) * minor)
  // Guard against runaway loops on silly inputs.
  const maxTicks = 5000
  for (let i = 0, t = start; t <= to + 1e-9 && i < maxTicks; i++, t = start + i * minor) {
    const isMajor = Math.abs(t / major - Math.round(t / major)) < 1e-6
    out.push({ time: t, major: isMajor, label: isMajor ? formatRulerTime(t, major, fps) : undefined })
  }
  return out
}

/** "0:05", "1:30", or "0:02.15f" style labels depending on how fine the spacing is. */
export function formatRulerTime(t: number, spacing: number, fps = 30): string {
  const m = Math.floor(t / 60 + 1e-9)
  const s = t - m * 60
  if (spacing >= 1 - 1e-9) return `${m}:${String(Math.round(s)).padStart(2, '0')}`
  if (spacing * fps < 1 + 1e-6 || spacing < 0.1 - 1e-9) {
    const whole = Math.floor(s + 1e-9)
    const frame = Math.round((s - whole) * fps)
    return `${m}:${String(whole).padStart(2, '0')}.${String(frame).padStart(2, '0')}f`
  }
  return `${m}:${s.toFixed(1).padStart(4, '0')}`
}

/** Timecode for the toolbar: m:ss:ff. */
export function formatTimecode(t: number, fps = 30): string {
  const totalFrames = Math.round(t * fps)
  const f = totalFrames % Math.round(fps)
  const totalSeconds = Math.floor(totalFrames / Math.round(fps))
  const m = Math.floor(totalSeconds / 60)
  const s = totalSeconds % 60
  return `${m}:${String(s).padStart(2, '0')}:${String(f).padStart(2, '0')}`
}

/**
 * Auto-scroll speed (pixels per frame) while dragging near the visible edges of the lanes.
 * Negative scrolls left. Ramps up the deeper the pointer goes into (or past) the edge zone.
 */
export function edgeScrollSpeed(x: number, left: number, right: number, zone = 40, max = 24): number {
  if (right - left <= zone * 2) return 0
  if (x < left + zone) return -Math.round(max * Math.min(1, (left + zone - x) / zone))
  if (x > right - zone) return Math.round(max * Math.min(1, (x - (right - zone)) / zone))
  return 0
}
