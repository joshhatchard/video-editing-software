import { describe, expect, it } from 'vitest'
import { useEditor } from './editor'
import { fakeProject } from '@shared/engine/testing'

describe('editor store', () => {
  it('applies an edit list and undoes it', () => {
    useEditor.getState().load(fakeProject(), null)
    useEditor.getState().apply([{ op: 'splitClip', clipId: 'clip_main', at: 10 }], 'Split')
    expect(useEditor.getState().project.tracks[0]!.clips).toHaveLength(2)
    useEditor.getState().undo()
    expect(useEditor.getState().project.tracks[0]!.clips).toHaveLength(1)
    useEditor.getState().redo()
    expect(useEditor.getState().project.tracks[0]!.clips).toHaveLength(2)
  })
})
