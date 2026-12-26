import { Component, type ErrorInfo, type ReactNode } from 'react'

/**
 * Keeps one panel's crash from blanking the whole window: the panel shows what went wrong and a
 * "Try again" button, and the rest of the editor (and the project) keeps working.
 */
export class ErrorBoundary extends Component<{ name: string; children: ReactNode }, { error: Error | null }> {
  override state: { error: Error | null } = { error: null }

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error }
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`[${this.props.name}] crashed:`, error, info.componentStack)
  }

  override render(): ReactNode {
    const { error } = this.state
    if (!error) return this.props.children
    return (
      <div
        role="alert"
        className="flex h-full flex-col items-start gap-2 p-3 text-sm"
        data-testid="panel-error"
      >
        <p className="font-medium">The {this.props.name} hit a problem.</p>
        <p className="break-all text-xs text-muted">{error.message}</p>
        <p className="text-xs text-muted">Your project is safe. Undo (Cmd/Ctrl+Z) works as usual.</p>
        <button
          type="button"
          className="rounded-md border border-line px-2 py-1 text-xs hover:bg-panel-2"
          onClick={() => this.setState({ error: null })}
        >
          Try again
        </button>
      </div>
    )
  }
}
