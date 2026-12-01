/**
 * GET → { top: [{ rank, name, wins, losses, matches, me }], me: { rank, wins, losses, matches, shown } | null }
 * The Rally Point leaderboard: confirmed online records only (rally_point_records), names as "Sam L."
 * (leaderboardName), players who switched it off left out. Anyone may read it; `me` needs a sign-in.
 */
import { NextResponse } from 'next/server'
import { createServerClient } from '@/lib/supabase/server'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { leaderboardName, rankRows } from '@/lib/rally-point'

export const dynamic = 'force-dynamic'
const TOP = 50

export async function GET() {
  const supabase = await createServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  const db = createServiceRoleClient()
  const { data: hiddenRows } = await db.from('rally_point_players').select('user_id').eq('hide_from_leaderboard', true).limit(1000)
  const hidden = new Set((hiddenRows ?? []).map((r) => r.user_id))
  const notHidden = `(${[...hidden].join(',')})`
  let q = db.from('rally_point_records').select('user_id, wins, losses, matches').gt('matches', 0)
    .order('wins', { ascending: false }).order('losses', { ascending: true }).order('matches', { ascending: false }).limit(TOP)
  if (hidden.size) q = q.not('user_id', 'in', notHidden)
  const { data: rows, error } = await q
  if (error) return NextResponse.json({ error: 'Couldn’t load the leaderboard' }, { status: 500 })
  const ranked = rankRows(rows ?? [])
  const { data: profiles } = ranked.length
    ? await db.from('profiles').select('id, full_name').in('id', ranked.map((r) => r.user_id))
    : { data: [] as { id: string; full_name: string | null }[] }
  const nameOf = new Map((profiles ?? []).map((p) => [p.id, leaderboardName(p.full_name)]))
  const top = ranked.map((r) => ({ rank: r.rank, name: nameOf.get(r.user_id) ?? 'Player', wins: r.wins, losses: r.losses, matches: r.matches, me: r.user_id === user?.id }))

  let me = null
  if (user) {
    const shown = !hidden.has(user.id)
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
