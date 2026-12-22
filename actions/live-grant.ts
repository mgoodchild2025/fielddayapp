'use server'

import { loadAttached } from '@/lib/scoreboard-attached'
import { isDeviceKey, issueLiveGrant } from '@/lib/live-grant'
import type { GrantReply } from '@/lib/live-board'

/**
 * Lets this device's scoreboard broadcast one game's live score. Same rule as
 * the board's own Save button: whoever may save this game's score.
 */
export async function getLiveGrant(input: { kind: 'game' | 'bracket'; id: string; key: string }): Promise<GrantReply | null> {
  if (!isDeviceKey(input?.key) || typeof input.id !== 'string') return null
  const attached = await loadAttached(input.kind === 'bracket' ? { match: input.id } : { game: input.id })
  if (!attached?.canSave || !attached.leagueId) return null
  return issueLiveGrant({ leagueId: attached.leagueId, gameId: attached.gameId, deviceKey: input.key })
}
