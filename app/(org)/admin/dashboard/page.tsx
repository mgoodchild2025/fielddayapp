import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { getCurrentOrg } from '@/lib/tenant'
import { createServerClient } from '@/lib/supabase/server'
import { createServiceRoleClient } from '@/lib/supabase/service'
import Link from 'next/link'
import { CalendarDays, Timer } from 'lucide-react'
import { InlineIcon } from '@/components/ui/inline-icon'
import { OnboardingChecklist } from '@/components/admin/onboarding-checklist'
import { ExhibitionBadge } from '@/components/schedule/game-kind-badge'
import { netRevenueSince, type RevenuePaymentRow } from '@/lib/payment-ledger'
import { getOrgBrandingCached } from '@/lib/org-cache'
import { parseLocalToUtc } from '@/lib/format-time'
import type { Metadata } from 'next'
import { formatDollars } from '@/lib/money'
import { requireOrgMember } from '@/lib/auth'

export const metadata: Metadata = { title: 'Admin' }

export default async function AdminDashboardPage() {
  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  await requireOrgMember(org, ['org_admin', 'league_admin'])
  const supabase = await createServerClient()
  // Service role client for queries that require bypassing RLS (org_members,
  // subscriptions, payments — tables where RLS requires app.current_org_id to
  // be set in the Postgres session, which the session client does not provide).
  const db = createServiceRoleClient()

  // League admins don't have access to the dashboard — send them to events
  const { data: { user } } = await supabase.auth.getUser()
  if (user) {

    const { data: m } = await db.from('org_members').select('role').eq('organization_id', org.id).eq('user_id', user.id).single()
    if (m?.role === 'league_admin') redirect('/admin/events')
  }

  // Upcoming events window: start of TODAY (org time) → 7 days out. From
  // "now" a game dropped off "Today" the minute it started — exactly when the
  // organizer is looking for it.
  const nowMs = Date.now()
  const DAY = 24 * 60 * 60 * 1000
  const now7d = new Date(nowMs + 7 * DAY)
  const revenueSince = new Date(nowMs - 30 * DAY).toISOString()
  const orgTz = (await getOrgBrandingCached(org.id))?.timezone ?? 'America/Toronto'
  const todayKey = new Intl.DateTimeFormat('en-CA', { timeZone: orgTz }).format(new Date(nowMs))
  const tomorrowKey = new Date(Date.parse(`${todayKey}T12:00:00Z`) + DAY).toISOString().slice(0, 10)
  const todayStart = parseLocalToUtc(todayKey, '00:00', orgTz)
  const todayEnd = parseLocalToUtc(tomorrowKey, '00:00', orgTz)

  // Started early, read only for the onboarding checklist's payments step.
  const paySettingsPromise = Promise.resolve(
    db.from('org_payment_settings').select('stripe_secret_key, registration_payment_mode').eq('organization_id', org.id).maybeSingle()
  )
  paySettingsPromise.catch(() => {})

  const [
    { count: leagueCount },
    { count: memberCount },
    { data: recentPayments },
    { data: activeLeagues },
    { data: branding },
    { data: upcomingGames },
    { data: upcomingSessions },
    { data: pendingScoreRows },
    { data: pendingMediaRows },
    { data: owedPaymentRows },
    { data: unsignedWaiverRows },
    { data: activeOrgWaiver },
    { data: revenueRows },
    { count: activeLeagueCount },
    { data: tonightGames },
    { data: tonightSessions },
  ] = await Promise.all([

    db.from('leagues').select('*', { count: 'exact', head: true }).eq('organization_id', org.id).is('deleted_at', null).neq('status', 'archived'),

    db.from('org_members').select('*', { count: 'exact', head: true }).eq('organization_id', org.id).eq('status', 'active'),

    db.from('payments').select('amount_cents, currency, status, created_at, user_id, payer:profiles!payments_user_id_fkey(full_name), registration:registrations!payments_registration_id_fkey(guest_name)').eq('organization_id', org.id).order('created_at', { ascending: false }).limit(5),

    db.from('leagues').select('id, name, slug, status').eq('organization_id', org.id).is('deleted_at', null).in('status', ['registration_open', 'active']).limit(5),

    db.from('org_branding').select('logo_url, onboarding_dismissed_at, website_configured_at, timezone').eq('organization_id', org.id).maybeSingle(),
    // Games in the next 7 days

    db.from('games')
      .select('id, scheduled_at, court, status, is_exhibition, home_team:teams!games_home_team_id_fkey(name), away_team:teams!games_away_team_id_fkey(name), league:leagues!games_league_id_fkey(id, name, game_start_time, game_end_time)')
      .eq('organization_id', org.id)
      .eq('status', 'scheduled')
      .gte('scheduled_at', todayStart)
      .lte('scheduled_at', now7d.toISOString())
      .order('scheduled_at', { ascending: true })
      .limit(20),
    // Sessions in the next 7 days

    db.from('event_sessions')
      .select('id, scheduled_at, duration_minutes, capacity, league:leagues!event_sessions_league_id_fkey(id, name, game_start_time, game_end_time)')
      .eq('organization_id', org.id)
      .eq('status', 'open')
      .gte('scheduled_at', todayStart)
      .lte('scheduled_at', now7d.toISOString())
      .order('scheduled_at', { ascending: true })
      .limit(10),

    // ── Action center: what needs an admin today ─────────────────────────────
    // Scores a captain submitted that the other captain hasn't confirmed.
    db.from('game_results')
      .select('id, game:games!game_results_game_id_fkey!inner(organization_id, league_id, league:leagues!games_league_id_fkey(name))')
      .eq('organization_id', org.id)
      .eq('status', 'pending'),

    // Uploaded photos/videos awaiting approval.
    db.from('event_media')
      .select('id, league_id, league:leagues!event_media_league_id_fkey(name)')
      .eq('organization_id', org.id)
      .eq('status', 'pending'),

    // Offline payments still owed (registration- or team-linked; the same
    // liveness rules the ledger uses are approximated by requiring linkage).
    db.from('payments')
      .select('id, registration_id, team_id, payment_type')
      .eq('organization_id', org.id)
      .eq('status', 'pending')
      .in('payment_method', ['cash', 'etransfer', 'cheque', 'other']),

    // Active registrations missing a waiver signature (only shown when the
    // org actually has an active waiver).
    db.from('registrations')
      .select('id, league_id, league:leagues!registrations_league_id_fkey!inner(status, name)')
      .eq('organization_id', org.id)
      .eq('status', 'active')
      .is('waiver_signature_id', null)
      .in('leagues.status', ['registration_open', 'active']),

    db.from('waivers').select('id').eq('organization_id', org.id).eq('is_active', true).limit(1).maybeSingle(),

    // Payments paid, created or refunded in the last 30 days (netRevenueSince sorts out which count).
    db.from('payments')
      .select('amount_cents, refunded_cents, refunded_at, paid_at, created_at, payment_type, league_id, team_id, registration_id')
      .eq('organization_id', org.id)
      .in('status', ['paid', 'manual', 'refunded'])
      .or(`paid_at.gte.${revenueSince},created_at.gte.${revenueSince},refunded_at.gte.${revenueSince}`),

    // The "Active" stat counts what the Active Events list shows (open + active).
    db.from('leagues').select('*', { count: 'exact', head: true }).eq('organization_id', org.id).is('deleted_at', null).in('status', ['registration_open', 'active']),

    // ── Tonight: today's games + sessions (org time), for the game-night card.
    db.from('games')
      .select('id, scheduled_at, league_id, league:leagues!games_league_id_fkey(id, name), game_results(home_score, status)')
      .eq('organization_id', org.id)
      .not('status', 'in', '(cancelled,postponed)')
      .gte('scheduled_at', todayStart)
      .lt('scheduled_at', todayEnd),
    db.from('event_sessions')
      .select('id, league_id, league:leagues!event_sessions_league_id_fkey(id, name)')
      .eq('organization_id', org.id)
      .neq('status', 'cancelled')
      .gte('scheduled_at', todayStart)
      .lt('scheduled_at', todayEnd),
  ])

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const tz: string = (branding as any)?.timezone ?? 'America/Toronto'
  const localDate = (iso: string) =>
    new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date(iso))
  const timeStr = (iso: string) =>
    new Intl.DateTimeFormat('en-CA', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: tz })
      .format(new Date(iso))

  // Format HH:MM:SS time as "7:00 PM"
  const fmtLeagueTime = (t: string) => {
    const [h, m] = t.split(':').map(Number)
    const period = h >= 12 ? 'PM' : 'AM'
    const hr = h % 12 || 12
    return `${hr}${m ? `:${String(m).padStart(2, '0')}` : ''} ${period}`
  }
  const leagueTimeRange = (league: { game_start_time?: string | null; game_end_time?: string | null } | null) => {
    if (!league) return ''
    const s = league.game_start_time
    const e = league.game_end_time
    if (s && e) return ` · ${fmtLeagueTime(s)} – ${fmtLeagueTime(e)}`
    if (s) return ` · from ${fmtLeagueTime(s)}`
    if (e) return ` · until ${fmtLeagueTime(e)}`
    return ''
  }

  // Merge + group by local date
  type UpcomingItem = { id: string; scheduled_at: string; localDate: string; type: 'game' | 'session'; label: string; sub: string; leagueId: string; isExhibition?: boolean }

  const upcomingItems: UpcomingItem[] = [
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ...(upcomingGames ?? []).map((g: any) => {
      const home = Array.isArray(g.home_team) ? g.home_team[0] : g.home_team
      const away = Array.isArray(g.away_team) ? g.away_team[0] : g.away_team
      const league = Array.isArray(g.league) ? g.league[0] : g.league
      return {
        id: g.id, scheduled_at: g.scheduled_at, localDate: localDate(g.scheduled_at),
        type: 'game' as const,
        label: `${home?.name ?? 'TBD'} vs ${away?.name ?? 'TBD'}`,
        sub: `${timeStr(g.scheduled_at)}${g.court ? ` · ${g.court}` : ''}${leagueTimeRange(league)} · ${league?.name ?? ''}`,
        leagueId: league?.id ?? '',
        isExhibition: !!g.is_exhibition,
      }
    }),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ...(upcomingSessions ?? []).map((s: any) => {
      const league = Array.isArray(s.league) ? s.league[0] : s.league
      return {
        id: s.id, scheduled_at: s.scheduled_at, localDate: localDate(s.scheduled_at),
        type: 'session' as const,
        label: 'Pickup Session',
        sub: `${timeStr(s.scheduled_at)}${s.capacity ? ` · ${s.capacity} spots` : ''}${leagueTimeRange(league)} · ${league?.name ?? ''}`,
        leagueId: league?.id ?? '',
      }
    }),
  ].sort((a, b) => new Date(a.scheduled_at).getTime() - new Date(b.scheduled_at).getTime())

  // Group by localDate, cap at 5 distinct dates
  const upcomingByDate = new Map<string, UpcomingItem[]>()
  for (const item of upcomingItems) {
    if (!upcomingByDate.has(item.localDate)) upcomingByDate.set(item.localDate, [])
    upcomingByDate.get(item.localDate)!.push(item)
  }
  const upcomingDates = [...upcomingByDate.keys()].slice(0, 5)

  const todayLocalStr = localDate(new Date().toISOString())

  // Last 30 days, by the same rules as Finances (refunds net out, team fees once).
  const totalRevenue = netRevenueSince((revenueRows ?? []) as RevenuePaymentRow[], revenueSince)

  // Onboarding checklist — compute completion and visibility
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const b = branding as any
  const checklistDismissed = !!b?.onboarding_dismissed_at
  const { data: paySettings } = await paySettingsPromise.catch(() => ({ data: null }))
  const checklistData = {
    logoSet:           !!b?.logo_url,
    websiteConfigured: !!b?.website_configured_at,
    eventCreated:      (leagueCount ?? 0) > 0,
    // Stripe connected, or an explicit choice of offline payments.
    paymentsSet:       !!paySettings?.stripe_secret_key || !!paySettings?.registration_payment_mode,
    timezone:          (b?.timezone as string | null) ?? 'America/Toronto',
  }
  const allChecklistDone = checklistData.logoSet && checklistData.websiteConfigured && checklistData.eventCreated && checklistData.paymentsSet
  const showChecklist = !checklistDismissed && !allChecklistDone

  const stats = [
    { label: 'Open & active events', shortLabel: 'Active', value: activeLeagueCount ?? 0, href: '/admin/events' },
    { label: 'Members', shortLabel: 'Members', value: memberCount ?? 0, href: '/admin/players' },
    { label: 'Revenue · 30 days', shortLabel: 'Revenue 30d', value: `$${(totalRevenue / 100).toFixed(0)}`, href: '/admin/payments' },
  ]

  // ── Action center rollup ────────────────────────────────────────────────
  const pendingScores = pendingScoreRows ?? []
  const pendingMedia = pendingMediaRows ?? []
  const owedPayments = (owedPaymentRows ?? []).filter((p) => p.registration_id || (p.payment_type === 'team' && p.team_id))
  const unsignedWaivers = activeOrgWaiver ? (unsignedWaiverRows ?? []) : []
  // Deep link: one event → that event's screen; several → the events list.
  const oneLeague = (ids: (string | null | undefined)[]) => {
    const set = new Set(ids.filter(Boolean))
    return set.size === 1 ? [...set][0] as string : null
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const scoreLeague = oneLeague(pendingScores.map((r: any) => (Array.isArray(r.game) ? r.game[0] : r.game)?.league_id))
  const mediaLeague = oneLeague(pendingMedia.map((m) => m.league_id))
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const waiverLeague = oneLeague(unsignedWaivers.map((r: any) => r.league_id))
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const leagueNamesOf = (rows: any[], pick: (r: any) => any) => {
    const names = new Set<string>()
    for (const r of rows) {
      const l = pick(r)
      const league = Array.isArray(l) ? l[0] : l
      if (league?.name) names.add(league.name)
    }
    return [...names]
  }
  const actionItems = [
    {
      count: pendingScores.length,
      label: 'score' + (pendingScores.length !== 1 ? 's' : '') + ' awaiting confirmation',
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      detail: leagueNamesOf(pendingScores, (r: any) => (Array.isArray(r.game) ? r.game[0] : r.game)?.league),
      href: scoreLeague ? `/admin/events/${scoreLeague}/schedule?filter=pending` : '/admin/events',
    },
    {
      count: pendingMedia.length,
      label: 'photo' + (pendingMedia.length !== 1 ? 's' : '') + ' awaiting approval',
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      detail: leagueNamesOf(pendingMedia, (r: any) => r.league),
      href: mediaLeague ? `/admin/events/${mediaLeague}/media` : '/admin/events',
    },
    {
      count: owedPayments.length,
      label: 'offline payment' + (owedPayments.length !== 1 ? 's' : '') + ' still owed',
      detail: [],
      href: '/admin/payments?status=unpaid',
    },
    {
      count: unsignedWaivers.length,
      label: 'active registration' + (unsignedWaivers.length !== 1 ? 's' : '') + ' missing a waiver',
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      detail: leagueNamesOf(unsignedWaivers, (r: any) => r.league),
      href: waiverLeague ? `/admin/events/${waiverLeague}/registrations` : '/admin/events',
    },
  ].filter((a) => a.count > 0)

  // ── Tonight card ──────────────────────────────────────────────────────────
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const tGames = (tonightGames ?? []) as any[]
  const tonightEvents = new Map<string, string>()
  for (const r of [...tGames, ...((tonightSessions ?? []) as typeof tGames)]) {
    const l = Array.isArray(r.league) ? r.league[0] : r.league
    if (l?.id) tonightEvents.set(l.id, l.name)
  }
  const tonightUnscored = tGames.filter((g) => {
    const res = Array.isArray(g.game_results) ? g.game_results[0] : g.game_results
    return new Date(g.scheduled_at).getTime() <= nowMs && (!res || res.home_score === null)
  }).length
  const tonightSessionCount = (tonightSessions ?? []).length
  const onlyEvent = tonightEvents.size === 1 ? [...tonightEvents.keys()][0] : null

  return (
    <div>
      <h1 className="text-2xl font-bold mb-6">{org.name} — Dashboard</h1>

      {/* ── Tonight: game-night shortcuts, first thing on a game day ───────── */}
      {tonightEvents.size > 0 && (
        <div className="mb-6 rounded-xl border-2 border-brand-primary/30 bg-white p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-brand-ink">Today</p>
          <p className="mt-0.5 text-sm text-gray-700">
            {[
              tGames.length > 0 && `${tGames.length} game${tGames.length !== 1 ? 's' : ''}`,
              tonightSessionCount > 0 && `${tonightSessionCount} session${tonightSessionCount !== 1 ? 's' : ''}`,
            ].filter(Boolean).join(' · ')}
            {tonightUnscored > 0 && <span className="font-semibold text-orange-700"> · {tonightUnscored} need{tonightUnscored === 1 ? 's' : ''} a score</span>}
            <span className="text-gray-500"> · {[...tonightEvents.values()].slice(0, 2).join(', ')}{tonightEvents.size > 2 ? ` +${tonightEvents.size - 2}` : ''}</span>
          </p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <Link href="/admin/courtside" className="press flex items-center justify-center gap-1.5 min-h-12 rounded-lg bg-brand-primary text-on-brand text-base font-semibold">
              <InlineIcon icon={Timer} alone />Courtside
            </Link>
            <Link href={onlyEvent ? `/admin/events/${onlyEvent}/checkin` : '/admin/courtside'} className="press flex items-center justify-center gap-1.5 min-h-12 rounded-lg border text-base font-semibold text-gray-800 hover:bg-gray-50">
              ✓ Check-in
            </Link>
          </div>
        </div>
      )}

      {/* ── Action center: what needs you today ─────────────────────────────── */}
      <div className="mb-6 rounded-xl border bg-white overflow-hidden">
        <div className="px-4 py-2.5 border-b bg-gray-50 flex items-center justify-between">
          <p className="text-sm font-semibold text-gray-700">Needs your attention</p>
          {actionItems.length === 0 && <span className="text-xs font-medium text-green-700">All clear ✓</span>}
        </div>
        {actionItems.length === 0 ? (
          <p className="px-4 py-3 text-sm text-gray-500">No pending scores, approvals, payments, or waivers.</p>
        ) : (
          <ul className="divide-y divide-gray-50">
            {actionItems.map((a) => (
              <li key={a.label}>
                <a href={a.href} className="flex items-center gap-3 px-4 py-2.5 hover:bg-gray-50">
                  <span className="inline-flex items-center justify-center min-w-[1.75rem] h-7 px-1.5 rounded-full text-sm font-bold text-white" style={{ backgroundColor: 'var(--brand-primary)' }}>
                    {a.count}
                  </span>
                  <span className="flex-1 min-w-0">
                    <span className="block text-sm font-medium text-gray-800">{a.label}</span>
                    {a.detail.length > 0 && (
                      <span className="block text-xs text-gray-500 truncate">{a.detail.slice(0, 3).join(', ')}{a.detail.length > 3 ? ` +${a.detail.length - 3} more` : ''}</span>
                    )}
                  </span>
                  <span className="text-gray-300">→</span>
                </a>
              </li>
            ))}
          </ul>
        )}
      </div>

      {showChecklist && (
        <div className="mb-6">
          <OnboardingChecklist data={checklistData} />
        </div>
      )}

      <div className="grid grid-cols-3 gap-2 sm:gap-4 mb-6 sm:mb-8">
        {stats.map((s) => (
          <Link key={s.label} href={s.href} className="bg-white rounded-lg border p-3 sm:p-5 hover:shadow-sm transition-shadow">
            <p className="text-xs sm:text-sm text-gray-500 leading-tight">
              <span className="sm:hidden">{s.shortLabel}</span>
              <span className="hidden sm:inline">{s.label}</span>
            </p>
            <p className="text-xl sm:text-3xl font-bold mt-0.5 sm:mt-1 tabular-nums" style={{ fontFamily: 'var(--brand-heading-font)' }}>
              {s.value}
            </p>
          </Link>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white rounded-lg border p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-semibold">Active Events</h2>
            <Link href="/admin/events" className="text-sm hover:underline" style={{ color: 'var(--brand-primary-ink, var(--brand-primary))' }}>View all</Link>
          </div>
          <div className="space-y-2">
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            {(activeLeagues as any[])?.map((l: any) => (
              <Link key={l.id} href={`/admin/events/${l.id}`} className="flex items-center justify-between py-2 border-b last:border-0 hover:opacity-70">
                <span className="font-medium">{l.name}</span>
                <span className={`text-xs px-2 py-1 rounded-full font-medium ${l.status === 'registration_open' ? 'bg-green-100 text-green-700' : 'bg-blue-100 text-blue-700'}`}>
                  {l.status === 'registration_open' ? 'Open' : 'In Season'}
                </span>
              </Link>
            ))}
            {(!activeLeagues || activeLeagues.length === 0) && (
              <p className="text-sm text-gray-500 py-4 text-center">No active leagues</p>
            )}
          </div>
        </div>

        <div className="bg-white rounded-lg border p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-semibold">Recent Payments</h2>
            <Link href="/admin/payments" className="text-sm hover:underline" style={{ color: 'var(--brand-primary-ink, var(--brand-primary))' }}>View all</Link>
          </div>
          <div className="space-y-2">
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            {(recentPayments as any[])?.map((p: any) => {
              const payer = Array.isArray(p.payer) ? p.payer[0] : p.payer
              const reg = Array.isArray(p.registration) ? p.registration[0] : p.registration
              const payerName = payer?.full_name || reg?.guest_name || null
              return (
              <div key={p.created_at} className="flex items-center justify-between py-2 border-b last:border-0">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-gray-800 truncate">{payerName ?? 'Unknown'}</p>
                  <span className="text-xs text-gray-500">{new Date(p.created_at).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', timeZone: tz })}</span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${p.status === 'paid' ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>{p.status}</span>
                  <span className="font-semibold">{formatDollars(p.amount_cents)}</span>
                </div>
              </div>
              )
            })}
            {(!recentPayments || recentPayments.length === 0) && (
              <p className="text-sm text-gray-500 py-4 text-center">No payments yet</p>
            )}
          </div>
        </div>
      </div>

      {/* ── Upcoming schedule widget ────────────────────────────────────── */}
      <div className="mt-6 bg-white rounded-lg border">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-5 py-4 border-b">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <CalendarDays className="w-4 h-4 text-gray-500" />
            <h2 className="font-semibold">Upcoming Schedule</h2>
            <span className="text-xs text-gray-500">next 7 days</span>
            <a href="/admin/courtside" className="press inline-flex items-center min-h-9 text-xs font-semibold px-3 rounded-md bg-brand-primary text-on-brand">
              <InlineIcon icon={Timer} />Courtside
            </a>
          </div>
          <Link
            href="/admin/calendar"
            className="text-sm font-medium hover:underline flex items-center gap-1"
            style={{ color: 'var(--brand-primary-ink, var(--brand-primary))' }}
          >
            Full calendar →
          </Link>
        </div>

        {upcomingDates.length === 0 ? (
          <p className="text-sm text-gray-500 py-8 text-center">
            No games or sessions in the next 7 days.
          </p>
        ) : (
          <div className="divide-y">
            {upcomingDates.map((dateStr) => {
              const items = upcomingByDate.get(dateStr) ?? []
              const [y, m, d] = dateStr.split('-').map(Number)
              const isToday = dateStr === todayLocalStr
              const isTomorrow = dateStr === (() => {
                const t = new Date(); t.setDate(t.getDate() + 1)
                return localDate(t.toISOString())
              })()
              const dayLabel = isToday ? 'Today'
                : isTomorrow ? 'Tomorrow'
                : new Intl.DateTimeFormat('en-CA', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
                    .format(Date.UTC(y, m - 1, d))

              // Calendar link for this date
              const ym = `${y}-${String(m).padStart(2, '0')}`
              const calLink = `/admin/calendar?month=${ym}&day=${dateStr}`

              return (
                <div key={dateStr} className="px-5 py-3">
                  <div className="flex items-center gap-2 mb-2">
                    <Link href={calLink} className="text-xs font-semibold text-gray-500 uppercase tracking-wide hover:underline">
                      {dayLabel}
                    </Link>
                    <span className="text-xs text-gray-300">·</span>
                    <span className="text-xs text-gray-500">{items.length} event{items.length !== 1 ? 's' : ''}</span>
                  </div>
                  <div className="space-y-1.5">
                    {items.slice(0, 3).map((item) => (
                      <Link
                        key={item.id}
                        href={`/admin/events/${item.leagueId}/${item.type === 'session' ? 'sessions' : 'schedule'}`}
                        className="flex items-center gap-3 group"
                      >
                        <span className={`shrink-0 w-1 h-full min-h-[1.5rem] rounded-full ${item.type === 'session' ? 'bg-orange-400' : 'bg-[var(--brand-primary)]'}`} />
                        <div className="flex-1 min-w-0">
                          <p className="flex items-center gap-1.5 text-sm font-medium text-gray-900 leading-tight">
                            <span className="truncate group-hover:underline">{item.label}</span>
                            <ExhibitionBadge isExhibition={item.isExhibition} className="shrink-0" />
                          </p>
                          <p className="text-xs text-gray-500 truncate">{item.sub}</p>
                        </div>
                      </Link>
                    ))}
                    {items.length > 3 && (
                      <Link href={calLink} className="text-xs text-gray-500 hover:underline pl-4">
                        +{items.length - 3} more on this day →
                      </Link>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
