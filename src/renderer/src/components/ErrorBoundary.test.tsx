// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ErrorBoundary } from './ErrorBoundary'

afterEach(cleanup)

let crash = true
function Flaky() {
  if (crash) throw new Error('boom')
  return <p>fine now</p>
}

describe('ErrorBoundary', () => {
  it('shows the panel error instead of blanking, and recovers on Try again', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    render(
      <div>
        <ErrorBoundary name="timeline">
          <Flaky />
        </ErrorBoundary>
        <p>other panel</p>
      </div>,
    )
    expect(screen.getByRole('alert').textContent).toContain('The timeline hit a problem.')
    expect(screen.getByText('boom')).toBeTruthy()
    expect(screen.getByText('other panel')).toBeTruthy()
    crash = false
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(screen.getByText('fine now')).toBeTruthy()
  })
})
