import { useState } from 'react'
import { Download } from 'lucide-react'
import { Button } from '../../components/ui/button'
import { useEditor } from '../../store/editor'
import { ExportDialog } from './ExportDialog'
import { canExport } from './presets'

/** WS7 owns this folder: export dialog + progress. */
export function ExportButton() {
  const ready = useEditor((s) => canExport(s.project))
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button
        size="sm"
        onClick={() => setOpen(true)}
        disabled={!ready}
        title={ready ? 'Export an MP4' : 'Add a clip to the timeline to export'}
        data-testid="export-button"
      >
        <Download size={14} /> Export
      </Button>
      {open && <ExportDialog onClose={() => setOpen(false)} />}
    </>
  )
}
