import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { App } from './App'
import { useEditor } from './store/editor'

// Test hook for the Electron end-to-end tests only (the main process adds ?e2e=1 when CUTROOM_E2E=1).
if (new URLSearchParams(location.search).get('e2e') === '1') {
  ;(window as unknown as { __cutroom: unknown }).__cutroom = { useEditor }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
