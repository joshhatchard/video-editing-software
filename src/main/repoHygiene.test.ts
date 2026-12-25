import { readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = join(import.meta.dirname, '..', '..')

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) files(full, out)
    else out.push(relative(root, full))
  }
  return out
}

describe('source file names', () => {
  // macOS ignores case, and import resolution tries .ts before .tsx, so `thumb.ts` next to `Thumb.tsx`
  // (or `x.ts` next to `x.tsx`) resolves to the wrong file on a Mac and can blank the window.
  it('have no two files that differ only by case or extension', () => {
    const seen = new Map<string, string>()
    const clashes: string[] = []
    for (const f of files(join(root, 'src'))) {
      const key = f.replace(/\.[^./]*$/, '').toLowerCase()
      const other = seen.get(key)
      if (other) clashes.push(`${other} <-> ${f}`)
      else seen.set(key, f)
    }
    expect(clashes).toEqual([])
  })
})
