import { useEffect } from 'react'
import { Redo2, Undo2 } from 'lucide-react'
import { ErrorBoundary } from './components/ErrorBoundary'
import { SplitPane } from './components/SplitPane'
import { Button } from './components/ui/button'
import { AiChat } from './features/ai-chat/AiChat'
import { ExportButton } from './features/export/ExportButton'
import { Inspector } from './features/inspector/Inspector'
import { MediaBin } from './features/media/MediaBin'
import { Preview } from './features/preview/Preview'
import { Timeline } from './features/timeline/Timeline'
import { useEditor } from './store/editor'

export function App() {
  const name = useEditor((s) => s.project.name)
  const { undo, redo, canUndo, canRedo } = useEditor()

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'z') return
      e.preventDefault()
      if (e.shiftKey) redo()
      else undo()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [undo, redo])

  return (
    <div className="grid h-full w-full grid-cols-[minmax(0,1fr)] grid-rows-[44px_minmax(0,1fr)_clamp(190px,32vh,300px)] overflow-hidden">
      <header className="flex items-center gap-2 border-b border-line bg-panel px-4 [-webkit-app-region:drag] pl-20">
        <span className="text-sm font-semibold">Cutroom</span>
        <span className="text-sm text-muted">· {name}</span>
        <div className="ml-auto flex gap-1 [-webkit-app-region:no-drag]">
          <Button variant="ghost" size="icon" onClick={undo} disabled={!canUndo} aria-label="Undo">
            <Undo2 size={16} />
          </Button>
          <Button variant="ghost" size="icon" onClick={redo} disabled={!canRedo} aria-label="Redo">
            <Redo2 size={16} />
          </Button>
          <ExportButton />
        </div>
      </header>
      <main className="grid min-h-0 min-w-0 grid-cols-[clamp(220px,18vw,280px)_minmax(0,1fr)_clamp(300px,24vw,360px)]">
        <aside className="min-h-0 min-w-0 overflow-hidden border-r border-line bg-panel" data-pane="left">
          <ErrorBoundary name="media bin">
            <MediaBin />
          </ErrorBoundary>
        </aside>
        <section className="min-h-0 min-w-0 overflow-hidden">
          <ErrorBoundary name="preview">
            <Preview />
          </ErrorBoundary>
        </section>
        <aside className="min-h-0 min-w-0 overflow-hidden border-l border-line bg-panel">
          <SplitPane
            storageKey="right-sidebar"
            testId="right-sidebar"
            className="h-full"
            initial={0.58}
            top={
              <ErrorBoundary name="AI editor">
                <AiChat />
              </ErrorBoundary>
            }
            bottom={
              <ErrorBoundary name="inspector">
                <Inspector />
              </ErrorBoundary>
            }
          />
        </aside>
      </main>
      <footer className="min-h-0 min-w-0 overflow-hidden border-t border-line" data-pane="timeline">
        <ErrorBoundary name="timeline">
          <Timeline />
        </ErrorBoundary>
      </footer>
    </div>
  )
}
