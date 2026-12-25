import { describe, expect, it } from 'vitest'
import { BUNDLED_FONTS, loadFonts } from './fonts'

describe('bundled fonts', () => {
  it('includes the default text font', () => {
    expect(BUNDLED_FONTS.map((f) => f.family)).toContain('Inter')
  })

  it('loads every shipped face and tolerates failures', async () => {
    const asked: string[] = []
    await loadFonts({
      load: (f) => {
        asked.push(f)
        return f.includes('Anton') ? Promise.reject(new Error('nope')) : Promise.resolve([])
      },
    })
    expect(asked).toContain('800 64px "Inter"')
    expect(asked).toContain('400 64px "Anton"')
    expect(asked).toHaveLength(BUNDLED_FONTS.reduce((n, f) => n + f.weights.length, 0))
  })

  it('is a no-op without a font set (Node)', async () => {
    await expect(loadFonts(undefined)).resolves.toBeUndefined()
  })
})
