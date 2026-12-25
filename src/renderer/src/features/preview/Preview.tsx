import { useCallback, useEffect, useMemo, useState } from 'react'
import { projectDuration } from '@shared/engine'
import { useEditor } from '../../store/editor'
import { api } from '../../lib/api'
import { PreviewController, previewSize } from './controller'
import { MediaUrlCache, fallbackMediaUrl } from './mediaUrls'
import { Transport } from './Transport'
import { loadFonts } from '../../compositor/fonts'

/** The playhead moved this far from where playback put it: treat it as a scrub (seconds). */
const SCRUB_THRESHOLD = 0.08

const isTyping = (t: EventTarget | null): boolean =>
  t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))

/**
 * Playback contract for other panels (timeline etc.):
 * - `useEditor().playing` is the play state. Set it with `setPlaying(true|false)` to start/stop (J/K/L can do this).
 * - `useEditor().time` is the play clock: during playback this panel writes it every animation frame, so a
 *   playhead that renders from `time` moves on its own. Writing `time` while playing is a scrub; playback continues
 *   from there.
 * - This panel owns the Space shortcut (play/pause). Other panels shouldn't bind Space.
 *
 * Live preview: the shared compositor draws the frame at the playhead into a canvas, `<video>` elements supply
 * frames, preview audio follows the clock. Play state lives in the store, so the timeline (J/K/L) and this panel
 * drive the same playback. Space toggles play when focus isn't in a text field.
 */
export function Preview() {
  const project = useEditor((s) => s.project)
  const time = useEditor((s) => s.time)
  const playing = useEditor((s) => s.playing)
  const setTime = useEditor((s) => s.setTime)
  const setPlaying = useEditor((s) => s.setPlaying)
  const size = previewSize(project)
  const duration = useMemo(() => projectDuration(project), [project])

  const [c] = useState(() => {
    let self: PreviewController | null = null
    const urls = new MediaUrlCache(
      (path) => (api?.media?.url ? api.media.url(path) : Promise.resolve(fallbackMediaUrl(path))),
      () => self?.redrawIfPaused(),
    )
    self = new PreviewController({
      urlFor: urls.urlFor,
      onTime: (t) => useEditor.getState().setTime(t),
      onEnd: (t) => {
        useEditor.getState().setTime(t)
        useEditor.getState().setPlaying(false)
      },
    })
    return self
  })

  useEffect(() => () => c.dispose(), [c])

  // Canvas text only uses a font once it's loaded: load the bundled fonts, then repaint.
  useEffect(() => {
    let live = true
    void loadFonts().then(() => live && c.redrawIfPaused())
    const fonts = typeof document !== 'undefined' ? document.fonts : undefined
    const repaint = () => c.redrawIfPaused()
    fonts?.addEventListener?.('loadingdone', repaint)
    return () => {
      live = false
      fonts?.removeEventListener?.('loadingdone', repaint)
    }
  }, [c])
  const attachCanvas = useCallback((el: HTMLCanvasElement | null) => c.setCanvas(el), [c])

  // Project edits (and canvas resizes) redraw; during playback the clock keeps going.
  useEffect(() => {
    c.setProject(project)
  }, [c, project, size.width, size.height])

  // Store play state → clock.
  useEffect(() => {
    if (playing && !c.playing) {
      if (!c.play()) setPlaying(false)
    } else if (!playing && c.playing) c.pause()
  }, [c, playing, setPlaying])

  // Store playhead → controller, unless it's just the echo of our own playback ticks.
  useEffect(() => {
    if (c.playing && Math.abs(time - c.time) < SCRUB_THRESHOLD) return
    if (!c.playing && time === c.time) return
    c.seek(time)
  }, [c, time])

  const togglePlay = useCallback(() => setPlaying(!useEditor.getState().playing), [setPlaying])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target)) return
      e.preventDefault()
      togglePlay()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [togglePlay])

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col items-center gap-2 p-4" data-testid="preview">
      {/* The canvas is absolutely positioned so its pixel size never widens the layout; it scales to fit. */}
      <div className="relative min-h-0 w-full min-w-0 flex-1">
        <canvas
          ref={attachCanvas}
          width={size.width}
          height={size.height}
          data-testid="preview-canvas"
          onClick={togglePlay}
          className="absolute inset-0 m-auto max-h-full max-w-full cursor-pointer rounded-lg border border-line shadow-2xl"
          style={{ width: 'auto', height: 'auto' }}
        />
      </div>
      <Transport
        time={time}
        duration={duration}
        playing={playing}
        fps={project.settings.fps}
        onPlayPause={togglePlay}
        onSeek={(t) => setTime(t)}
      />
    </div>
  )
}
