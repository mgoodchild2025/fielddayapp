/**
 * POST {} → 204 — someone tapped Find a match: platform admins get a push (to the Fieldday app on their club site,
 * through the bell, `lib/notify.ts`) so one of them can go and play. At most one alert per LOOK_ALERT_GAP_MS
 * (lib/rally-stats.ts), whoever is looking, and none when the one looking is a platform admin themselves.
 * In-memory throttle: one app instance, like the relay.
 */
import { NextRequest, NextResponse } from 'next/server'
import { readJson } from '@/lib/rally-request'
import { createServerClient } from '@/lib/supabase/server'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { createRateLimiter, getClientIp } from '@/lib/rate-limit'
import { createNotifications } from '@/lib/notify'
import { lookAlertDue } from '@/lib/rally-stats'

export const dynamic = 'force-dynamic'
const perIp = createRateLimiter({ windowMs: 60_000, max: 6 })
let lastAlertAt: number | null = null

export async function POST(req: NextRequest) {
  const done = new NextResponse(null, { status: 204, headers: { 'Cache-Control': 'no-store' } })
  if (!(await readJson(req, 1_000)).ok) return done
  const site = req.headers.get('sec-fetch-site')
  if (site && site !== 'same-origin') return done
  if (perIp.check(getClientIp(req)).limited || !lookAlertDue(lastAlertAt)) return done
  try {
    const db = createServiceRoleClient()
    const { data: admins } = await db.from('profiles').select('id').eq('platform_role', 'platform_admin').limit(20)
    const ids = (admins ?? []).map((a) => a.id)
    if (ids.length === 0) return done
    const supabase = await createServerClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (user && ids.includes(user.id)) return done // you looking for a match doesn't page you
    // one org per admin: where their newest phone/browser subscription is, so the tap opens their own club site
    const { data: subs } = await db.from('push_subscriptions').select('user_id, organization_id, created_at')
      .in('user_id', ids).order('created_at', { ascending: false }).limit(100)
    const orgOf = new Map<string, string>()
    for (const s of subs ?? []) if (!orgOf.has(s.user_id)) orgOf.set(s.user_id, s.organization_id)
    if (orgOf.size === 0) return done
    lastAlertAt = Date.now()
    await createNotifications([...orgOf].map(([userId, orgId]) => ({
      organization_id: orgId, user_id: userId, type: 'rally_point_looking',
      title: 'Someone wants a KABOOM match',
      body: 'A player just tapped Find a match. Tap to play them online.',
      data: { href: '/rally-point#find', link_label: 'Play now' },
    })))
  } catch (err) {
    console.warn('[rally-point looking] alert failed:', err)
  }
  return done
}
