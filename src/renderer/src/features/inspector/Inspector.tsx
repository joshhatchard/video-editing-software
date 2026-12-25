import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import {
  EffectType,
  TextAnimation,
  TransitionType,
  type EditOp,
  type MediaClip,
  type Project,
  type TextClip,
  type Track,
} from '@shared/schema'
import { Button } from '../../components/ui/button'
import { useEditor } from '../../store/editor'
import { ColorField, Row, Section, Segmented, Select, Slider, TextField, Toggle } from './controls'
import {
  ANIMATION_LABEL,
  CAPTION_POSITIONS,
  CAPTION_PRESETS,
  captionOp,
  captionPresetOp,
  captionSettings,
  clipPropsOps,
  EFFECT_LABEL,
  fullStyle,
  matchingCaptionPreset,
  matchingPreset,
  neighbours,
  newEffect,
  presetPatch,
  setMediaFields,
  setTextAnimation,
  setTransform,
  singleSelection,
  TEXT_PRESETS,
  TRANSITION_LABEL,
  transitionBetween,
  transitionOps,
} from './inspectorLogic'

/** Applies edits and keeps the last refusal to show. Every change is one undo step. */
function useEdits() {
  const [error, setError] = useState<string | null>(null)
  const edit = (ops: EditOp[], label: string) => {
    if (!ops.length) return
    const result = useEditor.getState().apply(ops, label)
    const bad = result.results.find((r) => !r.ok)
    setError(bad ? (bad.error ?? `Couldn't ${bad.op}`) : null)
  }
  /** For fields the edit list has no op for yet (see inspectorLogic). */
  const change = (fn: (p: Project) => Project, label: string) => {
    const { project, replace } = useEditor.getState()
    const next = fn(project)
    if (next !== project) replace(next, label)
    setError(null)
  }
  return { error, edit, change }
}

