/**
 * GET → { top: [{ rank, name, wins, losses, matches, me }], me: { rank, wins, losses, matches, shown } | null }
 * The Rally Point leaderboard: confirmed online records only (rally_point_records), names as "Sam L."
 * (leaderboardName), players who switched it off left out. Anyone may read it; `me` needs a sign-in.
 * GET ?board=ranked → this month's ranked ladder (migrations 223/224): { season, top: [{ rank, name, rating, tier, wins, losses, me }], me }
 * — players past their placement matches who've played ranked this season, by rating; wins/losses are the season's.
 */
import { NextRequest, NextResponse } from 'next/server'
import { createServerClient } from '@/lib/supabase/server'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { leaderboardName, rankRows, rankedTier, seasonKey, PLACEMENT_GAMES } from '@/lib/rally-point'
import { loadRating } from '@/lib/rally-ranked-load'

export const dynamic = 'force-dynamic'
const TOP = 50

export async function GET(req: NextRequest) {
  const supabase = await createServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  const db = createServiceRoleClient()
  const { data: hiddenRows } = await db.from('rally_point_players').select('user_id').eq('hide_from_leaderboard', true).limit(1000)
  const hidden = new Set((hiddenRows ?? []).map((r) => r.user_id))
  const notHidden = `(${[...hidden].join(',')})`
  if (req.nextUrl.searchParams.get('board') === 'ranked') return rankedBoard(db, user?.id ?? null, hidden, notHidden)
  let q = db.from('rally_point_records').select('user_id, wins, losses, matches').gt('matches', 0)
    .order('wins', { ascending: false }).order('losses', { ascending: true }).order('matches', { ascending: false }).limit(TOP * 2)
  if (hidden.size) q = q.not('user_id', 'in', notHidden)
  const { data: rows, error } = await q
  if (error) return NextResponse.json({ error: 'Couldn’t load the leaderboard' }, { status: 500 })
  const off = await hiddenAmong(db, (rows ?? []).map((r) => r.user_id)) // (the set above is capped: check the shown rows themselves)
  const ranked = rankRows((rows ?? []).filter((r) => !off.has(r.user_id)).slice(0, TOP))
  const { data: profiles } = ranked.length
    ? await db.from('profiles').select('id, full_name').in('id', ranked.map((r) => r.user_id))
    : { data: [] as { id: string; full_name: string | null }[] }
  const nameOf = new Map((profiles ?? []).map((p) => [p.id, leaderboardName(p.full_name)]))
  const top = ranked.map((r) => ({ rank: r.rank, name: nameOf.get(r.user_id) ?? 'Player', wins: r.wins, losses: r.losses, matches: r.matches, me: r.user_id === user?.id }))

  let me = null
  if (user) {
    const shown = !(await hiddenAmong(db, [user.id])).has(user.id)
    const { data: mine } = await db.from('rally_point_records').select('wins, losses, matches').eq('user_id', user.id).maybeSingle()
    if (mine && mine.matches > 0) {
      let rank = top.find((r) => r.me)?.rank ?? null
      if (rank == null && shown) { // past the top 50: everyone on the board with a better record, plus one
        let better = db.from('rally_point_records').select('user_id', { count: 'exact', head: true }).gt('matches', 0)
          .or(`wins.gt.${mine.wins},and(wins.eq.${mine.wins},losses.lt.${mine.losses})`)
        if (hidden.size) better = better.not('user_id', 'in', notHidden)
        const { count } = await better
        rank = (count ?? 0) + 1
      }
      me = { rank: shown ? rank : null, wins: mine.wins, losses: mine.losses, matches: mine.matches, shown }
    } else me = { rank: null, wins: 0, losses: 0, matches: 0, shown }
  }
  return NextResponse.json({ top, me }, { headers: { 'Cache-Control': user ? 'private, no-store' : 'public, max-age=30' } })
}

/** Which of these players took themselves off the leaderboard (asked for exactly the rows about to be shown). */
async function hiddenAmong(db: ReturnType<typeof createServiceRoleClient>, ids: string[]) {
  if (!ids.length) return new Set<string>()
  const { data } = await db.from('rally_point_players').select('user_id').eq('hide_from_leaderboard', true).in('user_id', ids)
  return new Set((data ?? []).map((r) => r.user_id))
}

// The ranked ladder: by rating, then wins; only players past their placement matches (wins + losses >= PLACEMENT_GAMES).
// Ties on rating share a rank. Players who switched the leaderboard off are left out, as on the records board.
async function rankedBoard(db: ReturnType<typeof createServiceRoleClient>, userId: string | null, hidden: Set<string>, notHidden: string) {
  const season = seasonKey()
  const { data: raw, error } = await db.from('rally_point_ratings').select('user_id, rating, wins, losses, season_wins, season_losses')
    .eq('season', season).order('rating', { ascending: false }).order('season_wins', { ascending: false }).limit(400)
  if (error) return NextResponse.json({ error: 'Couldn’t load the leaderboard' }, { status: 500 })
  const eligible = (raw ?? []).filter((r) => r.wins + r.losses >= PLACEMENT_GAMES && r.season_wins + r.season_losses > 0 && !hidden.has(r.user_id)).slice(0, TOP * 2)
  const off = await hiddenAmong(db, eligible.map((r) => r.user_id))
  const placed = eligible.filter((r) => !off.has(r.user_id)).slice(0, TOP)
  const { data: profiles } = placed.length
    ? await db.from('profiles').select('id, full_name').in('id', placed.map((r) => r.user_id))
    : { data: [] as { id: string; full_name: string | null }[] }
  const nameOf = new Map((profiles ?? []).map((p) => [p.id, leaderboardName(p.full_name)]))
  let prev = Infinity, rank = 0
  const top = placed.map((r, i) => {
    if (r.rating < prev) { rank = i + 1; prev = r.rating }
    return { rank, name: nameOf.get(r.user_id) ?? 'Player', rating: r.rating, tier: rankedTier(r.rating, r.wins + r.losses), wins: r.season_wins, losses: r.season_losses, me: r.user_id === userId }
  })
  let me = null
  if (userId) {
    const mine = await loadRating(db, userId)
    const shown = !(await hiddenAmong(db, [userId])).has(userId)
    let myRank = top.find((r) => r.me)?.rank ?? null
    if (myRank == null && shown && mine.games >= PLACEMENT_GAMES && mine.seasonWins + mine.seasonLosses > 0) {
      let better = db.from('rally_point_ratings').select('user_id', { count: 'exact', head: true }).eq('season', season).gt('rating', mine.rating)
      if (hidden.size) better = better.not('user_id', 'in', notHidden)
      const { count } = await better
      myRank = (count ?? 0) + 1
    }
    me = { ...mine, rank: shown ? myRank : null, shown }
  }
  return NextResponse.json({ season, top, me }, { headers: { 'Cache-Control': userId ? 'private, no-store' : 'public, max-age=30' } })
}
