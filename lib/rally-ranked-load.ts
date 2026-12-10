import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'
import { rankedTier } from '@/lib/rally-point'

export type RankedRating = { rating: number; wins: number; losses: number; peak: number; games: number; tier: string }

/** A player's ranked rating (migration 223), or the starting one when they haven't played ranked yet. */
export async function loadRating(db: SupabaseClient<Database>, userId: string): Promise<RankedRating> {
  const { data } = await db.from('rally_point_ratings').select('rating, wins, losses, peak').eq('user_id', userId).maybeSingle()
  const r = data ?? { rating: 1000, wins: 0, losses: 0, peak: 1000 }
  const games = r.wins + r.losses
  return { ...r, games, tier: rankedTier(r.rating, games) }
}
