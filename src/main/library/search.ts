import type { LibraryItem, LibraryQuery } from '@shared/schema'

/** Tags are stored lower-case, trimmed, de-duplicated, without a leading '#'. */
export function normalizeTags(tags: readonly string[] | undefined): string[] {
  const out: string[] = []
  for (const raw of tags ?? []) {
    const t = raw.trim().replace(/^#+/, '').replace(/\s+/g, ' ').toLowerCase()
    if (t && !out.includes(t)) out.push(t)
  }
  return out
}

const words = (s: string): string[] =>
  s
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)

/**
 * How well one item matches free text. Every query word must appear somewhere (name, tags, description,
 * spoken text), otherwise the score is 0. Tag and name hits count more than description hits.
 */
export function scoreItem(item: LibraryItem, text: string): number {
  const q = words(text)
  if (q.length === 0) return 1
  const name = words(item.name)
  const tags = item.tags.flatMap(words)
  const desc = words(item.description)
  const spoken = words(item.spokenText ?? '')
  let score = 0
  for (const w of q) {
    const hit = (list: string[]) =>
      list.some((x) => x === w) ? 2 : list.some((x) => x.startsWith(w)) ? 1 : 0
    const s = hit(tags) * 3 + hit(name) * 2 + hit(desc) + hit(spoken)
    if (s === 0) return 0
    score += s
  }
  return score
}

/** Filter + rank library items. Ties are broken by how often the clip was used, then by newest. */
export function searchLibrary(items: readonly LibraryItem[], query: LibraryQuery = {}): LibraryItem[] {
  const wantTags = normalizeTags(query.tags)
  const text = query.text?.trim() ?? ''
  const ranked = items
    .filter((it) => !query.role || it.role === query.role)
    .filter((it) => wantTags.every((t) => it.tags.includes(t)))
    .map((it) => ({ it, score: scoreItem(it, text) }))
    .filter((r) => r.score > 0)
    .sort(
      (a, b) =>
        b.score - a.score || b.it.usageCount - a.it.usageCount || b.it.addedAt.localeCompare(a.it.addedAt),
    )
    .map((r) => r.it)
  return query.limit ? ranked.slice(0, query.limit) : ranked
}

/** Every tag in the library with how many items use it, most used first. Handy for tag chips and the AI prompt. */
export function tagCounts(items: readonly LibraryItem[]): { tag: string; count: number }[] {
  const counts = new Map<string, number>()
  for (const it of items) for (const t of it.tags) counts.set(t, (counts.get(t) ?? 0) + 1)
  return [...counts]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
}
