import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Loader2, Send, Settings2, Sparkles, Square } from 'lucide-react'
import { Button } from '../../components/ui/button'
import { api } from '../../lib/api'
import { useEditor } from '../../store/editor'
import { AiSettingsPanel } from './AiSettingsPanel'
import { ReviewList } from './ReviewList'
import { SuggestedCuts } from './SuggestedCuts'
import { PRESETS, useAiChat } from './useAiChat'
import { pendingSuggestions, useSuggestedCuts } from './useSuggestedCuts'

/**
 * The AI editor panel: one-click Auto edit, preset buttons, a chat with the AI, and for every AI turn
 * a review list (each change with its reason) and a one-click undo.
 */
export function AiChat() {
  const chat = useEditor((s) => s.chat)
  const project = useEditor((s) => s.project)
  const {
    busy,
    status,
    written,
    turns,
    errors,
    settings,
    providers,
    send,
    cancel,
    undo,
    onEvent,
    loadSettings,
  } = useAiChat()
  const [draft, setDraft] = useState('')
  const [showSettings, setShowSettings] = useState(false)
  const [tab, setTab] = useState<'chat' | 'cuts'>('chat')
  const cutCount = pendingSuggestions(
    project,
    useSuggestedCuts((s) => s.suggestions),
  ).length
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!api) return
    void loadSettings().catch(() => {})
    return api.on.aiEvent(onEvent)
  }, [loadSettings, onEvent])

  useEffect(() => {
    listRef.current?.scrollTo?.({ top: listRef.current.scrollHeight })
  }, [chat.length, status])

  const provider = providers.find((p) => p.id === settings?.provider)
  const submit = () => {
    if (!draft.trim() || busy) return
    void send(draft)
    setDraft('')
  }
  const runPreset = (preset: Parameters<typeof send>[1]) => {
    void send(draft, preset)
    setDraft('')
  }
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      submit()
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-2 p-3" data-testid="ai-chat">
      <div className="flex items-center gap-2">
        <span className="text-xs font-semibold uppercase tracking-wide text-muted">AI editor</span>
        <button
          type="button"
          className="ml-auto flex items-center gap-1.5 rounded px-1.5 py-0.5 text-xs text-muted hover:bg-panel-2 hover:text-fg"
          onClick={() => setShowSettings(!showSettings)}
          aria-label="AI settings"
          aria-expanded={showSettings}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${provider?.available ? 'bg-emerald-400' : 'bg-amber-400'}`}
          />
          {provider?.label ?? 'Choose an AI'}
          <Settings2 size={13} />
        </button>
      </div>

      {showSettings && <AiSettingsPanel onClose={() => setShowSettings(false)} />}
      {!showSettings && provider && !provider.available && (
        <p className="rounded-md border border-amber-400/30 bg-amber-400/10 px-2 py-1.5 text-xs text-amber-200">
          {provider.detail}
        </p>
      )}

      <div className="flex gap-1 border-b border-line text-xs" role="tablist">
        {(
          [
            ['chat', 'Chat'],
            ['cuts', cutCount ? `Suggested cuts · ${cutCount}` : 'Suggested cuts'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={`-mb-px border-b-2 px-2 py-1 ${tab === id ? 'border-accent text-fg' : 'border-transparent text-muted hover:text-fg'}`}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'cuts' ? (
        <SuggestedCuts />
      ) : (
        <>
          <label className="block">
            <span className="sr-only">Your caption</span>
            <input
              className="w-full rounded-md border border-line bg-bg px-2 py-1.5 text-sm placeholder:text-muted"
              placeholder="Your caption (the headline on top)"
              value={project.brief}
              onChange={(e) => {
                const brief = e.target.value
                useEditor.setState((s) => ({ project: { ...s.project, brief }, dirty: true }))
              }}
            />
          </label>

          <Button
            className="h-10 bg-gradient-to-r from-accent to-accent-2 text-white hover:opacity-90"
            onClick={() => runPreset('auto')}
            disabled={busy}
            title="Cuts mistakes and pauses, adds captions, your headline and meme cutaways"
          >
            <Sparkles size={16} /> Auto edit
          </Button>
          <div className="flex flex-wrap gap-1">
            {PRESETS.map((p) => (
              <Button
                key={p.id}
                variant="outline"
                size="sm"
                className="text-xs"
                title={p.hint}
                disabled={busy}
                onClick={() => runPreset(p.id)}
              >
                {p.label}
              </Button>
            ))}
          </div>

          <div ref={listRef} className="min-h-0 flex-1 space-y-2 overflow-auto text-sm" aria-live="polite">
            {chat.length === 0 ? (
              <p className="text-muted">
                Drop your footage in, write your caption, then press Auto edit. Or tell me what to change.
              </p>
            ) : (
              chat.map((m) =>
                m.role === 'user' ? (
                  <div key={m.id} className="ml-6 rounded-lg bg-accent/20 px-2.5 py-1.5">
                    {m.text}
                  </div>
                ) : (
                  <div key={m.id} className="mr-2">
                    <p className={errors[m.id] ? 'text-amber-300' : ''}>{m.text}</p>
                    {turns[m.id] && (
                      <ReviewList turn={turns[m.id]!} project={project} onUndo={() => undo(m.id)} />
                    )}
                  </div>
                ),
              )
            )}
            {busy && (
              <div className="flex items-center gap-2 text-xs text-muted" data-testid="ai-status">
                <Loader2 size={13} className="animate-spin" />
                <span className="min-w-0 flex-1 truncate">
                  {status}
                  {written > 0 && ` (${written} characters)`}
                </span>
                <Button variant="ghost" size="sm" onClick={() => void cancel()} aria-label="Stop">
                  <Square size={11} /> Stop
                </Button>
              </div>
            )}
          </div>

          <div className="flex items-end gap-1">
            <textarea
              className="max-h-28 min-h-9 flex-1 resize-none rounded-md border border-line bg-bg px-2 py-1.5 text-sm placeholder:text-muted"
              rows={1}
              placeholder="Tell the AI what to change…"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={onKey}
              disabled={busy}
            />
            <Button size="icon" onClick={submit} disabled={busy || !draft.trim()} aria-label="Send">
              <Send size={15} />
            </Button>
          </div>
        </>
      )}
    </div>
  )
}
