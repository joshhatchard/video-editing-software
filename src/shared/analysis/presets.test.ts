import { describe, expect, it } from 'vitest'
import { AnalysisSettings } from '../schema'
import { CUT_PRESETS, presetSettings } from './presets'

describe('cut presets', () => {
  it('go from gentle to tight', () => {
    const { gentle, normal, tight } = CUT_PRESETS
    expect(gentle.settings.minSilence).toBeGreaterThan(normal.settings.minSilence)
    expect(normal.settings.minSilence).toBeGreaterThan(tight.settings.minSilence)
    expect(gentle.settings.padding).toBeGreaterThan(normal.settings.padding)
    expect(normal.settings.padding).toBeGreaterThan(tight.settings.padding)
    expect(gentle.minConfidence).toBeGreaterThan(normal.minConfidence)
    expect(normal.minConfidence).toBeGreaterThan(tight.minConfidence)
  })

  it('normal matches the default settings', () => {
    const d = AnalysisSettings.parse({})
    expect(CUT_PRESETS.normal.settings).toEqual({ minSilence: d.minSilence, padding: d.padding })
  })

  it('produce valid settings, with overrides on top', () => {
    const s = presetSettings('tight', { padding: 0.05 })
    expect(s).toEqual({ minSilence: 0.2, padding: 0.05 })
    expect(() => AnalysisSettings.parse(s)).not.toThrow()
  })
})
