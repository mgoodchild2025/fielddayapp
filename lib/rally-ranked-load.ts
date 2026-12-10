import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'
import { cleanSeasons, rankedTier, seasonKey, type RankedSeason } from '@/lib/rally-point'

export type RankedRating = {
  rating: number; wins: number; losses: number; peak: number; games: number; tier: string
  season: string; seasonWins: number; seasonLosses: number; seasonPeak: number; seasons: RankedSeason[]
}

/** A player's ranked rating (migrations 223/224), rolled into the current monthly season first; the starting one
 *  when they haven't played ranked yet. wins/losses/peak/games are all-time; season* are this month's. */
export async function loadRating(db: SupabaseClient<Database>, userId: string): Promise<RankedRating> {
  const { data } = await db.rpc('rally_point_season_roll', { p_user: userId })
  const r = data ?? { rating: 1000, wins: 0, losses: 0, peak: 1000, season: seasonKey(), season_wins: 0, season_losses: 0, season_peak: 1000, history: [] }
  const games = r.wins + r.losses
  return {
    rating: r.rating, wins: r.wins, losses: r.losses, peak: r.peak, games, tier: rankedTier(r.rating, games),
    season: r.season, seasonWins: r.season_wins, seasonLosses: r.season_losses, seasonPeak: r.season_peak, seasons: cleanSeasons(r.history),
  }
}
