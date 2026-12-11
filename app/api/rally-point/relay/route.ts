/**
 * Rally Point online play's backup route (lib/rally-relay.ts): for devices that can't reach the realtime server directly.
 *   GET  ?room=ABCD&id=<client id>&k=<key>   → a stream (server-sent events) of the room's messages
 *   POST { room, id, k, msgs: [...] }  → this player's messages, to the room
 * Rooms are as public as the Supabase rooms they bridge to: anyone with the code. But only the player holding a stream
 * may post as its id (k = a private key the page makes and never sends to the room), rooms exist only while someone
 * streams, and the server caps rooms, people per room and streams per address. Messages are size- and rate-limited.
 */
import { NextRequest, NextResponse } from 'next/server'
import { joinRoom, leaveRoom, postToRoom } from '@/lib/rally-relay'
import { isClientId, isClientKey, isRoomCode, makeBudget } from '@/lib/rally-relay-core'
import { getClientIp } from '@/lib/rate-limit'
import { readJson } from '@/lib/rally-request'

export const dynamic = 'force-dynamic'
const budget = makeBudget(80, 1000) // a host sends ~12 snapshots a second plus touches and chat
const ipBudget = makeBudget(200, 1000) // (and one address can't get round that with new ids)
const BACKLOG = 400 // messages queued for a stream that isn't reading: past this it's dropped (it reconnects)

export function GET(req: NextRequest) {
  const room = req.nextUrl.searchParams.get('room'), id = req.nextUrl.searchParams.get('id'), key = req.nextUrl.searchParams.get('k')
  if (!isRoomCode(room) || !isClientId(id) || !isClientKey(key)) return NextResponse.json({ error: 'Bad room' }, { status: 400 })
  const ip = getClientIp(req)
  const enc = new TextEncoder()
  let ping: ReturnType<typeof setInterval> | undefined
  let client: { id: string; key: string; ip: string; send: (d: string) => void } | null = null
  let refused: 'full' | 'taken' | null = null
  const stop = () => { if (ping) clearInterval(ping); if (client) leaveRoom(room, client); client = null }
  const stream = new ReadableStream<Uint8Array>({
    start(ctrl) {
      const write = (s: string) => {
        if ((ctrl.desiredSize ?? 0) < -BACKLOG) { stop(); try { ctrl.close() } catch {} return }
        try { ctrl.enqueue(enc.encode(s)) } catch { stop() }
      }
      const c = { id, key, ip, send: (d: string) => write(`data: ${d}\n\n`) }
      const joined = joinRoom(room, c)
      if (joined !== 'ok') { refused = joined; try { ctrl.close() } catch {} return }
      client = c
      write('retry: 2000\n: open\n\n')
      ping = setInterval(() => write(': ping\n\n'), 15_000) // keeps proxies from closing a quiet stream
      req.signal.addEventListener('abort', () => { stop(); try { ctrl.close() } catch {} })
    },
    cancel() { stop() },
  }, { highWaterMark: 1 })
  if (refused) return NextResponse.json({ error: refused === 'full' ? 'Relay busy' : 'Taken' }, { status: refused === 'full' ? 503 : 409 })
  return new Response(stream, { headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no', 'Content-Encoding': 'none' } })
}

export async function POST(req: NextRequest) {
  const parsed = await readJson(req, 320_000)
  if (!parsed.ok) return NextResponse.json({ error: 'Bad request' }, { status: parsed.status })
  const b = parsed.body as { room?: unknown; id?: unknown; k?: unknown; msgs?: unknown[] } | null
  if (!b || !isRoomCode(b.room) || !isClientId(b.id) || !isClientKey(b.k)) return NextResponse.json({ error: 'Bad request' }, { status: 400 })
  const n = Array.isArray(b.msgs) ? Math.min(b.msgs.length, 24) : 0
  if (!n) return NextResponse.json({ ok: true, n: 0 })
  if (!budget(`${b.room}:${b.id}`, n) || !ipBudget(getClientIp(req), n)) return NextResponse.json({ error: 'Too many messages' }, { status: 429 })
  const sent = postToRoom(b.room, b.id, b.k, b)
  if (sent == null) return NextResponse.json({ error: 'Open the stream first' }, { status: 403 })
  return NextResponse.json({ ok: true, n: sent })
}
