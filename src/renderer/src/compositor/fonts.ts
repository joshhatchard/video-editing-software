/**
 * Bundled fonts (all SIL Open Font License 1.1, via @fontsource, files shipped with the app, nothing fetched).
 * Importing this module registers the @font-face rules; drawFrame imports it, so preview and the export render
 * window both get them. Canvas text only uses a font once it has loaded, so export should
 * `await loadFonts()` before its first frame (preview redraws when fonts finish loading).
 */
import '@fontsource/inter/400.css'
import '@fontsource/inter/600.css'
import '@fontsource/inter/700.css'
import '@fontsource/inter/800.css'
import '@fontsource/inter/900.css'
import '@fontsource/montserrat/700.css'
import '@fontsource/montserrat/800.css'
import '@fontsource/montserrat/900.css'
import '@fontsource/anton/400.css'
import '@fontsource/bebas-neue/400.css'

export interface BundledFont {
  /** Value for `TextStyle.fontFamily`. */
  family: string
  /** Weights shipped. Other weights fall back to the nearest one. */
  weights: number[]
  /** What it's good for, for the inspector's picker. */
  note: string
}

export const BUNDLED_FONTS: BundledFont[] = [
  { family: 'Inter', weights: [400, 600, 700, 800, 900], note: 'Clean default for text and headlines' },
  { family: 'Montserrat', weights: [700, 800, 900], note: 'Heavy rounded caps, the classic caption look' },
  { family: 'Anton', weights: [400], note: 'Tall condensed impact type for punchy captions' },
  { family: 'Bebas Neue', weights: [400], note: 'All-caps display type for titles' },
]

export interface FontSetLike {
  load(font: string): Promise<unknown>
}

/** Resolves once every bundled face is loaded (or failed). Safe to call repeatedly. */
export async function loadFonts(
  fonts: FontSetLike | undefined = typeof document !== 'undefined' ? document.fonts : undefined,
): Promise<void> {
  if (!fonts) return
  await Promise.all(
    BUNDLED_FONTS.flatMap((f) =>
      f.weights.map((w) => fonts.load(`${w} 64px "${f.family}"`).catch(() => undefined)),
    ),
  )
}
