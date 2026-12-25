/** Timeline keyboard shortcuts as pure data, so they are testable and listable in a help popover. */

export type TimelineAction =
  | 'split'
  | 'delete'
  | 'rippleDelete'
  | 'frameBack'
  | 'frameForward'
  | 'secondBack'
  | 'secondForward'
  | 'nudgeLeft'
  | 'nudgeRight'
  | 'nudgeLeftMore'
  | 'nudgeRightMore'
  | 'prevEdit'
  | 'nextEdit'
  | 'home'
  | 'end'
  | 'shuttleBack'
  | 'shuttleStop'
  | 'shuttleForward'
  | 'playPause'
  | 'zoomIn'
  | 'zoomOut'
  | 'zoomFit'
  | 'toggleSnap'
  | 'deselect'
  | 'selectAll'

export interface KeyLike {
  key: string
  shiftKey?: boolean
  altKey?: boolean
  metaKey?: boolean
  ctrlKey?: boolean
}

export function keyToAction(e: KeyLike): TimelineAction | null {
  const mod = !!(e.metaKey || e.ctrlKey)
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key
  if (mod) return key === 'a' && !e.shiftKey && !e.altKey ? 'selectAll' : null
  switch (key) {
    case 's':
      return e.shiftKey || e.altKey ? null : 'split'
    case 'Delete':
    case 'Backspace':
      return e.shiftKey ? 'rippleDelete' : 'delete'
    case 'ArrowLeft':
      if (e.altKey) return e.shiftKey ? 'nudgeLeftMore' : 'nudgeLeft'
      return e.shiftKey ? 'secondBack' : 'frameBack'
    case 'ArrowRight':
      if (e.altKey) return e.shiftKey ? 'nudgeRightMore' : 'nudgeRight'
      return e.shiftKey ? 'secondForward' : 'frameForward'
    case 'ArrowUp':
      return 'prevEdit'
    case 'ArrowDown':
      return 'nextEdit'
    case 'Home':
      return 'home'
    case 'End':
      return 'end'
    case 'j':
      return 'shuttleBack'
    case 'k':
      return 'shuttleStop'
    case 'l':
      return 'shuttleForward'
    case ' ':
      return 'playPause'
    case '=':
    case '+':
      return 'zoomIn'
    case '-':
    case '_':
      return 'zoomOut'
    case 'z':
      return e.shiftKey ? 'zoomFit' : null
    case 'n':
      return 'toggleSnap'
    case 'Escape':
      return 'deselect'
    default:
      return null
  }
}

/** True when the key event comes from somewhere the user is typing (chat box, inspector field…). */
export function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  if (!el || typeof el.tagName !== 'string') return false
  const tag = el.tagName.toLowerCase()
  if (tag === 'textarea' || tag === 'select') return true
  if (tag === 'input') {
    const type = ((el as HTMLInputElement).type || 'text').toLowerCase()
    return !['button', 'checkbox', 'radio', 'range', 'submit', 'reset', 'color'].includes(type)
  }
  return !!el.isContentEditable
}

/**
 * J/K/L shuttle. L plays forward and doubles speed on each press (1, 2, 4, 8); J does the same backwards;
 * K stops. Pressing the opposite direction starts again at 1x that way.
 */
export function nextShuttleRate(
  rate: number,
  action: 'shuttleBack' | 'shuttleStop' | 'shuttleForward',
): number {
  if (action === 'shuttleStop') return 0
  if (action === 'shuttleForward') return rate <= 0 ? 1 : Math.min(8, rate * 2)
  return rate >= 0 ? -1 : Math.max(-8, rate * 2)
}

/** Shortcut list for the help popover. */
export const SHORTCUTS: { keys: string; does: string }[] = [
  { keys: 'S', does: 'Split at playhead' },
  { keys: 'Delete', does: 'Delete selected' },
  { keys: 'Shift + Delete', does: 'Ripple delete (close the gap)' },
  { keys: 'Space', does: 'Play / pause' },
  { keys: 'J / K / L', does: 'Play back / stop / play forward (press again for faster)' },
  { keys: '← / →', does: 'Step one frame' },
  { keys: 'Shift + ← / →', does: 'Step one second' },
  { keys: 'Alt + ← / →', does: 'Nudge selected clips one frame (Shift: ten)' },
  { keys: '↑ / ↓', does: 'Previous / next cut' },
  { keys: 'Home / End', does: 'Start / end' },
  { keys: '+ / −', does: 'Zoom in / out' },
  { keys: 'Shift + Z', does: 'Zoom to fit' },
  { keys: 'N', does: 'Snapping on / off' },
  { keys: '⌘/Ctrl + A', does: 'Select all clips' },
  { keys: 'Esc', does: 'Clear selection' },
  { keys: 'Drag empty space', does: 'Box-select clips (Shift adds)' },
  { keys: 'Shift + drag a clip edge', does: 'Ripple trim (later clips follow)' },
  { keys: 'Alt while dragging', does: 'Turn snapping off for this drag' },
]
