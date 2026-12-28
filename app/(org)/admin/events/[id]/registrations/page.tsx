import { headers } from 'next/headers'
import Link from 'next/link'
import { getCurrentOrg } from '@/lib/tenant'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { getAdminScope } from '@/lib/admin-scope'
import { ApproveRegistrationButton } from '@/components/registrations/approve-registration-button'
import { RegistrationsFilterBar, type RegistrationFilter } from '@/components/registrations/registrations-filter-bar'
import { RemoveRegistrationButton } from '@/components/registrations/remove-registration-button'
import { SendWaiverRemindersButton } from '@/components/registrations/send-waiver-reminders-button'
import { CopyWaiverLink } from '@/components/waivers/copy-waiver-link'
import { AdminAddRegistrant } from '@/components/registration/admin-add-registrant'
import { AdminInstallmentRow } from '@/components/payments/admin-installment-row'
import { EditPaymentForm } from '@/components/payments/edit-payment-form'
import { StatusChip } from '@/components/ui/status-chip'
import { TeamAvatar } from '@/components/ui/team-avatar'
import { getTeamPaymentInfo } from '@/lib/team-payments'
import type { InstallmentRow } from '@/components/payments/installment-schedule'
import type { Metadata } from 'next'
import { formatDollars } from '@/lib/money'
import { requireEventAdmin } from '@/lib/auth'
import { freeAgentFeeCents, isPayingFreeAgent } from '@/lib/free-agent'
import { pickLedgerPayment } from '@/lib/payment-ledger'
import { FreeAgentButton } from '@/components/registrations/free-agent-button'

export const metadata: Metadata = { title: 'Registrations' }

type PaymentEditStatus = 'paid' | 'pending' | 'refunded'
type PaymentEditMethod = 'cash' | 'etransfer' | 'cheque' | 'stripe' | 'card' | 'other'
const EDIT_METHODS = new Set(['cash', 'etransfer', 'cheque', 'stripe', 'card', 'other'])


// Phone card cells: the column header becomes an inline label ("Waiver ✓ Signed").
const LABELLED = 'max-sm:p-0 max-sm:flex max-sm:items-center max-sm:gap-1.5 max-sm:before:content-[attr(data-label)] max-sm:before:text-xs max-sm:before:text-gray-500'

