import { useEditor } from '../../store/editor'

/** WS6 owns this folder: chat, presets, provider picker, edit-list review/undo. */
export function AiChat() {
  const chat = useEditor((s) => s.chat)
  return (
    <div className="flex h-full flex-col p-3" data-testid="ai-chat">
      <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">AI editor</div>
      <div className="flex-1 space-y-2 overflow-auto text-sm">
        {chat.length === 0 ? (
          <p className="text-muted">Paste footage, write your caption, then press Auto edit.</p>
        ) : (
          chat.map((m) => <p key={m.id}>{m.text}</p>)
        )}
      </div>
    </div>
  )
}
