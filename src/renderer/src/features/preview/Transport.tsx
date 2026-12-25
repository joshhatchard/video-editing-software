import { Pause, Play, SkipBack, SkipForward, StepBack, StepForward } from 'lucide-react'
import { Button } from '../../components/ui/button'
import { formatTime } from '../../lib/utils'

export interface TransportProps {
  time: number
  duration: number
  playing: boolean
  fps: number
  onPlayPause: () => void
  onSeek: (time: number) => void
}

/** Play/pause, jump to start/end, one-frame steps, and the time readout under the preview. */
export function Transport({ time, duration, playing, fps, onPlayPause, onSeek }: TransportProps) {
  const frame = 1 / fps
  const clampT = (t: number) => Math.min(Math.max(0, t), duration)
  return (
    <div className="flex items-center gap-1" data-testid="preview-transport">
      <Button variant="ghost" size="icon" aria-label="Go to start" onClick={() => onSeek(0)}>
        <SkipBack size={16} />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Previous frame"
        onClick={() => onSeek(clampT(time - frame))}
      >
        <StepBack size={16} />
      </Button>
      <Button
        variant="default"
        size="icon"
        aria-label={playing ? 'Pause' : 'Play'}
        data-testid="preview-play"
        onClick={onPlayPause}
        disabled={duration <= 0}
        className="rounded-full"
      >
        {playing ? <Pause size={16} /> : <Play size={16} />}
      </Button>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Next frame"
        onClick={() => onSeek(clampT(time + frame))}
      >
        <StepForward size={16} />
      </Button>
      <Button variant="ghost" size="icon" aria-label="Go to end" onClick={() => onSeek(duration)}>
        <SkipForward size={16} />
      </Button>
      <div className="ml-2 text-xs tabular-nums text-muted" data-testid="preview-time">
        <span className="text-fg">{formatTime(time)}</span> / {formatTime(duration)}
      </div>
    </div>
  )
}
