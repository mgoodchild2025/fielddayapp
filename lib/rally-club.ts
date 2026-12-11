/**
 * KABOOM club unlocks: what the game learns from your club (GET /api/rally-point/me → `club`).
 *
 * Medals already travel as `medals`. This adds the rest of a player's club life, as plain counts — the game decides
 * what they unlock (UNLOCKS in public/rally-point/index.html):
 *   seasons   — events you've played in, any club (an active registration)
 *   kudos     — kudos you've received; goodSport — how many of them were "Good sport"
 *   streak    — weeks in a row played at your home club right now (lib/attendance-streak.ts)
 *   cardDone  — your newest player card has a number, a position and a photo (lib/player-card-gaps.ts)
 *   clutch / hustle — how many of your kudos were "Clutch" / "Hustle"
 *   captain   — you've captained or coached a team (any club)
 *   scorekeeper — you've kept score for an event as a volunteer (any club)
 *   photos    — photos or videos you've shared that went up on an event (any club)
 *   teamGames / dropIns / years — at your home club: your teams' confirmed games, drop-in sessions played, and
 *               calendar years you've played there (the same counts as your milestones, lib/career.ts)
 *   home      — your home club's kit: the club you're on (the site you opened the game on, if you play there),
 *               else the one you last registered with. Its name, brand colours and whether it has a logo
 *               (drawn from /api/rally-point/logo/<orgId>). Only for players registered there.
 * Never throws: a failed read leaves that number at zero.
 */
import type { createServiceRoleClient } from '@/lib/supabase/service'
import { loadAttendanceStreak } from '@/lib/attendance-streak-load'
import { isCardDone } from '@/lib/player-card-gaps'
import { shortAppName } from '@/lib/app-icon'
import { getPlayerCareer } from '@/lib/career'

type Db = ReturnType<typeof createServiceRoleClient>

export interface ClubKit { org: string; name: string; short: string; j: string; s: string; t: string; logo: boolean }
export interface ClubStats {
  seasons: number; kudos: number; goodSport: number; clutch: number; hustle: number; streak: number; cardDone: boolean
  captain: boolean; scorekeeper: boolean; photos: number; teamGames: number; dropIns: number; years: number; home: ClubKit | null
}

export const EMPTY_CLUB: ClubStats = {
  seasons: 0, kudos: 0, goodSport: 0, clutch: 0, hustle: 0, streak: 0, cardDone: false,
  captain: false, scorekeeper: false, photos: 0, teamGames: 0, dropIns: 0, years: 0, home: null,
}

const HEX = /^#[0-9a-f]{6}$/i
const lum = (hex: string) => {
  const n = parseInt(hex.slice(1), 16), c = [n >> 16, (n >> 8) & 255, n & 255].map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4 })
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
}

/**
 * A jersey from the club's brand: the primary colour on the shirt, the secondary on the shorts (a dark navy when it's
 * missing or the same as the shirt), and a trim that stands out on the shirt (white on a dark shirt, near-black on a
 * light one). Null when the club has no usable primary colour.
 */
export function clubKitColours(primary: string | null | undefined, secondary: string | null | undefined): { j: string; s: string; t: string } | null {
  if (!primary || !HEX.test(primary)) return null
  const j = primary.toLowerCase()
  const s = secondary && HEX.test(secondary) && secondary.toLowerCase() !== j ? secondary.toLowerCase() : '#15171c'
  return { j, s, t: lum(j) > 0.45 ? '#15171c' : '#ffffff' }
}

/** The home club: the site the game was opened on, if the player is registered there; else the newest registration's club. */
export function pickHomeOrg(regOrgsNewestFirst: string[], hostOrgId: string | null): string | null {
  if (hostOrgId && regOrgsNewestFirst.includes(hostOrgId)) return hostOrgId
  return regOrgsNewestFirst[0] ?? null
}

/**
 * The org whose site the game was opened on, from the Host header. The proxy doesn't run for /api/rally-point (see
 * proxy.ts's matcher), so an x-org-id header here would be whatever the browser sent: never read it.
 */
