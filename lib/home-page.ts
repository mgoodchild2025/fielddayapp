/** Small layout rules for a club's home page (pure, tested). */

/**
 * The saved order of the sections, with sections added to the app since then
 * put where they sit by default (after the section before them) rather than at
 * the very bottom. Saved keys this theme doesn't have are dropped.
 */
export function mergeSections<T extends { key: string; visible: boolean }>(
  stored: { key: string; visible: boolean }[] | null | undefined,
  defaults: T[],
): T[] {
  const out: T[] = []
  for (const s of stored ?? []) {
    const def = defaults.find((d) => d.key === s.key)
    if (def && !out.some((o) => o.key === s.key)) out.push({ ...def, visible: s.visible })
  }
  defaults.forEach((def, i) => {
    if (out.some((o) => o.key === def.key)) return
    const before = i > 0 ? out.findIndex((o) => o.key === defaults[i - 1].key) : -1
    out.splice(before + 1, 0, { ...def })
  })
  return out
}

/** Columns for a grid of event cards, so one, two or four cards fill the row. */
export function cardColumns(count: number): string {
  if (count <= 1) return 'grid-cols-1'
  if (count === 2 || count === 4) return 'grid-cols-1 sm:grid-cols-2'
  return 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'
}

/** About text: what shows at first, and what "Read more" opens (null when it's short anyway). */
export function splitAbout(body: string): { lead: string; rest: string | null } {
  const text = body.trim()
  const paragraphs = text.split(/\n\s*\n/)
  const rest = paragraphs.slice(1).join('\n\n').trim()
  if (rest.length < 200) return { lead: text, rest: null }
  return { lead: paragraphs[0].trim(), rest }
}
