import { useEffect, useState } from 'react'
import { CheckCircle2, FolderOpen, X } from 'lucide-react'
import { projectDuration } from '@shared/engine'
import { Button } from '../../components/ui/button'
import { api } from '../../lib/api'
import { cn, formatTime } from '../../lib/utils'
import { useEditor } from '../../store/editor'
import {
  buildPreset,
  defaultFileName,
  formatTimeLeft,
  outputSize,
  QUALITY,
  statusLabel,
  timeLeft,
  type ExportQuality,
  type ExportResolution,
} from './presets'
import { useExportJob } from './useExportJob'

const baseName = (p: string): string => p.split(/[\\/]/).pop() ?? p

function Choice<T extends string>(props: {
  label: string
  value: T
  options: { value: T; label: string; hint?: string }[]
  onChange: (v: T) => void
}) {
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1.5 text-xs font-medium text-muted">{props.label}</legend>
      <div className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${props.options.length}, 1fr)` }}>
        {props.options.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={props.value === o.value}
            onClick={() => props.onChange(o.value)}
            className={cn(
              'flex flex-col items-start rounded-md border px-2.5 py-2 text-left text-sm transition-colors',
              props.value === o.value ? 'border-accent bg-accent/10' : 'border-line hover:bg-panel-2',
            )}
          >
            <span className="font-medium">{o.label}</span>
            {o.hint && <span className="text-xs text-muted">{o.hint}</span>}
          </button>
        ))}
      </div>
    </fieldset>
  )
}

/** WS7: export settings, progress with cancel, and the finished file. */
export function ExportDialog({ onClose }: { onClose: () => void }) {
  const project = useEditor((s) => s.project)
  const [resolution, setResolution] = useState<ExportResolution>('full')
  const [quality, setQuality] = useState<ExportQuality>('high')
  const { job, error, start, cancel, reset, running } = useExportJob()
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (!running) return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [running])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !running) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [running, onClose])

  const full = outputSize(project, 'full')
  const small = outputSize(project, '720')
  const duration = projectDuration(project)

  async function onExport() {
    const picked = await api.app.saveFile({
      title: 'Export reel',
      defaultPath: defaultFileName(project),
      filters: [{ name: 'MP4 video', extensions: ['mp4'] }],
    })
    if (!picked) return
    const path = /\.mp4$/i.test(picked) ? picked : `${picked}.mp4`
    await start(useEditor.getState().project, path, buildPreset(project, { resolution, quality }))
  }

  const left = job ? timeLeft(job, now) : null
  const pct = Math.round((job?.progress ?? 0) * 100)

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 [-webkit-app-region:no-drag]"
      data-testid="export-dialog"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="export-title"
        className="w-[440px] rounded-xl border border-line bg-panel p-5 shadow-2xl"
      >
        <div className="mb-4 flex items-start justify-between">
          <div>
            <h2 id="export-title" className="text-base font-semibold">
              Export reel
            </h2>
            <p className="text-xs text-muted">
              {formatTime(duration)} · {project.settings.fps} fps · MP4 (H.264 + AAC)
            </p>
          </div>
          <Button variant="ghost" size="icon" onClick={onClose} disabled={running} aria-label="Close">
            <X size={16} />
          </Button>
        </div>

        {!job && (
          <div className="flex flex-col gap-4">
            <Choice
              label="Resolution"
              value={resolution}
              onChange={setResolution}
              options={[
                { value: 'full', label: `${full.width} × ${full.height}`, hint: 'Full quality' },
                ...(small.width !== full.width
                  ? [
                      {
                        value: '720' as const,
                        label: `${small.width} × ${small.height}`,
                        hint: 'Faster export',
                      },
                    ]
                  : []),
              ]}
            />
            <Choice
              label="Quality"
              value={quality}
              onChange={setQuality}
              options={(Object.keys(QUALITY) as ExportQuality[]).map((q) => ({
                value: q,
                label: QUALITY[q].label,
                hint: QUALITY[q].hint,
              }))}
            />
            <p className="text-xs text-muted">
              Audio is levelled for social apps, with music lowered under speech.
            </p>
            {error && (
              <p role="alert" className="text-sm text-accent-2">
                {error}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={onClose}>
                Cancel
              </Button>
              <Button onClick={() => void onExport()}>Export</Button>
            </div>
          </div>
        )}

        {job && running && (
          <div className="flex flex-col gap-3">
            <div className="flex items-baseline justify-between text-sm">
              <span>{statusLabel(job.status)}</span>
              <span className="tabular-nums text-muted">{pct}%</span>
            </div>
            <div
              className="h-2 overflow-hidden rounded-full bg-panel-2"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={pct}
              aria-label="Export progress"
            >
              <div
                className="h-full rounded-full bg-accent transition-[width]"
                style={{ width: `${pct}%` }}
              />
            </div>
            <p className="h-4 text-xs text-muted">{left !== null ? formatTimeLeft(left) : ''}</p>
            <div className="flex justify-end">
              <Button variant="outline" onClick={() => void cancel()}>
                Cancel export
              </Button>
            </div>
          </div>
        )}

        {job?.status === 'done' && (
          <div className="flex flex-col gap-4">
            <div className="flex items-center gap-2 text-sm">
              <CheckCircle2 size={18} className="text-accent" />
              <span>
                Saved <span className="font-medium">{baseName(job.outputPath)}</span>
              </span>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => void api.app.revealInFolder(job.outputPath)}>
                <FolderOpen size={14} /> Show in folder
              </Button>
              <Button onClick={onClose}>Done</Button>
            </div>
          </div>
        )}

        {(job?.status === 'failed' || job?.status === 'cancelled') && (
          <div className="flex flex-col gap-4">
            <p className="text-sm">{statusLabel(job.status)}</p>
            {job.error && (
              <pre className="max-h-32 overflow-auto rounded-md bg-panel-2 p-2 text-xs whitespace-pre-wrap text-muted select-text">
                {job.error}
              </pre>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={onClose}>
                Close
              </Button>
              <Button onClick={reset}>{job.status === 'failed' ? 'Try again' : 'Back to settings'}</Button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