export async function orgIdForHost(db: Db, host: string | null): Promise<string | null> {
  const h = (host ?? '').toLowerCase().split(':')[0]
  const platform = (process.env.NEXT_PUBLIC_PLATFORM_DOMAIN ?? 'fielddayapp.ca').toLowerCase()
  if (!h || h === platform || h === 'www.' + platform || h === 'localhost') return null
  try {
    if (h.endsWith('.' + platform)) {
      const slug = h.slice(0, -platform.length - 1)
      if (!/^[a-z0-9-]{1,63}$/.test(slug)) return null
      const { data } = await db.from('organizations').select('id').eq('slug', slug).neq('status', 'suspended').limit(1).maybeSingle()
      return data?.id ?? null
    }
    if (!/^[a-z0-9.-]{3,253}$/.test(h)) return null
    const alt = h.startsWith('www.') ? h.slice(4) : 'www.' + h
    const { data } = await db.from('org_branding').select('organization_id').in('custom_domain', [h, alt]).limit(1).maybeSingle()
    return data?.organization_id ?? null
  } catch { return null }
}

export async function loadClubStats(db: Db, userId: string, hostOrgId: string | null): Promise<ClubStats> {
  try {
    const kudosOf = (kind: string) => db.from('kudos').select('id', { count: 'exact', head: true }).eq('to_user_id', userId).eq('kind', kind)
    const [regs, kudos, good, bio, prof, clutch, hustle, lead, keeper, photos] = await Promise.all([
      db.from('registrations').select('league_id, organization_id, created_at').eq('user_id', userId).eq('status', 'active')
        .order('created_at', { ascending: false }).limit(500),
      db.from('kudos').select('id', { count: 'exact', head: true }).eq('to_user_id', userId),
      db.from('kudos').select('id', { count: 'exact', head: true }).eq('to_user_id', userId).eq('kind', 'good_sport'),
      db.from('player_bios').select('jersey_number, position, hero_photo_url').eq('user_id', userId).order('updated_at', { ascending: false }).limit(1),
      db.from('profiles').select('avatar_url').eq('id', userId).maybeSingle(),
      kudosOf('clutch'),
      kudosOf('hustle'),
      db.from('team_members').select('id').eq('user_id', userId).in('role', ['captain', 'coach']).limit(1),
      db.from('event_scorekeepers').select('id').eq('user_id', userId).eq('status', 'active').limit(1),
      db.from('event_media').select('id', { count: 'exact', head: true }).eq('uploaded_by', userId).eq('status', 'approved'),
    ])
    const rows = regs.data ?? []
    const seasons = new Set(rows.map((r) => r.league_id)).size
    const orgs = [...new Set(rows.map((r) => r.organization_id))]
    const b = bio.data?.[0]
    const cardDone = !!b && isCardDone({ jerseyNumber: b.jersey_number, position: b.position, photoUrl: b.hero_photo_url || prof.data?.avatar_url })
    const homeId = pickHomeOrg(orgs, hostOrgId)
    let home: ClubKit | null = null, streak = 0, teamGames = 0, dropIns = 0, years = 0
    if (homeId) {
      const career = await getPlayerCareer(db, homeId, userId).catch(() => null)
      teamGames = career?.milestoneStats?.games ?? 0; dropIns = career?.milestoneStats?.sessions ?? 0; years = career?.milestoneStats?.years ?? 0
      const [{ data: org }, { data: br }] = await Promise.all([
        db.from('organizations').select('name').eq('id', homeId).maybeSingle(),
        db.from('org_branding').select('primary_color, secondary_color, logo_url, timezone').eq('organization_id', homeId).maybeSingle(),
      ])
      const col = clubKitColours(br?.primary_color, br?.secondary_color)
      if (org?.name && col) home = { org: homeId, name: org.name.slice(0, 40), short: shortAppName(org.name).slice(0, 16), ...col, logo: !!br?.logo_url }
      const st = await loadAttendanceStreak(db, homeId, userId, br?.timezone || 'America/Toronto')
      streak = st?.weeks ?? 0
    }
    return {
      seasons, kudos: kudos.count ?? 0, goodSport: good.count ?? 0, clutch: clutch.count ?? 0, hustle: hustle.count ?? 0, streak, cardDone,
      captain: (lead.data?.length ?? 0) > 0, scorekeeper: (keeper.data?.length ?? 0) > 0, photos: photos.count ?? 0,
      teamGames, dropIns, years, home,
    }
  } catch {
    return EMPTY_CLUB
  }
}
