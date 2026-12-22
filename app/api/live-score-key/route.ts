import { NextResponse } from 'next/server'
import { liveScoreKey } from '@/lib/live-grant'

/** The public key screens check live scores against, and the server's clock (lib/live-board.ts). */
export const dynamic = 'force-dynamic'

export function GET() {
  const reply = liveScoreKey()
  if (!reply) return NextResponse.json({ error: 'unavailable' }, { status: 503 })
  return NextResponse.json(reply, { headers: { 'Cache-Control': 'no-store' } })
}
