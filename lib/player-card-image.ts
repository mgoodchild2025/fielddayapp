import type { PlayerCardData } from '@/lib/player-card'

/**
 * What the shareable player card IMAGE says (pure, tested). The drawing lives
 * in components/bios/player-card-image.tsx; this decides the words, so the
 * Instagram-size card and the link preview agree.
 *
 * Emoji are left out on purpose: the image renderer has no emoji font.
 */

export interface CardImageStat { label: string; value: string }

export interface CardImageModel {
  name: string
  initial: string
  /** "#12 · Outside hitter" — null when neither is set. */
  numberLine: string | null
  /** The newest team the player was on. */
  teamName: string | null
  /** "3rd season · Guelph" */
  meta: string | null
  tagline: string | null
  /** Up to four big numbers for the strip (seasons, the career line, medals). */
  stats: CardImageStat[]
  medals: { gold: number; silver: number; bronze: number; titles: number }
  rookie: boolean
  champion: boolean
}

const RECORD_LABEL: Record<string, string> = { __w: 'Wins', __l: 'Losses', __t: 'Ties' }

function ordinal(n: number): string {
  const s = n % 10 === 1 && n % 100 !== 11 ? 'st' : n % 10 === 2 && n % 100 !== 12 ? 'nd' : n % 10 === 3 && n % 100 !== 13 ? 'rd' : 'th'
  return `${n}${s}`
}

/** Strips emoji and other pictographs, collapses spaces, trims to `max` characters. */
export function plainText(s: string | null | undefined, max: number): string | null {
  if (!s) return null
  const t = s.replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}\u{1F3FB}-\u{1F3FF}]/gu, '').replace(/\s+/g, ' ').trim()
  if (!t) return null
  return t.length > max ? t.slice(0, max - 1).trimEnd() + '…' : t
}

export function cardImageModel(card: PlayerCardData): CardImageModel {
  const { bio, career, medals } = card
  const name = plainText(bio.name, 40) ?? 'Player'
  const number = bio.jerseyNumber ? plainText(bio.jerseyNumber, 4) : null
  const position = plainText(bio.position, 24)
  const numberLine = [number ? `#${number}` : null, position].filter(Boolean).join(' · ') || null
  const metaBits = [
    bio.yearsPlaying != null && bio.yearsPlaying > 0 ? `${ordinal(bio.yearsPlaying)} season` : null,
    plainText(bio.hometown, 28),
  ].filter(Boolean)

  const stats: CardImageStat[] = []
  if (career.seasonCount > 0) stats.push({ label: career.seasonCount === 1 ? 'Season' : 'Seasons', value: String(career.seasonCount) })
  // The career line from the player's main sport (the one with the most seasons).
  const table = [...career.tables].sort((a, b) => b.rows.length - a.rows.length)[0]
  if (table) {
    for (const c of table.columns) {
      if (stats.length >= 3) break
      const v = table.totals[c.key]
      if (typeof v !== 'number' || !Number.isFinite(v)) continue
      if (table.recordColumns) {
        if (c.key === '__t' && v === 0) continue
        stats.push({ label: RECORD_LABEL[c.key] ?? c.label, value: String(Math.round(v)) })
      } else {
        stats.push({ label: c.label, value: String(Math.round(v)) })
      }
    }
  }
  const medalTotal = medals.gold + medals.silver + medals.bronze + medals.tier_champion
  if (medalTotal > 0) stats.push({ label: medalTotal === 1 ? 'Medal' : 'Medals', value: String(medalTotal) })

  return {
    name,
    initial: name.charAt(0).toUpperCase(),
    numberLine,
    teamName: plainText(bio.teamName, 32),
    meta: metaBits.length > 0 ? metaBits.join(' · ') : null,
    tagline: plainText(bio.tagline, 120),
    stats: stats.slice(0, 4),
    medals: { gold: medals.gold, silver: medals.silver, bronze: medals.bronze, titles: medals.tier_champion },
    rookie: career.seasonCount <= 1,
    champion: career.reigningChampion === true,
  }
}

/**
 * Where to cut a photo to fill the card's photo box. Side to side it's
 * centred; top to bottom a little above centre (40% of the spare height
 * above). That's close to how the card shows the photo on the site (centred),
 * so the player sees the picture they chose. Tried and dropped: sharp's
 * "most interesting area" (kept a chin and mouth) and keeping the very top
 * (a close-up selfie lost the face under the name).
 */
export function photoCrop(srcW: number, srcH: number, outW: number, outH: number): { left: number; top: number; width: number; height: number } {
  const want = outW / outH
  if (srcW / srcH > want) {
    const width = Math.max(1, Math.min(srcW, Math.round(srcH * want)))
    return { left: Math.floor((srcW - width) / 2), top: 0, width, height: srcH }
  }
  const height = Math.max(1, Math.min(srcH, Math.round(srcW / want)))
  return { left: 0, top: Math.floor((srcH - height) * 0.4), width: srcW, height }
}
