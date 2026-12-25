import type { EditOp, Project } from '../schema'

/** One line per op for the AI review list. The op's own `reason` is shown next to it. */
export function describeOp(op: EditOp, project?: Project): string {
  const media = (id?: string): string =>
    (id && project?.media.find((m) => m.id === id)?.name) || (id ? 'clip' : 'library clip')
  switch (op.op) {
    case 'cutSource':
      return `Cut ${time(op.sourceStart)}–${time(op.sourceEnd)} of ${media(op.mediaId)}${op.cause ? ` (${op.cause.replace(/-/g, ' ')})` : ''}`
    case 'cutTimeline':
      return `Cut ${time(op.start)}–${time(op.end)} of the timeline`
    case 'splitClip':
      return `Split a clip at ${time(op.at)}`
    case 'deleteClip':
      return op.ripple ? 'Delete a clip and close the gap' : 'Delete a clip'
    case 'moveClip':
      return `Move a clip to ${time(op.start)}`
    case 'trimClip':
      return 'Trim a clip'
    case 'setClipProps': {
      const parts = [
        op.speed !== undefined && `speed ${op.speed}×`,
        op.volume !== undefined && `volume ${Math.round(op.volume * 100)}%`,
        op.fadeIn !== undefined && `fade in ${op.fadeIn}s`,
        op.fadeOut !== undefined && `fade out ${op.fadeOut}s`,
        op.label !== undefined && `label "${op.label}"`,
        op.fit !== undefined && (op.fit === 'cover' ? 'fill the frame' : 'show the whole picture'),
        op.ducking !== undefined && (op.ducking ? 'lower music under it' : 'stop lowering music'),
        op.transform !== undefined && 'position/size',
        op.animationIn !== undefined && `animate in: ${op.animationIn}`,
        op.animationOut !== undefined && `animate out: ${op.animationOut}`,
      ].filter(Boolean)
      return `Change clip: ${parts.join(', ') || 'properties'}`
    }
    case 'setTrackProps': {
      const parts = [
        op.name !== undefined && `rename to "${op.name}"`,
        op.muted !== undefined && (op.muted ? 'mute' : 'unmute'),
        op.hidden !== undefined && (op.hidden ? 'hide' : 'show'),
        op.locked !== undefined && (op.locked ? 'lock' : 'unlock'),
        op.volume !== undefined && `volume ${Math.round(op.volume * 100)}%`,
      ].filter(Boolean)
      return `Track: ${parts.join(', ') || 'no change'}`
    }
    case 'insertMedia': {
      const what = op.placement === 'audio' ? 'Add audio' : op.placement === 'main' ? 'Insert' : 'Cut away to'
      return `${what} ${media(op.mediaId)} at ${time(op.start)}${op.duration ? ` for ${secs(op.duration)}` : ''}`
    }
    case 'addTransition':
      return `Add ${words(op.type)} transition`
    case 'removeTransition':
      return 'Remove a transition'
    case 'addEffect':
      return `Add ${words(op.effect.type)} effect`
    case 'removeEffect':
      return 'Remove an effect'
    case 'setKeyframes': {
      const props = Object.entries(op.keyframes).filter(([, keys]) => keys !== undefined)
      const what = props.map(([p, keys]) => (keys!.length ? p : `${p} (static)`)).join(', ')
      return `Animate a clip: ${what || 'nothing'}`
    }
    case 'addText':
      return `${op.role === 'headline' ? 'Headline' : op.role === 'title' ? 'Title' : 'Text'} "${short(op.text)}" at ${time(op.start)}`
    case 'updateText':
      return op.text !== undefined ? `Change text to "${short(op.text)}"` : 'Restyle text'
    case 'setCaptions':
      return op.enabled
        ? `Captions on${op.mode ? ` (${op.mode === 'word' ? 'word by word' : 'whole phrase'})` : ''}`
        : 'Captions off'
    case 'addMusic':
      return `Add music ${op.mediaId || op.libraryItemId ? media(op.mediaId) : ''}`.trim()
    case 'addVoiceover':
      return `Voiceover "${short(op.text)}" at ${time(op.start)}`
    case 'setAspect':
      return `Change shape to ${op.aspect}`
    default: {
      const never: never = op
      return (never as { op: string }).op
    }
  }
}

/** 0:03.2 style. */
export function time(sec: number): string {
  const m = Math.floor(sec / 60)
  const s = sec - m * 60
  return `${m}:${s.toFixed(1).padStart(4, '0')}`
}

const secs = (n: number): string => `${Number(n.toFixed(2))}s`
const words = (camel: string): string => camel.replace(/([A-Z])/g, ' $1').toLowerCase()
const short = (s: string): string => (s.length > 40 ? `${s.slice(0, 39)}…` : s)
