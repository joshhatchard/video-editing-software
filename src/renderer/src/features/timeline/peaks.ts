/**
 * Waveform helpers. The media pipeline gives one array of 0..1 peaks spread evenly over the whole file;
 * a clip shows only its [sourceIn, sourceOut) slice, resampled to however many bars fit on screen.
 */
export function slicePeaks(
  peaks: readonly number[],
  assetDuration: number,
  sourceIn: number,
  sourceOut: number,
  bars: number,
): number[] {
  const n = peaks.length
  const count = Math.max(0, Math.floor(bars))
  if (!n || assetDuration <= 0 || count === 0 || sourceOut <= sourceIn) return new Array(count).fill(0)
  const perSecond = n / assetDuration
  const from = sourceIn * perSecond
  const to = sourceOut * perSecond
  const step = (to - from) / count
  const out: number[] = new Array(count)
  for (let i = 0; i < count; i++) {
    const a = from + i * step
    const b = a + step
    let lo = Math.floor(a)
    let hi = Math.ceil(b)
    if (hi <= lo) hi = lo + 1
    lo = Math.max(0, lo)
    hi = Math.min(n, hi)
    let max = 0
    for (let j = lo; j < hi; j++) max = Math.max(max, peaks[j] ?? 0)
    out[i] = Math.min(1, Math.max(0, max))
  }
  return out
}

/** Draw bars centred vertically. Kept tiny and canvas-only so it is trivial to fake in tests. */
export function drawPeaks(
  ctx: Pick<CanvasRenderingContext2D, 'clearRect' | 'fillRect' | 'fillStyle'>,
  bars: number[],
  width: number,
  height: number,
  color: string,
  barWidth = 2,
): void {
  ctx.clearRect(0, 0, width, height)
  ctx.fillStyle = color
  const gap = bars.length ? width / bars.length : 0
  bars.forEach((v, i) => {
    const h = Math.max(1, v * height)
    ctx.fillRect(i * gap, (height - h) / 2, Math.max(1, Math.min(barWidth, gap - 0.5)), h)
  })
}
