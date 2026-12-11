/**
 * Rally Point online play's backup route: a room relay in this server's memory, bridged to the same Supabase Realtime
 * room the other players are in. A device that can't reach *.supabase.co opens a stream from us (GET
 * /api/rally-point/relay) and posts its messages to us (POST); we hand them to the others on the relay AND send them into
 * the Supabase room over our own connection, and everything said in the Supabase room comes back to the relay players.
 * So a relay player and a direct player can play each other. One relay per server instance (the site runs one).
 */
import { cleanBatch, RELAY_LIMITS } from './rally-relay-core'

type Client = { id: string; key: string; ip: string; send: (data: string) => void }
type Room = { clients: Map<string, Client>; ws: WebSocket | null; joined: boolean; ref: number; beat?: ReturnType<typeof setInterval>; closeTimer?: ReturnType<typeof setTimeout>; pending: string[] }

const G = globalThis as unknown as { __rallyRooms?: Map<string, Room>; __rallyIps?: Map<string, number> }
const rooms: Map<string, Room> = (G.__rallyRooms ??= new Map())
const perIp: Map<string, number> = (G.__rallyIps ??= new Map()) // open streams per address

/**
 * A relay player opens their stream. Refused ('full') when the server holds too many rooms, the room has too many
 * people, or this address has too many streams open; ('taken') when someone else already streams under this id
 * (the same player reconnecting brings the same key and takes their place back).
 */
export function joinRoom(code: string, client: Client): 'ok' | 'full' | 'taken' {
  let r = rooms.get(code)
  const old = r?.clients.get(client.id)
  if (old && old.key !== client.key) return 'taken'
  if (!r && rooms.size >= RELAY_LIMITS.rooms) return 'full'
  if (r && !old && r.clients.size >= RELAY_LIMITS.perRoom) return 'full'
  if ((perIp.get(client.ip) ?? 0) >= RELAY_LIMITS.perIp) return 'full'
  if (!r) { r = { clients: new Map(), ws: null, joined: false, ref: 0, pending: [] }; rooms.set(code, r) }
  if (r.closeTimer) { clearTimeout(r.closeTimer); r.closeTimer = undefined }
  if (old) dropClient(r, old)
  r.clients.set(client.id, client)
  perIp.set(client.ip, (perIp.get(client.ip) ?? 0) + 1)
  bridge(code, r)
  return 'ok'
}

function dropClient(r: Room, c: Client) {
  if (r.clients.get(c.id) !== c) return
  r.clients.delete(c.id)
  const n = (perIp.get(c.ip) ?? 1) - 1
  if (n > 0) perIp.set(c.ip, n); else perIp.delete(c.ip)
}

export function leaveRoom(code: string, client: Client) {
  const r = rooms.get(code); if (!r) return
  dropClient(r, client)
  if (!r.clients.size && !r.closeTimer) r.closeTimer = setTimeout(() => { // nobody left on the relay: let the room go
    if (r.clients.size) return
    if (r.beat) clearInterval(r.beat)
    const ws = r.ws; r.ws = null; r.joined = false
    if (ws) { ws.onclose = null; try { ws.close() } catch {} }
    rooms.delete(code)
  }, 30_000)
}

/** A relay player's batch: to the others here, and into the Supabase room. Returns how many were accepted. */
export function postToRoom(code: string, sender: string, key: string, body: unknown): number | null {
  const r = rooms.get(code), me = r?.clients.get(sender)
  if (!r || !me || me.key !== key) return null // only the player whose stream this is may post as them (and no rooms made by posts)
  const msgs = cleanBatch(body, sender)
  if (!msgs.length) return 0
  for (const m of msgs) {
    const data = JSON.stringify(m)
    for (const c of r.clients.values()) if (c.id !== sender) c.send(data)
    const frame = JSON.stringify({ topic: `realtime:rally-point-${code}`, event: 'broadcast', payload: { type: 'broadcast', event: 'm', payload: m }, ref: String(++r.ref), join_ref: '1' })
    if (r.ws && r.joined && r.ws.readyState === 1) r.ws.send(frame)
    else { r.pending.push(frame); if (r.pending.length > 60) r.pending.shift() }
  }
  return msgs.length
}

// our own connection to the room on Supabase Realtime (the same Phoenix protocol the game speaks)
function bridge(code: string, r: Room) {
  if (r.ws) return
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !key || typeof WebSocket === 'undefined') return // the relay still works between relay players
  const topic = `realtime:rally-point-${code}`, jwt = key.split('.').length === 3
  let ws: WebSocket
  try { ws = new WebSocket(`${url.replace(/^http/, 'ws').replace(/\/$/, '')}/realtime/v1/websocket?apikey=${encodeURIComponent(key)}&vsn=1.0.0`) } catch { return }
  r.ws = ws; r.joined = false
  ws.onopen = () => {
    ws.send(JSON.stringify({ topic, event: 'phx_join', payload: { config: { broadcast: { ack: false, self: false } }, ...(jwt ? { access_token: key } : {}) }, ref: String(++r.ref), join_ref: '1' }))
    if (r.beat) clearInterval(r.beat)
    r.beat = setInterval(() => { if (ws.readyState === 1) ws.send(JSON.stringify({ topic: 'phoenix', event: 'heartbeat', payload: {}, ref: String(++r.ref) })) }, 25_000)
  }
  ws.onmessage = (e) => {
    let m: { topic?: string; event?: string; payload?: { status?: string; payload?: { f?: unknown } } }
    try { m = JSON.parse(String(e.data)) } catch { return }
    if (m.topic !== topic) return
    if (m.event === 'phx_reply' && !r.joined && m.payload?.status === 'ok') { r.joined = true; for (const f of r.pending.splice(0)) ws.send(f); return }
    const msg = m.event === 'broadcast' ? m.payload?.payload : null
    if (!msg || typeof msg !== 'object') return
    const data = JSON.stringify(msg)
    for (const c of r.clients.values()) if (c.id !== msg.f) c.send(data)
  }
  ws.onclose = () => {
    if (r.ws !== ws) return
    r.ws = null; r.joined = false; if (r.beat) clearInterval(r.beat)
    if (r.clients.size) setTimeout(() => bridge(code, r), 2000) // relay players are still here: dial again
  }
  ws.onerror = () => { try { ws.close() } catch {} }
}
