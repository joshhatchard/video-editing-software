import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react'
import { Image as ImageIcon, Music, Type, Video } from 'lucide-react'
import type { Clip, MediaAsset } from '@shared/schema'
import { cn } from '../../lib/utils'
import { useMediaUrl, useWaveform } from './hooks'
import { CLIP_COLORS, WAVE_COLORS } from './layout'
import type { LaneKind } from './ops'
import { drawPeaks, slicePeaks } from './peaks'

export type ClipPart = 'body' | 'start' | 'end'

export interface ClipViewProps {
  clip: Clip
  asset?: MediaAsset
  lane: LaneKind
  zoom: number
  /** Overrides for the drag ghost. */
  start?: number
  duration?: number
  sourceIn?: number
  selected: boolean
  ghost?: boolean
  invalid?: boolean
  locked?: boolean
  muted?: boolean
  onPointerDown?: (e: ReactPointerEvent, part: ClipPart) => void
}

const MAX_CANVAS_PX = 4000

export function ClipView(props: ClipViewProps) {
  const { clip, asset, lane, zoom, selected, ghost, invalid, locked, muted, onPointerDown } = props
  const start = props.start ?? clip.start
  const duration = props.duration ?? clip.duration
  const width = Math.max(2, duration * zoom)
  const label = clip.label ?? (clip.type === 'text' ? clip.text : (asset?.name ?? 'Missing media'))
  const thumb = useMediaUrl(
    clip.type === 'media' && asset?.kind !== 'audio' ? asset?.thumbnailPath : undefined,
  )
  const showWave = clip.type === 'media' && !!asset && (asset.kind === 'audio' || asset.hasAudio)
  const Icon =
    clip.type === 'text'
      ? Type
      : asset?.kind === 'audio'
        ? Music
        : asset?.kind === 'image'
          ? ImageIcon
          : Video

  return (
    <div
      data-testid="timeline-clip"
      data-clip-id={clip.id}
      data-selected={selected || undefined}
      title={label}
      className={cn(
        'group absolute top-1 bottom-1 overflow-hidden rounded-md border text-[10px] text-fg',
        CLIP_COLORS[lane],
        selected && 'ring-2 ring-white/90 z-10',
        ghost && 'opacity-85 shadow-lg z-20',
        invalid && 'ring-2 ring-red-500 opacity-60',
        locked ? 'cursor-not-allowed opacity-60' : 'cursor-grab active:cursor-grabbing',
      )}
      style={{ left: start * zoom, width }}
      onPointerDown={(e) => onPointerDown?.(e, 'body')}
    >
      {thumb && (
        <div
          className="pointer-events-none absolute inset-0 opacity-70"
          style={{
            backgroundImage: `url("${thumb}")`,
            backgroundRepeat: 'repeat-x',
            backgroundSize: 'auto 100%',
          }}
        />
      )}
      {showWave && clip.type === 'media' && asset && (
        <Waveform
          asset={asset}
          sourceIn={props.sourceIn ?? clip.sourceIn}
          sourceOut={(props.sourceIn ?? clip.sourceIn) + duration * clip.speed}
          width={width}
          lane={lane === 'audio' ? 'audio' : 'video'}
          muted={muted || clip.volume === 0}
          tall={lane === 'audio'}
        />
      )}
      <div className="pointer-events-none relative flex items-center gap-1 truncate px-1.5 pt-0.5 font-medium drop-shadow">
        {width > 28 && <Icon size={10} className="shrink-0" />}
        {width > 44 && <span className="truncate">{label}</span>}
      </div>
      {clip.type === 'media' && clip.speed !== 1 && width > 60 && (
        <div className="pointer-events-none absolute top-0.5 right-2 rounded bg-black/50 px-1">
          {clip.speed}x
        </div>
      )}
      {!locked && onPointerDown && (
        <>
          <Handle side="start" onPointerDown={(e) => onPointerDown(e, 'start')} />
          <Handle side="end" onPointerDown={(e) => onPointerDown(e, 'end')} />
        </>
      )}
    </div>
  )
}

function Handle({
  side,
  onPointerDown,
}: {
  side: 'start' | 'end'
  onPointerDown: (e: ReactPointerEvent) => void
}) {
  return (
    <div
      data-testid={`trim-${side}`}
      role="separator"
      aria-label={side === 'start' ? 'Trim start' : 'Trim end'}
      className={cn(
        'absolute top-0 bottom-0 z-10 w-2 cursor-ew-resize bg-white/0 group-hover:bg-white/25 hover:bg-white/60',
        side === 'start' ? 'left-0 rounded-l-md' : 'right-0 rounded-r-md',
      )}
      onPointerDown={(e) => {
        e.stopPropagation()
        onPointerDown(e)
      }}
    />
  )
}

function Waveform(props: {
  asset: MediaAsset
  sourceIn: number
  sourceOut: number
  width: number
  lane: 'video' | 'audio'
  muted?: boolean
  tall?: boolean
}) {
  const { asset, sourceIn, sourceOut, width, lane, muted, tall } = props
  const peaks = useWaveform(asset)
  const ref = useRef<HTMLCanvasElement>(null)
  const canvasW = Math.max(1, Math.min(MAX_CANVAS_PX, Math.round(width)))
  const canvasH = tall ? 28 : 14

  useEffect(() => {
    const ctx = ref.current?.getContext('2d')
    if (!ctx || !peaks) return
    const bars = slicePeaks(peaks, asset.duration, sourceIn, sourceOut, Math.floor(canvasW / 3))
    drawPeaks(ctx, bars, canvasW, canvasH, muted ? 'rgba(140,140,150,0.5)' : WAVE_COLORS[lane])
  }, [peaks, asset.duration, sourceIn, sourceOut, canvasW, canvasH, lane, muted])

  if (!peaks) return null
  return (
    <canvas
      ref={ref}
      data-testid="clip-waveform"
      width={canvasW}
      height={canvasH}
      className="pointer-events-none absolute bottom-0 left-0"
      style={{ width, height: canvasH }}
    />
  )
}
