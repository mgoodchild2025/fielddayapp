/**
 * Rally Point and your Fieldday account.
 *   GET  → { signedIn: false } or { signedIn: true, name, num, look, team, record, ranked, unconfirmed, onLeaderboard, medals, tutorialDone, practice }
 *          num = the jersey number on your newest Fieldday player card; medals = the ones you've won in Fieldday leagues (with the team's colour and logo id,
 *          for the championship banners); { signedIn: false, mfaPending: true } while a two-factor code is still owed;
 *          club = the rest of your club life for unlocks (lib/rally-club.ts: seasons, kudos, attendance streak, finished card, home club kit);
 *          signed out → { signedIn: false, why: 'none' | 'ended' } (no sign-in cookie at all, or one that's no longer accepted)
 *   PUT  { look?, team?, leaderboard?, tutorial?: true, practice? } → saves your Locker room player, Teams screen, leaderboard switch,
 *        that you finished Learn to play, and/or your Practice bests
 * The user comes from the session (two-factor gated, lib/supabase/server.ts); the tables are service-role only.
 */
import { NextRequest, NextResponse } from 'next/server'
import { readJson } from '@/lib/rally-request'
import { cookies, headers } from 'next/headers'
import { createServerClient, getUserBeforeMfa } from '@/lib/supabase/server'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { createRateLimiter } from '@/lib/rate-limit'
import { loadClubStats, orgIdForHost } from '@/lib/rally-club'
import { loadRating } from '@/lib/rally-ranked-load'
import { cleanCups, cleanLook, cleanPractice, cleanTeamSet, cleanTour } from '@/lib/rally-point'

/** `unconfirmed` counts your matches still waiting for the other team's score from the last WAITING_DAYS days only. */
const WAITING_DAYS = 7
import type { Json } from '@/types/database'

export const dynamic = 'force-dynamic'
const NO_STORE = { 'Cache-Control': 'private, no-store' }
const saveLimiter = createRateLimiter({ windowMs: 60_000, max: 30 })

export async function GET() {
  // what the browser sent, read BEFORE getUser: a refresh that fails deletes the session cookies from this request's store
  const sent = (await cookies()).getAll().map((c) => c.name)
  const supabase = await createServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    // signed in with a password but the two-factor code not entered yet: the game sends them to finish (never authorises anything)
    const waiting = !!(await getUserBeforeMfa(supabase))
    if (waiting) return NextResponse.json({ signedIn: false, mfaPending: true }, { headers: NO_STORE })
    // why not, in words the game can show: this browser sent no Fieldday sign-in at all ('none'), or sent one that
    // Supabase no longer accepts ('ended': signed out elsewhere, or expired). Only whether the cookie exists, never its value.
    const hadCookie = sent.some((n) => /^sb-.+-auth-token(\.\d+)?$/.test(n))
    return NextResponse.json({ signedIn: false, why: hadCookie ? 'ended' : 'none' }, { headers: NO_STORE })
  }
  const db = createServiceRoleClient()
  const hostOrg = await orgIdForHost(db, (await headers()).get('host')) // (not x-org-id: the proxy doesn't run here, so a browser could send it)
  const [player, record, pending, profile, bio, medals, club, ranked] = await Promise.all([
    db.from('rally_point_players').select('look, team, hide_from_leaderboard, tutorial_done_at, practice, tour, cups').eq('user_id', user.id).maybeSingle(),
    db.from('rally_point_records').select('matches, wins, losses, aces, kills, blocks, perfects').eq('user_id', user.id).maybeSingle(),
    db.from('rally_point_reports').select('match_id', { count: 'exact', head: true }).eq('user_id', user.id).eq('credited', false).gte('created_at', new Date(Date.now() - WAITING_DAYS * 864e5).toISOString()), // recent ones only: an old one won't be confirmed now
    db.from('profiles').select('full_name').eq('id', user.id).maybeSingle(),
    db.from('player_bios').select('jersey_number').eq('user_id', user.id).not('jersey_number', 'is', null).order('updated_at', { ascending: false }).limit(1),
    loadRealMedals(db, user.id),
    loadClubStats(db, user.id, hostOrg),
    loadRating(db, user.id).catch(() => null),
  ])
  return NextResponse.json({
    signedIn: true,
    name: profile.data?.full_name || user.email?.split('@')[0] || 'Player',
    num: cardNumber(bio.data?.[0]?.jersey_number),
    look: player.data?.look ?? null,
    team: player.data?.team ?? null,
    record: record.data ?? { matches: 0, wins: 0, losses: 0, aces: 0, kills: 0, blocks: 0, perfects: 0 },
    unconfirmed: pending.count ?? 0,
    ranked, // (KABOOM ranked play: rating, wins, losses, peak, games, tier)
    onLeaderboard: !player.data?.hide_from_leaderboard,
    medals,
    club,
    tutorialDone: !!player.data?.tutorial_done_at,
    practice: cleanPractice(player.data?.practice) ?? {},
    tour: cleanTour(player.data?.tour),
    cups: cleanCups(player.data?.cups) ?? [],
  }, { headers: NO_STORE })
}

