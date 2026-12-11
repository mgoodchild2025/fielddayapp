/**
 * POST { d, e, p?, s?, si?, b? } → 204 — one anonymous play count (lib/rally-stats.ts, migration 221).
 * d = the game's random device id, e = launch | match | online | practice, p = platform bucket, s = opened from a
 * home-screen icon, si = signed in to Fieldday, b = on the sand. Login-optional on purpose (most people play signed
 * out), so it's kept dull: validated, rate-limited, counters capped per device per day in SQL. Never a person.
 */
import { NextRequest, NextResponse } from 'next/server'
import { readJson } from '@/lib/rally-request'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { createRateLimiter, getClientIp } from '@/lib/rate-limit'
import { readStatEvent, statsDay } from '@/lib/rally-stats'

export const dynamic = 'force-dynamic'
const perIp = createRateLimiter({ windowMs: 60_000, max: 30 })

export async function POST(req: NextRequest) {
  const done = new NextResponse(null, { status: 204, headers: { 'Cache-Control': 'no-store' } })
  if (perIp.check(getClientIp(req)).limited) return done
  const parsed = await readJson(req, 2_000)
  if (!parsed.ok) return done
  const body = parsed.body
  const ev = readStatEvent(body)
  if (!ev) return done
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- migration 221's function isn't in the generated types yet
    const db = createServiceRoleClient() as any
    const { error } = await db.rpc('rally_point_log', {
      p_device: ev.device, p_day: statsDay(), p_platform: ev.platform,
      p_standalone: ev.standalone, p_signed_in: ev.signedIn, p_event: ev.event, p_beach: ev.beach,
    })
    if (error) console.warn('[rally-point stat] log failed:', error.message)
  } catch (err) {
    console.warn('[rally-point stat] log failed:', err)
  }
  return done
}
