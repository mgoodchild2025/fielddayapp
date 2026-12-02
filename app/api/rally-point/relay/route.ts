/**
 * Rally Point online play's backup route (lib/rally-relay.ts): for devices that can't reach the realtime server directly.
 *   GET  ?room=ABCD&id=<client id>   → a stream (server-sent events) of the room's messages
 *   POST { room, id, msgs: [...] }  → this player's messages, to the room
 * Rooms are as public as the Supabase rooms they bridge to: anyone with the code. Messages are size- and rate-limited.
 */
import { NextRequest, NextResponse } from 'next/server'
import { joinRoom, leaveRoom, postToRoom } from '@/lib/rally-relay'
import { isClientId, isRoomCode, makeBudget } from '@/lib/rally-relay-core'

export const dynamic = 'force-dynamic'
const budget = makeBudget(80, 1000) // a host sends ~12 snapshots a second plus touches and chat

export function GET(req: NextRequest) {
  const room = req.nextUrl.searchParams.get('room'), id = req.nextUrl.searchParams.get('id')
  if (!isRoomCode(room) || !isClientId(id)) return NextResponse.json({ error: 'Bad room' }, { status: 400 })
  const enc = new TextEncoder()
  let ping: ReturnType<typeof setInterval> | undefined
  let client: { id: string; send: (d: string) => void } | null = null
  const stop = () => { if (ping) clearInterval(ping); if (client) leaveRoom(room, client); client = null }
  const stream = new ReadableStream<Uint8Array>({
    start(ctrl) {
      const write = (s: string) => { try { ctrl.enqueue(enc.encode(s)) } catch { stop() } }
      client = { id, send: (d) => write(`data: ${d}\n\n`) }
      write('retry: 2000\n: open\n\n')
      joinRoom(room, client)
      ping = setInterval(() => write(': ping\n\n'), 15_000) // keeps proxies from closing a quiet stream
      req.signal.addEventListener('abort', () => { stop(); try { ctrl.close() } catch {} })
    },
    cancel() { stop() },
  })
  return new Response(stream, { headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no', 'Content-Encoding': 'none' } })
}

export async function POST(req: NextRequest) {
  const b = (await req.json().catch(() => null)) as { room?: unknown; id?: unknown; msgs?: unknown[] } | null
  if (!b || !isRoomCode(b.room) || !isClientId(b.id)) return NextResponse.json({ error: 'Bad request' }, { status: 400 })
  const n = Array.isArray(b.msgs) ? Math.min(b.msgs.length, 24) : 0
  if (!n) return NextResponse.json({ ok: true, n: 0 })
  if (!budget(b.id, n)) return NextResponse.json({ error: 'Too many messages' }, { status: 429 })
  return NextResponse.json({ ok: true, n: postToRoom(b.room, b.id, b) })
}