// A card's number is free text; the game takes a whole number 0–99 or nothing.
function cardNumber(v: string | null | undefined): number | null {
  const t = (v ?? '').trim()
  return /^\d{1,2}$/.test(t) ? Number(t) : null
}

// Every medal you've been awarded in any Fieldday league (the snapshot names, never anyone else's details), newest first.
async function loadRealMedals(db: ReturnType<typeof createServiceRoleClient>, userId: string) {
  const { data: mine } = await db.from('medal_recipients').select('medal_id').eq('user_id', userId).limit(200)
  const ids = [...new Set((mine ?? []).map((r) => r.medal_id))]
  if (ids.length === 0) return []
  const { data } = await db.from('medals')
    .select('placement, label, league_name, team_name, team_id, awarded_at, organization_id')
    .in('id', ids).order('awarded_at', { ascending: false }).limit(60)
  const orgIds = [...new Set((data ?? []).map((m) => m.organization_id))]
  const teamIds = [...new Set((data ?? []).map((m) => m.team_id).filter((t): t is string => !!t))]
  const [{ data: orgs }, { data: teams }] = await Promise.all([
    orgIds.length ? db.from('organizations').select('id, name').in('id', orgIds) : Promise.resolve({ data: [] as { id: string; name: string }[] }),
    teamIds.length ? db.from('teams').select('id, color, logo_url').in('id', teamIds) : Promise.resolve({ data: [] as { id: string; color: string | null; logo_url: string | null }[] }),
  ])
  const orgName = new Map((orgs ?? []).map((o) => [o.id, o.name]))
  const teamOf = new Map((teams ?? []).map((t) => [t.id, t]))
  return (data ?? []).map((m) => {
    const t = m.team_id ? teamOf.get(m.team_id) : undefined // (a deleted team keeps its medal, without colour or logo)
    return {
      placement: m.placement, label: m.label, event: m.league_name, team: m.team_name,
      org: orgName.get(m.organization_id) ?? '', year: new Date(m.awarded_at).getUTCFullYear(),
      color: /^#[0-9a-f]{6}$/i.test(t?.color ?? '') ? t!.color : null, logo: t?.logo_url ? t.id : null,
    }
  })
}

export async function PUT(req: NextRequest) {
  const parsed = await readJson(req, 200_000)
  if (!parsed.ok) return NextResponse.json({ error: 'Bad request' }, { status: parsed.status })
  const supabase = await createServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Sign in first' }, { status: 401 })
  if (saveLimiter.check(user.id).limited) return NextResponse.json({ error: 'Too many saves' }, { status: 429 })
  const body = parsed.body
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Bad request' }, { status: 400 })
  const b = body as Record<string, unknown>
  const row: { user_id: string; updated_at: string; look?: Json; team?: Json; hide_from_leaderboard?: boolean; tutorial_done_at?: string; practice?: Json; tour?: Json; cups?: Json } = { user_id: user.id, updated_at: new Date().toISOString() }
  if ('look' in b) { const look = cleanLook(b.look); if (!look) return NextResponse.json({ error: 'Bad player' }, { status: 400 }); row.look = look as Json }
  if ('team' in b) { const team = cleanTeamSet(b.team); if (!team) return NextResponse.json({ error: 'Bad team' }, { status: 400 }); row.team = team as Json }
  if (typeof b.leaderboard === 'boolean') row.hide_from_leaderboard = !b.leaderboard
  if (b.tutorial === true) row.tutorial_done_at = row.updated_at
  if ('practice' in b) { const pr = cleanPractice(b.practice); if (!pr) return NextResponse.json({ error: 'Bad practice' }, { status: 400 }); row.practice = pr as Json }
  if ('tour' in b) { // null = no tournament on the go
    const t = b.tour === null ? null : cleanTour(b.tour); if (b.tour !== null && !t) return NextResponse.json({ error: 'Bad tournament' }, { status: 400 }); row.tour = t as Json
  }
  if ('cups' in b) { const c = cleanCups(b.cups); if (!c) return NextResponse.json({ error: 'Bad cups' }, { status: 400 }); row.cups = c as Json }
  if (!('look' in row) && !('team' in row) && !('hide_from_leaderboard' in row) && !('tutorial_done_at' in row) && !('practice' in row) && !('tour' in row) && !('cups' in row)) return NextResponse.json({ error: 'Nothing to save' }, { status: 400 })
  const { error } = await createServiceRoleClient().from('rally_point_players').upsert(row, { onConflict: 'user_id' })
  if (error) return NextResponse.json({ error: 'Couldn’t save' }, { status: 500 })
  return NextResponse.json({ ok: true }, { headers: NO_STORE })
}
