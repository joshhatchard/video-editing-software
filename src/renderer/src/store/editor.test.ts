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

describe('captions follow transcripts', () => {
  it('rebuilds caption cues when a transcript arrives outside an edit list', () => {
    useEditor.getState().load(fakeProject(), null)
    useEditor.getState().apply([{ op: 'setCaptions', enabled: true, mode: 'word' }], 'Captions on')
    expect(useEditor.getState().project.captions[0]!.cues).toHaveLength(0)
    const transcript = {
      mediaId: 'med_a',
      language: 'en',
      model: 'test',
      createdAt: '',
      segments: [],
      words: [
        { text: 'hello', start: 1, end: 1.4 },
        { text: 'there.', start: 1.5, end: 1.9 },
      ],
    }
    useEditor.setState((s) => ({ project: { ...s.project, transcripts: { med_a: transcript } } }))
    const cues = useEditor.getState().project.captions[0]!.cues
    expect(cues.map((c) => c.text).join(' ')).toContain('hello')
  })
})