/** WS8 owns this folder (clip, text, caption, transition properties). */
export function Inspector() {
  const project = useEditor((s) => s.project)
  const selected = useEditor((s) => s.selectedClipIds)
  const sel = singleSelection(project, selected)
  const edits = useEdits()

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="inspector">
      <div className="px-3 pt-3 text-xs font-semibold uppercase tracking-wide text-muted">
        {sel ? (sel.clip.type === 'text' ? 'Text' : 'Clip') : 'Inspector'}
      </div>
      {edits.error && (
        <p role="alert" className="mx-3 mt-1 text-xs text-accent-2">
          {edits.error}
        </p>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto px-3">
        {selected.length > 1 && (
          <p className="mt-2 text-sm text-muted">{selected.length} clips selected. Select one to edit it.</p>
        )}
        {sel?.clip.type === 'media' && (
          <MediaClipPanel key={sel.clip.id} project={project} track={sel.track} clip={sel.clip} {...edits} />
        )}
        {sel?.clip.type === 'text' && <TextClipPanel key={sel.clip.id} clip={sel.clip} {...edits} />}
        {!sel && (
          <>
            {selected.length === 0 && <p className="mt-2 text-sm text-muted">Select a clip to edit it.</p>}
            <CaptionsPanel project={project} {...edits} />
          </>
        )}
      </div>
    </div>
  )
}

type Edits = ReturnType<typeof useEdits>

const pct = (v: number) => `${Math.round(v * 100)}%`
const secs = (v: number) => `${v.toFixed(2)}s`

function MediaClipPanel({
  project,
  track,
  clip,
  edit,
  change,
}: Edits & { project: Project; track: Track; clip: MediaClip }) {
  const asset = project.media.find((m) => m.id === clip.mediaId)
  const visual = track.kind === 'video' && asset?.kind !== 'audio'
  const audible = asset?.kind !== 'image' && (asset?.hasAudio ?? true)
  const props = (patch: Parameters<typeof clipPropsOps>[1], label: string) =>
    edit(clipPropsOps(clip, patch), label)
  const { prev, next } = neighbours(track, clip)

  return (
    <>
      <Section title={asset?.name ?? 'Clip'}>
        <TextField
          label="Label"
          placeholder="What this clip is for"
          value={clip.label ?? ''}
          onCommit={(label) => props({ label }, 'Rename clip')}
        />
        <Slider
          label="Speed"
          value={clip.speed}
          min={0.25}
          max={4}
          step={0.05}
          format={(v) => `${v.toFixed(2)}x`}
          onCommit={(speed) => props({ speed }, 'Change speed')}
        />
        {audible && (
          <>
            <Slider
              label="Volume"
              value={clip.volume}
              min={0}
              max={2}
              step={0.05}
              format={pct}
              onCommit={(volume) => props({ volume }, 'Change volume')}
            />
            <Slider
              label="Sound fade in"
              value={clip.fadeIn}
              min={0}
              max={Math.min(2, clip.duration / 2)}
              step={0.05}
              format={secs}
              onCommit={(fadeIn) => props({ fadeIn }, 'Fade in')}
            />
            <Slider
              label="Sound fade out"
              value={clip.fadeOut}
              min={0}
              max={Math.min(2, clip.duration / 2)}
              step={0.05}
              format={secs}
              onCommit={(fadeOut) => props({ fadeOut }, 'Fade out')}
            />
            {track.kind === 'audio' && (
              <Toggle
                label="Duck others"
                checked={clip.ducking}
                onChange={(ducking) =>
                  change(
                    (p) => setMediaFields(p, clip.id, { ducking }),
                    ducking ? 'Duck other audio' : 'Stop ducking',
                  )
                }
              />
            )}
          </>
        )}
      </Section>

      {visual && (
        <Section title="Picture">
          <Segmented
            label="Fit"
            value={clip.fit}
            options={[
              { value: 'cover', label: 'Fill frame' },
              { value: 'contain', label: 'Show all' },
            ]}
            onChange={(fit) => change((p) => setMediaFields(p, clip.id, { fit }), 'Change fit')}
          />
          <Slider
            label="Scale"
            value={clip.transform.scale}
            min={0.2}
            max={3}
            step={0.01}
            format={pct}
            onCommit={(scale) => change((p) => setTransform(p, clip.id, { scale }), 'Scale clip')}
          />
          <Slider
            label="Left/right"
            value={clip.transform.x}
            min={0}
            max={1}
            step={0.01}
            format={pct}
            onCommit={(x) => change((p) => setTransform(p, clip.id, { x }), 'Move clip')}
          />
          <Slider
            label="Up/down"
            value={clip.transform.y}
            min={0}
            max={1}
            step={0.01}
            format={pct}
            onCommit={(y) => change((p) => setTransform(p, clip.id, { y }), 'Move clip')}
          />
          <Slider
            label="Rotation"
            value={clip.transform.rotation}
            min={-180}
            max={180}
            step={1}
            format={(v) => `${Math.round(v)}°`}
            onCommit={(rotation) => change((p) => setTransform(p, clip.id, { rotation }), 'Rotate clip')}
          />
          <Slider
            label="Opacity"
            value={clip.transform.opacity}
            min={0}
            max={1}
            step={0.01}
            format={pct}
            onCommit={(opacity) => change((p) => setTransform(p, clip.id, { opacity }), 'Change opacity')}
          />
        </Section>
      )}

      {visual && <EffectsSection clip={clip} edit={edit} />}

      {visual && (prev || next) && (
        <Section title="Transitions">
          {prev && (
            <TransitionRow label="Into clip" project={project} fromId={prev.id} toId={clip.id} edit={edit} />
          )}
          {next && (
            <TransitionRow
              label="Out of clip"
              project={project}
              fromId={clip.id}
              toId={next.id}
              edit={edit}
            />
          )}
        </Section>
      )}
    </>
  )
}

function EffectsSection({ clip, edit }: { clip: MediaClip; edit: Edits['edit'] }) {
  const [type, setType] = useState<EffectType>('zoomPunch')
  const time = useEditor((s) => s.time)
  const offset = time - clip.start
  return (
    <Section title="Effects">
      {clip.effects.length === 0 && <p className="text-xs text-muted">No effects on this clip.</p>}
      {clip.effects.map((fx) => (
        <div key={fx.id} className="flex items-center gap-2 text-sm">
          <span className="flex-1">{EFFECT_LABEL[fx.type]}</span>
          <span className="text-xs tabular-nums text-muted">
            {fx.offset.toFixed(2)}s, {fx.duration.toFixed(2)}s
          </span>
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Remove ${EFFECT_LABEL[fx.type]}`}
            onClick={() =>
              edit(
                [{ op: 'removeEffect', clipId: clip.id, effectId: fx.id }],
                `Remove ${EFFECT_LABEL[fx.type]}`,
              )
            }
          >
            <Trash2 size={14} />
          </Button>
        </div>
      ))}
      <div className="flex items-center gap-1">
        <select
          aria-label="Effect"
          className="h-7 min-w-0 flex-1 rounded border border-line bg-panel-2 px-1 text-sm"
          value={type}
          onChange={(e) => setType(e.target.value as EffectType)}
        >
          {EffectType.options.map((t) => (
            <option key={t} value={t}>
              {EFFECT_LABEL[t]}
            </option>
          ))}
        </select>
        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            edit(
              [{ op: 'addEffect', clipId: clip.id, effect: newEffect(type, clip, offset) }],
              `Add ${EFFECT_LABEL[type]}`,
            )
          }
        >
          <Plus size={14} />
          Add
        </Button>
      </div>
    </Section>
  )
}

function TransitionRow({
  label,
  project,
  fromId,
  toId,
  edit,
}: {
  label: string
  project: Project
  fromId: string
  toId: string
  edit: Edits['edit']
}) {
  const current = transitionBetween(project, fromId, toId)
  const options = [
    { value: 'none', label: 'Cut (none)' },
    ...TransitionType.options.map((t) => ({ value: t, label: TRANSITION_LABEL[t] })),
  ] as const
  const duration = current?.duration ?? 0.3
  return (
    <>
      <Select
        label={label}
        value={(current?.type ?? 'none') as (typeof options)[number]['value']}
        options={options}
        onChange={(v) => {
          const type = v === 'none' ? null : (v as TransitionType)
          edit(
            transitionOps(project, fromId, toId, type, duration),
            type ? `${TRANSITION_LABEL[type]} transition` : 'Remove transition',
          )
        }}
      />
      {current && (
        <Slider
          label="Length"
          value={duration}
          min={0.1}
          max={1.5}
          step={0.05}
          format={secs}
          onCommit={(d) => edit(transitionOps(project, fromId, toId, current.type, d), 'Transition length')}
        />
      )}
    </>
  )
}

function TextClipPanel({ clip, edit, change }: Edits & { clip: TextClip }) {
  const style = fullStyle(clip.style)
  const setStyle = (patch: Partial<typeof style>, label: string) =>
    edit([{ op: 'updateText', clipId: clip.id, style: patch }], label)
  const animOptions = TextAnimation.options.map((a) => ({ value: a, label: ANIMATION_LABEL[a] }))
  return (
    <>
      <Section title={clip.role === 'headline' ? 'Headline' : 'Text'}>
        <TextField
          label="Text"
          multiline
          value={clip.text}
          onCommit={(text) => text.trim() && edit([{ op: 'updateText', clipId: clip.id, text }], 'Edit text')}
        />
        <Segmented
          label="Style"
          value={matchingPreset(style)}
          options={TEXT_PRESETS.map((p) => ({ value: p.id, label: p.label }))}
          onChange={(id) => {
            const patch = presetPatch(id)
            if (patch) setStyle(patch, 'Text style')
          }}
        />
      </Section>
      <Section title="Look">
        <Slider
          label="Size"
          value={style.fontSize}
          min={0.02}
          max={0.12}
          step={0.002}
          format={(v) => `${Math.round(v * 1000)}`}
          onCommit={(fontSize) => setStyle({ fontSize }, 'Text size')}
        />
        <Select
          label="Weight"
          value={String(style.fontWeight)}
          options={[
            { value: '500', label: 'Regular' },
            { value: '700', label: 'Bold' },
            { value: '800', label: 'Extra bold' },
            { value: '900', label: 'Black' },
          ]}
          onChange={(w) => setStyle({ fontWeight: Number(w) }, 'Text weight')}
        />
        <ColorField
          label="Colour"
          value={style.color}
          onChange={(color) => setStyle({ color }, 'Text colour')}
        />
        <Toggle
          label="Outline"
          checked={style.strokeWidth > 0}
          onChange={(on) =>
            setStyle(
              on ? { strokeWidth: 0.08, strokeColor: style.strokeColor ?? '#000000' } : { strokeWidth: 0 },
              on ? 'Add outline' : 'Remove outline',
            )
          }
        />
        {style.strokeWidth > 0 && (
          <>
            <ColorField
              label="Outline colour"
              value={style.strokeColor ?? '#000000'}
              onChange={(strokeColor) => setStyle({ strokeColor }, 'Outline colour')}
            />
            {/* strokeWidth is a fraction of the font size, so the outline scales with the text. */}
            <Slider
              label="Outline width"
              value={style.strokeWidth}
              min={0.02}
              max={0.25}
              step={0.01}
              format={pct}
              onCommit={(strokeWidth) => setStyle({ strokeWidth }, 'Outline width')}
            />
          </>
        )}
        <Toggle
          label="Background"
          checked={!!style.backgroundColor}
          onChange={(on) =>
            setStyle(
              { backgroundColor: on ? '#ffffff' : undefined },
              on ? 'Add text background' : 'Remove text background',
            )
          }
        />
        {style.backgroundColor && (
          <ColorField
            label="Background colour"
            value={style.backgroundColor}
            onChange={(backgroundColor) => setStyle({ backgroundColor }, 'Background colour')}
          />
        )}
        <Toggle
          label="Shadow"
          checked={style.shadow}
          onChange={(shadow) => setStyle({ shadow }, shadow ? 'Add shadow' : 'Remove shadow')}
        />
        <Toggle
          label="Capitals"
          checked={style.uppercase}
          onChange={(uppercase) => setStyle({ uppercase }, 'Text capitals')}
        />
        <Segmented
          label="Align"
          value={style.align}
          options={[
            { value: 'left', label: 'Left' },
            { value: 'center', label: 'Centre' },
            { value: 'right', label: 'Right' },
          ]}
          onChange={(align) => setStyle({ align }, 'Align text')}
        />
      </Section>
      <Section title="Position and motion">
        <Slider
          label="Up/down"
          value={clip.transform.y}
          min={0}
          max={1}
          step={0.01}
          format={pct}
          onCommit={(y) => change((p) => setTransform(p, clip.id, { y }), 'Move text')}
        />
        <Select
          label="Comes in"
          value={clip.animationIn}
          options={animOptions}
          onChange={(animationIn) =>
            change((p) => setTextAnimation(p, clip.id, { animationIn }), 'Text animation')
          }
        />
        <Select
          label="Goes out"
          value={clip.animationOut}
          options={animOptions}
          onChange={(animationOut) =>
            change((p) => setTextAnimation(p, clip.id, { animationOut }), 'Text animation')
          }
        />
      </Section>
    </>
  )
}

function CaptionsPanel({ project, edit }: Edits & { project: Project }) {
  const cap = captionSettings(project)
  const set = (patch: Parameters<typeof captionOp>[1], label: string) => edit([captionOp(cap, patch)], label)
  const position = CAPTION_POSITIONS.find((p) => Math.abs(p.y - cap.y) < 0.02)
  return (
    <Section title="Captions">
      <Toggle
        label="Show captions"
        checked={cap.enabled}
        onChange={(enabled) => set({ enabled }, enabled ? 'Turn captions on' : 'Turn captions off')}
      />
      <Segmented
        label="Look"
        value={matchingCaptionPreset(cap)}
        options={CAPTION_PRESETS.map((p) => ({ value: p.id, label: p.label }))}
        onChange={(id) => {
          const op = captionPresetOp(id)
          if (op) edit([op], 'Caption look')
        }}
      />
      <Segmented
        label="Style"
        value={cap.mode}
        options={[
          { value: 'word', label: 'Word by word' },
          { value: 'phrase', label: 'Whole sentence' },
        ]}
        onChange={(mode) => set({ mode }, 'Caption style')}
      />
      <ColorField
        label="Text colour"
        value={cap.style.color}
        onChange={(color) => set({ style: { color } }, 'Caption colour')}
      />
      {cap.mode === 'word' && (
        <ColorField
          label="Spoken word"
          value={cap.highlightColor}
          onChange={(highlightColor) => set({ highlightColor }, 'Caption highlight')}
        />
      )}
      <Slider
        label="Size"
        value={cap.style.fontSize}
        min={0.03}
        max={0.1}
        step={0.002}
        format={(v) => `${Math.round(v * 1000)}`}
        onCommit={(fontSize) => set({ style: { fontSize } }, 'Caption size')}
      />
      <Toggle
        label="Capitals"
        checked={cap.style.uppercase}
        onChange={(uppercase) => set({ style: { uppercase } }, 'Caption capitals')}
      />
      <Segmented
        label="Position"
        value={position?.label ?? null}
        options={CAPTION_POSITIONS.map((p) => ({ value: p.label, label: p.label }))}
        onChange={(label) => set({ y: CAPTION_POSITIONS.find((p) => p.label === label)!.y }, 'Move captions')}
      />
      <Row label="">
        <span className="text-[11px] text-muted">
          Captions come from the transcript and follow your cuts.
        </span>
      </Row>
    </Section>
  )
}
