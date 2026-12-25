import type { LibraryItem, Project } from '@shared/schema'

export type PromptLibraryItem = Pick<
  LibraryItem,
  'id' | 'name' | 'tags' | 'description' | 'duration' | 'role'
>

/** Words too common to say anything about which clip fits. */
const STOP = new Set(
  'a an and are as at be but by for from has have i im in is it its just like me my no not of on or so that the this to was we what when with you your yeah okay ok um uh'.split(
    ' ',
  ),
)

const words = (s: string): string[] =>
  s
    .toLowerCase()
    .split(/[^\p{L}\p{N}']+/u)
    .map((w) => w.replace(/'s$|'/g, ''))
    .filter((w) => w.length > 1 && !STOP.has(w))

/** What the reel is about: the brief plus every transcribed word, as a bag of words with counts. */
export function reelVocabulary(project: Project): Map<string, number> {
  const bag = new Map<string, number>()
  const add = (text: string, weight = 1) => {
    for (const w of words(text)) bag.set(w, (bag.get(w) ?? 0) + weight)
  }
  add(project.brief, 3)
  for (const t of Object.values(project.transcripts)) add(t.words.map((w) => w.text).join(' '))
  for (const track of project.tracks) for (const c of track.clips) if (c.type === 'text') add(c.text, 2)
  return bag
}

/** How well a clip's name, tags and description match what's said in the reel. */
export function relevance(item: LibraryItem, vocab: Map<string, number>): number {
  let score = 0
  const seen = new Set<string>()
  const count = (list: string[], weight: number) => {
    for (const w of list) {
      if (seen.has(w)) continue
      const n = vocab.get(w)
      if (n) {
        seen.add(w)
        score += weight * Math.log2(1 + n)
      }
    }
  }
  count(item.tags.flatMap(words), 3)
  count(words(item.name), 2)
  count(words(item.description), 1)
  count(words(item.spokenText ?? ''), 1)
  return score
}

/**
 * The library clips worth showing the AI for this reel, best first. Clips whose tags or description match the brief,
 * captions or transcript come first; the rest of the slots go to the user's most used clips, so the AI always has
 * some general reactions to choose from. Clips with no description and no tags go last, since the AI can't tell
 * what they show. Music is left out (the AI adds music separately).
 */
export function pickLibraryForPrompt(
  items: readonly LibraryItem[],
  project: Project,
  limit = 40,
): PromptLibraryItem[] {
  const vocab = reelVocabulary(project)
  const candidates = items.filter((i) => i.role !== 'music')
  const described = (i: LibraryItem) => (i.description.trim() || i.tags.length ? 1 : 0)
  const ranked = candidates
    .map((item) => ({ item, rel: relevance(item, vocab) }))
    .sort(
      (a, b) =>
        described(b.item) - described(a.item) ||
        b.rel - a.rel ||
        b.item.usageCount - a.item.usageCount ||
        b.item.addedAt.localeCompare(a.item.addedAt),
    )
  return ranked.slice(0, limit).map(({ item: { id, name, tags, description, duration, role } }) => ({
    id,
    name,
    tags,
    description,
    duration,
    role,
  }))
}
