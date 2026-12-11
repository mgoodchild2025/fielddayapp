/**
 * Rally Point online play's backup route (pure checks; the relay itself is lib/rally-relay.ts). Some networks can't reach
 * the realtime server at *.supabase.co, but can always reach fielddayapp.ca — so a device that can't connect directly
 * gets the room's messages as a stream from us and sends them to us in small batches.
 */

/** A room: four letters (a friends' room) or MATCH (Find a match's queue). */
export const isRoomCode = (v: unknown): v is string => typeof v === 'string' && /^[A-Z]{4,5}$/.test(v)

/** A sender id: what the game makes with Math.random().toString(36) (letters and digits). */
export const isClientId = (v: unknown): v is string => typeof v === 'string' && /^[a-z0-9]{4,12}$/.test(v)

/** A relay player's private key (made in the page, never sent to the room): proves a post comes from the stream's owner. */
export const isClientKey = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(v)

/** How much one server will hold: rooms, people in a room, open streams from one address. */
export const RELAY_LIMITS = { rooms: 400, perRoom: 6, perIp: 6 } as const

const MSG_MAX = 12_000 // a match snapshot is a few kilobytes
const BATCH_MAX = 24

/** The messages in a posted batch: plain objects carrying the sender's own id, each under the size cap. */
export function cleanBatch(body: unknown, sender: string): Record<string, unknown>[] {
  const msgs = (body as { msgs?: unknown })?.msgs
  if (!Array.isArray(msgs)) return []
  const out: Record<string, unknown>[] = []
  for (const m of msgs.slice(0, BATCH_MAX)) {
    if (!m || typeof m !== 'object' || Array.isArray(m)) continue
    if ((m as { f?: unknown }).f !== sender) continue // you can only speak as yourself
    if (JSON.stringify(m).length > MSG_MAX) continue
    out.push(m as Record<string, unknown>)
  }
  return out
}

/** A simple per-sender budget: at most `max` messages in any `windowMs`. */
export function makeBudget(max: number, windowMs: number) {
  const seen = new Map<string, number[]>()
  return (key: string, n: number, now = Date.now()) => {
    const list = (seen.get(key) ?? []).filter((t) => now - t < windowMs)
    if (list.length + n > max) { seen.set(key, list); return false }
    for (let i = 0; i < n; i++) list.push(now)
    seen.set(key, list)
    if (seen.size > 5000) for (const [k, v] of seen) if (!v.some((t) => now - t < windowMs)) seen.delete(k)
    return true
  }
}
