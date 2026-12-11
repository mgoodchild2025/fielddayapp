/**
 * KABOOM free flight times (migration 225).
 *   GET ?venue=orb          → { top: [{ rank, name, ms, me }], me: { rank, ms } | null }  (best 20, names as "Sam L.")
 *   GET ?venue=orb&ghost=1  → { name, ms, ghost } for the fastest run (null when nobody has flown it)
 *   POST { venue, ms, ghost } → { best, ms }  — keeps the run if it beats your stored one (sign-in needed)
 * Players who took themselves off the leaderboard (rally_point_players.hide_from_leaderboard) aren't listed or raced.
 */
import { NextRequest, NextResponse } from 'next/server'
import { readJson } from '@/lib/rally-request'
import { createServerClient } from '@/lib/supabase/server'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { createRateLimiter } from '@/lib/rate-limit'
import { cleanGhost, flightMs, isFlightVenue, leaderboardName } from '@/lib/rally-point'

export const dynamic = 'force-dynamic'
const TOP = 20
const limiter = createRateLimiter({ windowMs: 60 * 60_000, max: 120 })
const NO_STORE = { 'Cache-Control': 'private, no-store' }

/** Which of these players took themselves off the leaderboard (asked for exactly the rows about to be shown). */
async function hiddenAmong(db: ReturnType<typeof createServiceRoleClient>, ids: string[]) {
  if (!ids.length) return new Set<string>()
  const { data } = await db.from('rally_point_players').select('user_id').eq('hide_from_leaderboard', true).in('user_id', ids)
  return new Set((data ?? []).map((r) => r.user_id))
}
async function namesOf(db: ReturnType<typeof createServiceRoleClient>, ids: string[]) {
  if (!ids.length) return new Map<string, string>()
  const { data } = await db.from('profiles').select('id, full_name').in('id', ids)
  return new Map((data ?? []).map((p) => [p.id, leaderboardName(p.full_name)]))
}

export async function GET(req: NextRequest) {
  const venue = req.nextUrl.searchParams.get('venue')
  if (!isFlightVenue(venue)) return NextResponse.json({ error: 'Bad request' }, { status: 400 })
  const supabase = await createServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  const db = createServiceRoleClient()
  if (req.nextUrl.searchParams.get('ghost')) {
    const { data: rows, error } = await db.from('rally_point_flight_times').select('user_id, ms, ghost').eq('venue', venue).order('ms').limit(25)
    if (error) return NextResponse.json({ error: 'Couldn’t load the ghost' }, { status: 500 })
    const hidden = await hiddenAmong(db, (rows ?? []).map((r) => r.user_id))
    const best = (rows ?? []).find((r) => !hidden.has(r.user_id))
    if (!best) return NextResponse.json(null, { headers: { 'Cache-Control': 'public, max-age=60' } })
    const name = (await namesOf(db, [best.user_id])).get(best.user_id) ?? 'Player'
    return NextResponse.json({ name, ms: best.ms, ghost: best.ghost, me: best.user_id === user?.id }, { headers: { 'Cache-Control': user ? 'private, no-store' : 'public, max-age=60' } })
  }
  const { data: rows, error } = await db.from('rally_point_flight_times').select('user_id, ms').eq('venue', venue).order('ms').limit(TOP + 60)
  if (error) return NextResponse.json({ error: 'Couldn’t load the leaderboard' }, { status: 500 })
  const hidden = await hiddenAmong(db, [...(rows ?? []).map((r) => r.user_id), ...(user ? [user.id] : [])])
  const list = (rows ?? []).filter((r) => !hidden.has(r.user_id)).slice(0, TOP)
  const names = await namesOf(db, list.map((r) => r.user_id))
  let prev = -1, rank = 0
  const top = list.map((r, i) => { if (r.ms > prev) { rank = i + 1; prev = r.ms } return { rank, name: names.get(r.user_id) ?? 'Player', ms: r.ms, me: r.user_id === user?.id } })
  let me = null
  if (user) {
    const { data: mine } = await db.from('rally_point_flight_times').select('ms').eq('user_id', user.id).eq('venue', venue).maybeSingle()
    if (mine) {
      let r = top.find((x) => x.me)?.rank ?? null
      if (r == null && !hidden.has(user.id)) {
        const { count } = await db.from('rally_point_flight_times').select('user_id', { count: 'exact', head: true }).eq('venue', venue).lt('ms', mine.ms)
        r = (count ?? 0) + 1
      }
      me = { rank: hidden.has(user.id) ? null : r, ms: mine.ms }
    }
  }
  return NextResponse.json({ top, me }, { headers: user ? NO_STORE : { 'Cache-Control': 'public, max-age=30' } })
}

export async function POST(req: NextRequest) {
  const parsed = await readJson(req, 300_000)
  if (!parsed.ok) return NextResponse.json({ error: 'Bad request' }, { status: parsed.status })
  const supabase = await createServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Sign in first' }, { status: 401 })
  if (limiter.check(user.id).limited) return NextResponse.json({ error: 'Too many runs' }, { status: 429 })
  const b = parsed.body as Record<string, unknown> | null
  const ms = flightMs(b?.ms)
  if (!b || !isFlightVenue(b.venue) || ms == null) return NextResponse.json({ error: 'Bad request' }, { status: 400 })
  const ghost = cleanGhost(b.ghost, ms)
  if (!ghost) return NextResponse.json({ error: 'Bad request' }, { status: 400 })
  const db = createServiceRoleClient()
  const { data: mine } = await db.from('rally_point_flight_times').select('ms').eq('user_id', user.id).eq('venue', b.venue).maybeSingle()
  if (mine && mine.ms <= ms) return NextResponse.json({ best: false, ms: mine.ms }, { headers: NO_STORE })
  // only ever replaced by a faster run, in the database itself (two runs posted together can't leave the slower one)
  const row = { ms, ghost, updated_at: new Date().toISOString() }
  let saved = false
  if (!mine) {
    const { error } = await db.from('rally_point_flight_times').insert({ user_id: user.id, venue: b.venue, ...row })
    if (!error) saved = true
    else if (error.code !== '23505') return NextResponse.json({ error: 'Couldn’t save the run' }, { status: 500 })
  }
  if (!saved) {
    const { data: upd, error } = await db.from('rally_point_flight_times').update(row).eq('user_id', user.id).eq('venue', b.venue).gt('ms', ms).select('ms')
    if (error) return NextResponse.json({ error: 'Couldn’t save the run' }, { status: 500 })
    if (!upd?.length) return NextResponse.json({ best: false, ms: mine?.ms ?? ms }, { headers: NO_STORE })
  }
  return NextResponse.json({ best: true, ms }, { headers: NO_STORE })
}
