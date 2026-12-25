import { FileAudio, Image as ImageIcon, Video } from 'lucide-react'
import type { MediaKind } from '@shared/schema'
import { cn } from '../../lib/utils'
import { useMediaUrl } from './hooks'

/** Small 16:9-ish thumbnail with a kind icon fallback. */
export function Thumb({ path, kind, className }: { path?: string; kind: MediaKind; className?: string }) {
  const url = useMediaUrl(path)
  const Icon = kind === 'audio' ? FileAudio : kind === 'image' ? ImageIcon : Video
  return (
    <div
      className={cn(
        'flex h-10 w-14 shrink-0 items-center justify-center overflow-hidden rounded bg-panel-2 text-muted',
        className,
      )}
    >
      {url ? (
        <img src={url} alt="" className="h-full w-full object-cover" draggable={false} />
      ) : (
        <Icon size={16} />
      )}
    </div>
  )
}
