import { useEffect, useRef, useState } from 'react'
import { Music, Play, Plus, Square } from 'lucide-react'
import { newId } from '@shared/engine'
import type { MediaAsset, TtsResult, TtsVoice } from '@shared/schema'
import { Button } from '../../components/ui/button'
import { api } from '../../lib/api'
import { useEditor } from '../../store/editor'
import { setMediaDrag } from './dnd'
import { errorText, placeAtPlayhead, useImportMedia } from './hooks'
import { addAssets, formatDuration } from './mediaLogic'
import { MusicLibrary } from './MusicLibrary'

/** A voiceover file from the computer's voice, as a project asset. */
export function voiceoverAsset(result: TtsResult, text: string, now = new Date().toISOString()): MediaAsset {
  const short = text.trim().replace(/\s+/g, ' ')
  return {
    id: newId('med'),
    kind: 'audio',
    role: 'voiceover',
    path: result.path,
    name: `Voice: ${short.length > 32 ? `${short.slice(0, 31)}…` : short}`,
    duration: result.duration,
    hasAudio: true,
    addedAt: now,
  }
}

/** Music files for this reel, and a voiceover line spoken by the computer's built-in voice. */
export function AudioPanel() {
  const media = useEditor((s) => s.project.media)
  const music = media.filter((m) => m.role === 'music')
  const { busy, error, setError, pickAndImport } = useImportMedia()

  const place = (m: MediaAsset) => setError(placeAtPlayhead(m, `Add music ${m.name}`))

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto" data-testid="audio-panel">
      <section>
        <div className="mb-1 flex items-center">
          <h3 className="text-[11px] font-semibold uppercase tracking-wide text-muted">Music in this reel</h3>
          <Button
            variant="outline"
            size="sm"
            className="ml-auto"
            disabled={busy}
            onClick={() => void pickAndImport('music', 'Import music')}
          >
            <Music size={14} />
            Import
          </Button>
        </div>
        {error && (
          <p role="alert" className="mb-1 text-xs text-accent-2">
            {error}
          </p>
        )}
        {music.length === 0 ? (
          <p className="text-xs text-muted">
            Use music you have the rights to, like YouTube Audio Library or Pixabay tracks. Trending sounds
            are best added in TikTok or Instagram after you export.
          </p>
        ) : (
          <ul className="space-y-1">
            {music.map((m) => (
              <li
                key={m.id}
                draggable
                onDragStart={(e) =>
                  setMediaDrag(e.dataTransfer, { source: 'project', mediaId: m.id, name: m.name })
                }
                className="flex cursor-grab items-center gap-2 rounded p-1 hover:bg-panel-2"
              >
                <Music size={14} className="shrink-0 text-muted" />
                <span className="min-w-0 flex-1 truncate text-sm" title={m.path}>
                  {m.name}
                </span>
                <span className="text-xs text-muted">{formatDuration(m.duration)}</span>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Add ${m.name} under the edit`}
                  onClick={() => place(m)}
                >
                  <Plus size={14} />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <MusicLibrary />
      <VoiceoverForm />
    </div>
  )
}

function VoiceoverForm() {
  const [voices, setVoices] = useState<TtsVoice[]>([])
  const [voiceId, setVoiceId] = useState('')
  const [text, setText] = useState('')
  const [busy, setBusy] = useState<'preview' | 'add' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [playing, setPlaying] = useState(false)
  const audio = useRef<HTMLAudioElement | null>(null)

  useEffect(() => {
    let alive = true
    api.tts.voices().then(
      (v) => alive && setVoices(v),
      () => undefined,
    )
    return () => {
      alive = false
      audio.current?.pause()
    }
  }, [])

  const speak = () => api.tts.speak({ text: text.trim(), ...(voiceId ? { voiceId } : {}) })

  const preview = async () => {
    if (playing) {
      audio.current?.pause()
      setPlaying(false)
      return
    }
    setBusy('preview')
    setError(null)
    try {
      const res = await speak()
      const el = new Audio(await api.media.url(res.path))
      audio.current?.pause()
      audio.current = el
      el.onended = () => setPlaying(false)
      await el.play()
      setPlaying(true)
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(null)
    }
  }

  const add = async () => {
    setBusy('add')
    setError(null)
    try {
      const res = await speak()
      const asset = voiceoverAsset(res, text)
      const { project, replace } = useEditor.getState()
      replace(addAssets(project, [asset]).project, `Import ${asset.name}`)
      const err = placeAtPlayhead(asset, 'Add voiceover')
      setError(err)
      if (!err) setText('')
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(null)
    }
  }

  const field =
    'w-full rounded border border-line bg-panel-2 px-2 py-1 text-sm outline-none focus:border-accent'
  return (
    <section>
      <h3 className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted">Voiceover</h3>
      <textarea
        aria-label="Voiceover text"
        placeholder="Type a line for the computer's voice to say"
        className={`${field} h-16 resize-none`}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <div className="mt-1 flex items-center gap-1">
        <select
          aria-label="Voice"
          className={`${field} min-w-0 flex-1`}
          value={voiceId}
          onChange={(e) => setVoiceId(e.target.value)}
        >
          <option value="">Default voice</option>
          {voices.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name} ({v.language})
            </option>
          ))}
        </select>
        <Button
          variant="outline"
          size="icon"
          aria-label={playing ? 'Stop preview' : 'Preview voiceover'}
          disabled={!text.trim() || busy !== null}
          onClick={() => void preview()}
        >
          {playing ? <Square size={14} /> : <Play size={14} />}
        </Button>
        <Button
          size="sm"
          aria-label="Add voiceover at playhead"
          disabled={!text.trim() || busy !== null}
          onClick={() => void add()}
        >
          <Plus size={14} />
          Add
        </Button>
      </div>
      {error && (
        <p role="alert" className="mt-1 text-xs text-accent-2">
          {error}
        </p>
      )}
    </section>
  )
}