export default async function RegistrationsPage({ params, searchParams }: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ q?: string; filter?: string }>
}) {
  const { id } = await params
  const sp = await searchParams
  const q = (sp.q ?? '').trim()
  const filter: RegistrationFilter = (['pending', 'unpaid', 'nowaiver', 'freeagents'] as const).includes(sp.filter as never) ? sp.filter as RegistrationFilter : 'all'
  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  await requireEventAdmin(org, { league: id })
  const db = createServiceRoleClient()
  const scope = await getAdminScope(org.id)
  const isOrgAdmin = scope.isOrgAdmin

  const [{ data: branding }, { data: league }, { data: activeWaiver }] = await Promise.all([
    db.from('org_branding').select('timezone').eq('organization_id', org.id).single(),

    db.from('leagues').select('name, slug, waiver_version_id, event_type, registration_mode, payment_mode, price_cents, free_agent_price_cents, currency').eq('id', id).eq('organization_id', org.id).single(),
    db.from('waivers').select('id').eq('organization_id', org.id).eq('is_active', true).maybeSingle(),
  ])
  const timezone = branding?.timezone ?? 'America/Toronto'
  const freeAgentFee = freeAgentFeeCents(league)

  // For session-based events (drop-in / pickup), offer a session picker on the
  // manual "Add registrant" form so the admin can place the person in a specific
  // session — or all sessions (a full pass).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const leagueAny = league as any
  const hasSessions = leagueAny?.event_type === 'drop_in' || leagueAny?.event_type === 'pickup'
  let sessionOptions: { id: string; label: string }[] = []
  if (hasSessions) {

    const { data: sessionRows } = await db
      .from('event_sessions')
      .select('id, scheduled_at, status')
      .eq('league_id', id)
      .eq('organization_id', org.id)
      .neq('status', 'cancelled')
      .order('scheduled_at', { ascending: true })
    sessionOptions = (sessionRows ?? []).map((s: { id: string; scheduled_at: string }) => ({
      id: s.id,
      label: new Date(s.scheduled_at).toLocaleString('en-CA', {
        month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: timezone,
      }),
    }))
  }
  const leagueSlug = (league as { slug?: string } | null)?.slug ?? ''
  const hasWaiverConfigured = !!(league as { waiver_version_id?: string | null } | null)?.waiver_version_id || !!activeWaiver


  const { data: registrations } = await db
    .from('registrations')
    .select(`
      id, status, created_at, user_id, waiver_signature_id, checked_in_at,
      registration_type, free_agent,
      user_profile:profiles!registrations_user_id_fkey(full_name, email),
      payments(status, amount_cents, refunded_cents, currency, payment_method, created_at)
    `)
    .eq('league_id', id)
    .eq('organization_id', org.id)
    .order('created_at', { ascending: false })

  const rows = registrations ?? []

  // Search + status filter (URL state — survives the refresh after a payment
  // is recorded). Counts are over the whole list.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const profileOf = (r: any) => (Array.isArray(r.user_profile) ? r.user_profile[0] : r.user_profile) as { full_name?: string; email?: string } | null
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const paymentsOf = (r: any) => ((Array.isArray(r.payments) ? r.payments : r.payments ? [r.payments] : []) as { status: string }[])
  const matches: Record<RegistrationFilter, (r: (typeof rows)[number]) => boolean> = {
    all: () => true,
    pending: (r) => r.status === 'pending',
    unpaid: (r) => (paymentsOf(r).some((p) => p.status === 'pending') || (isPayingFreeAgent(league, r) && paymentsOf(r).every((p) => p.status === 'failed'))) && !paymentsOf(r).some((p) => ['paid', 'manual'].includes(p.status)),
    nowaiver: (r) => r.status === 'active' && !r.waiver_signature_id,
    freeagents: (r) => isPayingFreeAgent(league, r),
  }
  const filterCounts = Object.fromEntries((Object.keys(matches) as RegistrationFilter[]).map((k) => [k, rows.filter(matches[k]).length])) as Record<RegistrationFilter, number>
  const needle = q.toLowerCase()
  const shownRows = rows.filter((r) => matches[filter](r) && (!needle
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    || [profileOf(r)?.full_name, profileOf(r)?.email, (r as any).guest_name, (r as any).guest_email].some((v) => v?.toLowerCase().includes(needle))))

  // Fetch session dates separately — only works after migration 095 has been applied.
  // Gracefully degrades: if session_id column doesn't exist yet, sessionMap is empty.
  const sessionMap = new Map<string, string>()
  try {

    const { data: sessionRows } = await db
      .from('registrations')
      .select('id, session_id, session:event_sessions(scheduled_at)')
      .in('id', rows.map((r: { id: string }) => r.id))
      .not('session_id', 'is', null)
    for (const r of (sessionRows ?? [])) {
      const s = Array.isArray(r.session) ? r.session[0] : r.session
      if (s?.scheduled_at) sessionMap.set(r.id, s.scheduled_at)
    }
  } catch {
    // migration not yet applied — session info simply won't show
  }
  // Guest registrants (manual adds with no account). Guarded so the page still
  // works before migration 161 adds the guest_* columns.
  const guestMap = new Map<string, { name: string | null; email: string | null }>()
  try {

    const { data: guestRows } = await db
      .from('registrations')
      .select('id, guest_name, guest_email')
      .eq('league_id', id)
      .is('user_id', null)
    for (const g of guestRows ?? []) {
      guestMap.set(g.id, { name: g.guest_name ?? null, email: g.guest_email ?? null })
    }
  } catch {
    // migration not yet applied — guests simply show no name
  }

  // ── Team column: which team is each registrant on? ────────────────────────
  // Every team event, regardless of who pays. A player can sit on more than one
  // team in an event (sub promoted to a roster, a split night), so keep a list.
  type TeamRef = { id: string; name: string; logoUrl: string | null; color: string | null }
  const teamsByUserId = new Map<string, TeamRef[]>()
  const teamById = new Map<string, TeamRef>()
  {
    const { data: leagueTeams } = await db
      .from('teams')
      .select('id, name, logo_url, color')
      .eq('league_id', id)
      .eq('organization_id', org.id)
      .eq('status', 'active')
    for (const t of (leagueTeams ?? []) as { id: string; name: string; logo_url: string | null; color: string | null }[]) {
      teamById.set(t.id, { id: t.id, name: t.name, logoUrl: t.logo_url ?? null, color: t.color ?? null })
    }
    if (teamById.size > 0) {
      const { data: memberRows } = await db
        .from('team_members')
        .select('user_id, team_id')
        .in('team_id', [...teamById.keys()])
        .eq('status', 'active')
      for (const m of (memberRows ?? []) as { user_id: string | null; team_id: string }[]) {
        const team = m.user_id ? teamById.get(m.team_id) : undefined
        if (!m.user_id || !team) continue
        const list = teamsByUserId.get(m.user_id) ?? []
        if (!list.some((t) => t.id === team.id)) list.push(team)
        teamsByUserId.set(m.user_id, list)
      }
    }
  }
  // Session events (drop-in / pickup) have no teams — don't hang an empty column.
  const showTeamColumn = teamById.size > 0

  // For per-team paid events the fee is paid by the team, not the individual —
  // so registrations have no per-player payment row. Resolve each player's team
  // payment status so the Payment column reflects reality instead of "free".
  const showTeamPayment = leagueAny?.payment_mode === 'per_team' && (leagueAny?.price_cents ?? 0) > 0
  type TeamPay = { teamName: string; status: string | null; amount_cents: number | null; currency: string | null }
  const teamPaymentByUserId = new Map<string, TeamPay>()
  if (showTeamPayment) {
    const teamIds = [...teamById.keys()]
    if (teamIds.length > 0) {
      const fees = await getTeamPaymentInfo(db, org.id, id, teamIds)
      for (const [userId, memberTeams] of teamsByUserId) {
        const team = memberTeams[0]
        const fee = fees.get(team.id)
        teamPaymentByUserId.set(userId, {
          teamName: team.name,
          status: fee?.state === 'paid' ? 'paid' : fee?.state === 'pending' ? 'pending' : null,
          amount_cents: fee?.amountCents ?? null,
          currency: fee?.currency ?? null,
        })
      }
    }
  }

  const unsignedCount = rows.filter((r: { status: string; waiver_signature_id: string | null }) => r.status === 'active' && !r.waiver_signature_id).length
  // Show reminders button whenever the org has ANY waiver configured (league-level or org-level active waiver)
  const hasWaiver = hasWaiverConfigured

  // Fetch payment plan enrollments for all registrations (for 💳 Plan badge)
  const regIds = rows.map((r: { id: string }) => r.id)
  const enrollmentsByRegId = new Map<string, InstallmentRow[]>()
  if (regIds.length > 0) {
    try {

      const { data: enrollmentRows } = await db
        .from('payment_plan_enrollments')
        .select(`
          registration_id,
          payment_plan_installments(
            id, installment_number, amount_cents, due_date, status,
            stripe_checkout_session_id
          )
        `)
        .in('registration_id', regIds)
        .in('status', ['active', 'completed'])
        .order('installment_number', { referencedTable: 'payment_plan_installments', ascending: true })

      for (const row of enrollmentRows ?? []) {
        const installments: InstallmentRow[] = (row.payment_plan_installments ?? []).map((i: {
          id: string; installment_number: number; amount_cents: number
          due_date: string; status: string; stripe_checkout_session_id?: string | null
        }) => ({
          id: i.id,
          installment_number: i.installment_number,
          amount_cents: i.amount_cents,
          due_date: i.due_date,
          status: i.status as 'pending' | 'paid' | 'failed',
          stripe_checkout_session_id: i.stripe_checkout_session_id,
        }))
        if (installments.length > 0) {
          enrollmentsByRegId.set(row.registration_id, installments)
        }
      }
    } catch {
      // Table may not yet exist — degrade gracefully
    }
  }

  // Build the public waiver signing URL from request headers
  const host = headersList.get('host') ?? ''
  const proto = headersList.get('x-forwarded-proto') ?? 'http'
  const waiverUrl = leagueSlug ? `${proto}://${host}/events/${leagueSlug}/waiver` : ''

  return (
    <div>
      <div className="flex items-center justify-between gap-3 mb-4">
        <p className="text-sm text-gray-500">
          {rows.length} registration{rows.length !== 1 ? 's' : ''}
          {' · '}
          {rows.filter((r: { status: string }) => r.status === 'active').length} active
        </p>
        <AdminAddRegistrant leagueId={id} sessions={sessionOptions} canRecordPayment={isOrgAdmin} freeAgentFeeCents={isOrgAdmin ? freeAgentFee : 0} />
      </div>

      {/* Waiver link — shown whenever org has a waiver configured */}
      {hasWaiverConfigured && waiverUrl && (
        <div className="mb-4">
          <CopyWaiverLink url={waiverUrl} />
        </div>
      )}

      <div className="mb-4">
        <SendWaiverRemindersButton
          leagueId={id}
          unsignedCount={unsignedCount}
          hasWaiver={hasWaiver}
        />
      </div>

      <RegistrationsFilterBar q={q} filter={filter} showWaiver={hasWaiver} showFreeAgents={freeAgentFee > 0 || filterCounts.freeagents > 0} counts={filterCounts} />

      {shownRows.length === 0 && rows.length > 0 ? (
        <p className="bg-white rounded-lg border px-4 py-8 text-center text-sm text-gray-500">No registrations match{q ? ` “${q}”` : ''}.</p>
      ) : (
      <div className="bg-white rounded-lg border overflow-hidden">
        {/* Phones: each row folds into a card (max-sm: utilities below) —
            the 720px table put Approve/Remove ~350px off-screen. */}
        <div className="sm:overflow-x-auto">
        <table className={`w-full text-sm max-sm:block ${showTeamColumn ? 'sm:min-w-[720px]' : 'sm:min-w-[600px]'}`}>
          <thead className="max-sm:hidden">
            <tr className="border-b bg-gray-50 text-left">
              <th className="px-4 py-3 font-medium text-gray-500">Player</th>
              {showTeamColumn && <th className="px-4 py-3 font-medium text-gray-500">Team</th>}
              <th className="px-4 py-3 font-medium text-gray-500">Status</th>
              <th className="px-4 py-3 font-medium text-gray-500">Payment</th>
              <th className="px-4 py-3 font-medium text-gray-500">Waiver</th>
              <th className="px-4 py-3 font-medium text-gray-500">Check-in</th>
              <th className="px-4 py-3 font-medium text-gray-500">Registered</th>
              {isOrgAdmin && <th className="px-4 py-3"></th>}
            </tr>
          </thead>
          <tbody className="max-sm:block">
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            {shownRows.map((reg: any) => {
              const profile = Array.isArray(reg.user_profile)
                ? reg.user_profile[0]
                : reg.user_profile
              const freeAgent = isPayingFreeAgent(league, reg)
              // The one that counts: money received wins over an abandoned attempt.
              const payment = pickLedgerPayment<{ status: string; amount_cents: number; refunded_cents: number | null; currency: string; payment_method: string | null; created_at: string | null }>(reg.payments)

              const isDropIn = reg.registration_type === 'drop_in'
              const sessionAt = sessionMap.get(reg.id) ?? null
              const sessionDate = sessionAt
                ? new Date(sessionAt).toLocaleString('en-CA', {
                    month: 'short', day: 'numeric', year: 'numeric',
                    hour: 'numeric', minute: '2-digit', hour12: true,
                    timeZone: timezone,
                  })
                : null

              const planInstallments = enrollmentsByRegId.get(reg.id) ?? null
              const playerTeams = reg.user_id ? (teamsByUserId.get(reg.user_id) ?? []) : []

              return (
                <tr key={reg.id} className="border-b last:border-0 hover:bg-gray-50 max-sm:flex max-sm:flex-wrap max-sm:items-center max-sm:gap-x-4 max-sm:gap-y-2 max-sm:p-4">
                  <td className="px-4 py-3 max-sm:p-0 max-sm:w-full">
                    <div className="font-medium flex items-center gap-1.5">
                      {profile?.full_name ?? guestMap.get(reg.id)?.name ?? '—'}
                      {!reg.user_id && (
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-gray-100 text-gray-500 border">Guest</span>
                      )}
                      {freeAgent && (
                        <span className="px-1.5 py-0.5 rounded text-xs font-medium bg-amber-50 text-amber-800 border border-amber-200 whitespace-nowrap">Free agent</span>
                      )}
                    </div>
                    <div className="text-xs text-gray-500 break-all">{profile?.email ?? guestMap.get(reg.id)?.email ?? '—'}</div>
                    {isDropIn && (
                      <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                        <span className="inline-block px-1.5 py-0.5 rounded text-[10px] font-medium bg-purple-50 text-purple-700 border border-purple-200">
                          Drop-in
                        </span>
                        {sessionDate && (
                          <span className="text-[10px] text-gray-400">{sessionDate}</span>
                        )}
                      </div>
                    )}
                    {planInstallments && (
                      <AdminInstallmentRow
                        registrationId={reg.id}
                        installments={planInstallments}
                        canMarkPaid={isOrgAdmin}
                        timeZone={timezone}
                      />
                    )}
                  </td>
                  {showTeamColumn && (
                    <td className="px-4 py-3 max-sm:p-0 max-sm:w-full">
                      {playerTeams.length > 0 ? (
                        <div className="flex flex-col gap-1">
                          {playerTeams.map((t) => (
                            <Link
                              key={t.id}
                              href={`/teams/${t.id}`}
                              className="flex items-center gap-2 min-w-0 hover:underline"
                              title={t.name}
                            >
                              <TeamAvatar logoUrl={t.logoUrl} color={t.color} name={t.name} size="xs" />
                              <span className="truncate">{t.name}</span>
                            </Link>
                          ))}
                        </div>
                      ) : (
                        <span className="text-xs text-gray-400">No team</span>
                      )}
                    </td>
                  )}
                  <td className="px-4 py-3 max-sm:p-0">
                    <StatusChip status={reg.status} />
                  </td>
                  <td className="px-4 py-3 max-sm:p-0">
                    {showTeamPayment && !freeAgent ? (() => {
                      const tp = teamPaymentByUserId.get(reg.user_id)
                      if (!tp) return <span className="text-xs text-gray-400">No team yet</span>
                      const paid = tp.status === 'paid' || tp.status === 'manual'
                      return (
                        <span
                          className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium ${paid ? 'bg-green-100 text-green-700' : 'bg-yellow-100 text-yellow-700'}`}
                          title={tp.teamName}
                        >
                          {paid
                            ? `${formatDollars((tp.amount_cents ?? 0))} ${(tp.currency ?? leagueAny?.currency ?? 'cad').toUpperCase()} · Team paid`
                            : 'Team unpaid'}
                        </span>
                      )
                    })() : (() => {
                      const badge = payment ? (
                        <StatusChip
                          status={payment.status}
                          label={payment.status === 'paid' || payment.status === 'manual'
                            ? `${formatDollars(payment.amount_cents)} ${payment.currency.toUpperCase()} · ${payment.payment_method}`
                            : undefined}
                        />
                      ) : (
                        <span className="inline-block px-2 py-0.5 rounded-full text-xs font-medium bg-gray-100 text-gray-500 border border-dashed border-gray-300">{freeAgent ? 'unpaid' : 'free'}</span>
                      )
                      if (!isOrgAdmin) return badge
                      const defaultStatus: PaymentEditStatus =
                        payment?.status === 'paid' || payment?.status === 'manual' ? 'paid'
                          : payment?.status === 'refunded' ? 'refunded' : 'pending'
                      const defaultMethod: PaymentEditMethod =
                        payment?.payment_method && EDIT_METHODS.has(payment.payment_method)
                          ? (payment.payment_method as PaymentEditMethod) : 'etransfer'
                      return (
                        <EditPaymentForm
                          registrationId={reg.id}
                          hasPayment={!!payment}
                          defaultAmountCents={payment?.amount_cents ?? (freeAgent ? freeAgentFee : leagueAny?.price_cents) ?? 0}
                          defaultStatus={defaultStatus}
                          defaultMethod={defaultMethod}
                          defaultRefundCents={payment?.refunded_cents}
                          trigger={badge}
                        />
                      )
                    })()}
                  </td>
                  <td data-label="Waiver" className={`px-4 py-3 ${LABELLED}`}>
                    {reg.waiver_signature_id ? (
                      <Link
                        href={`/admin/settings/waivers/signatures/${reg.waiver_signature_id}`}
                        className="inline-block px-2 py-0.5 rounded-full text-xs font-medium bg-green-100 text-green-700 hover:bg-green-200 transition-colors"
                      >
                        ✓ Signed
                      </Link>
                    ) : (
                      <span className="inline-block px-2 py-0.5 rounded-full text-xs font-medium bg-gray-100 text-gray-500">
                        —
                      </span>
                    )}
                  </td>
                  <td data-label="Check-in" className={`px-4 py-3 ${LABELLED}`}>
                    {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                    {(reg as any).checked_in_at ? (
                      <span className="inline-block px-2 py-0.5 rounded-full text-xs font-medium bg-green-100 text-green-700">
                        {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
                        ✓ {new Date((reg as any).checked_in_at).toLocaleTimeString('en-CA', { hour: 'numeric', minute: '2-digit', timeZone: timezone })}
                      </span>
                    ) : (
                      <span className="inline-block px-2 py-0.5 rounded-full text-xs font-medium bg-gray-100 text-gray-400">
                        —
                      </span>
                    )}
                  </td>
                  <td data-label="Registered" className={`px-4 py-3 text-xs text-gray-500 ${LABELLED}`}>
                    {new Date(reg.created_at).toLocaleDateString('en-CA', {
                      month: 'short',
                      day: 'numeric',
                      year: 'numeric',
                      timeZone: timezone,
                    })}
                  </td>
                  {isOrgAdmin && (
                    <td className="px-4 py-3 max-sm:p-0 max-sm:w-full max-sm:pt-1">
                      <div className="flex items-center gap-3 max-sm:gap-5">
                        {reg.status === 'pending' && (
                          <ApproveRegistrationButton registrationId={reg.id} playerName={profile?.full_name ?? 'Player'} />
                        )}
                        {(freeAgent || freeAgentFee > 0) && (
                          <FreeAgentButton
                            registrationId={reg.id}
                            playerName={profile?.full_name ?? guestMap.get(reg.id)?.name ?? 'this player'}
                            on={freeAgent}
                            feeLabel={formatDollars(freeAgentFee)}
                          />
                        )}
                        <RemoveRegistrationButton
                          registrationId={reg.id}
                          leagueId={id}
                          playerName={profile?.full_name ?? 'this player'}
                        />
                      </div>
                    </td>
                  )}
                </tr>
              )
            })}
            {rows.length === 0 && (
              <tr className="max-sm:block">
                <td colSpan={(isOrgAdmin ? 7 : 6) + (showTeamColumn ? 1 : 0)} className="px-4 py-12 text-center text-gray-500 max-sm:block">
                  No registrations yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
        </div>
      </div>
      )}
    </div>
  )
}
