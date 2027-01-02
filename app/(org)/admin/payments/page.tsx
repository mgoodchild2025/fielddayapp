import { Tag } from 'lucide-react'
import { InlineIcon } from '@/components/ui/inline-icon'
import { headers } from 'next/headers'
import { getCurrentOrg, getOrgTimezone } from '@/lib/tenant'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { getAdminScope } from '@/lib/admin-scope'
import { PaymentsTable } from '@/components/admin/payments-table'
import { getOrgTaxRates, ratesForScope } from '@/lib/tax'
import { pickLedgerPayment } from '@/lib/payment-ledger'
import type { Metadata } from 'next'
import Link from 'next/link'
import { freeAgentFeeCents, isPayingFreeAgent } from '@/lib/free-agent'
import { isFreePlayPayment } from '@/lib/free-play'
import { requireOrgMember } from '@/lib/auth'

export const metadata: Metadata = { title: 'Payments' }

type PaymentRecord = {
  id: string
  amount_cents: number
  refunded_cents?: number | null
  currency: string
  status: string
  payment_method: string | null
  paid_at: string | null
  created_at: string | null
  notes: string | null
  discount_cents: number | null
  discount_code: { code: string } | { code: string }[] | null
}

type RegistrationRow = {
  id: string
  created_at: string
  registration_type: string | null
  free_agent: boolean
  guest_name: string | null
  guest_email: string | null
  player: { id: string; full_name: string; email: string } | { id: string; full_name: string; email: string }[] | null
  league: { id: string; name: string; price_cents: number; drop_in_price_cents: number | null; currency: string; payment_mode: string; free_agent_price_cents?: number | null } | { id: string; name: string; price_cents: number; drop_in_price_cents: number | null; currency: string; payment_mode: string; free_agent_price_cents?: number | null }[] | null
  payment: PaymentRecord | PaymentRecord[] | null
}

const STATUS_FILTERS = ['all', 'paid', 'unpaid', 'free', 'refunded', 'failed']

export default async function AdminPaymentsPage({ searchParams }: { searchParams: Promise<{ status?: string; code?: string }> }) {
  const { status, code: codeParam } = await searchParams
  const initialStatus = status && STATUS_FILTERS.includes(status) ? status : 'all'
  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  await requireOrgMember(org, ['org_admin', 'league_admin'])
  const supabase = createServiceRoleClient()
  const scope = await getAdminScope(org.id)

  let query = supabase
    .from('registrations')
    .select(`
      id, created_at, registration_type, free_agent, guest_name, guest_email,
      player:profiles!registrations_user_id_fkey(id, full_name, email),
      league:leagues!registrations_league_id_fkey(id, name, price_cents, drop_in_price_cents, currency, payment_mode, free_agent_price_cents),
      payment:payments!payments_registration_id_fkey(id, amount_cents, tax_cents, refunded_cents, currency, status, payment_method, paid_at, created_at, notes, discount_cents, discount_code:discount_codes(code))
    `)
    .eq('organization_id', org.id)
    .order('created_at', { ascending: false })
    .limit(500)

  // ?code=<discount id> (from a code's "Used by"): only the registrations
  // whose payments carry that code.
  const codeId = codeParam && /^[0-9a-f-]{36}$/i.test(codeParam) ? codeParam : null
  let codeName: string | null = null
  if (codeId) {
    const [{ data: codeRow }, { data: codePays }] = await Promise.all([
      supabase.from('discount_codes').select('code').eq('id', codeId).eq('organization_id', org.id).maybeSingle(),
      supabase.from('payments').select('registration_id').eq('organization_id', org.id).eq('discount_code_id', codeId).not('registration_id', 'is', null).limit(1000),
    ])
    codeName = codeRow?.code ?? null
    const ids = [...new Set((codePays ?? []).map((p) => p.registration_id as string))]
    query = query.in('id', ids.length > 0 ? ids : ['00000000-0000-0000-0000-000000000000'])
  }

  if (!scope.isOrgAdmin && scope.assignedLeagueIds !== null) {
    if (scope.assignedLeagueIds.length === 0) {
      query = query.in('league_id', ['00000000-0000-0000-0000-000000000000'])
    } else {
      query = query.in('league_id', scope.assignedLeagueIds)
    }
  }

  const [{ data: rowsData }, taxRates] = await Promise.all([
    query,
    // Registration tax prices the "Total Unpaid" card (rows not yet charged).
    getOrgTaxRates(supabase, org.id).then((r) => ratesForScope(r, 'registrations')),
  ])
  const rows = rowsData as RegistrationRow[] | null

  // Per-team leagues: the fee lives on a TEAM payment row (payment_type='team',
  // registration_id null), so it never embeds on the registration. The ledger
  // shows ONE row per team — not the fee repeated on every member — so build
  // those rows here; member rows without a payment of their own are dropped below.
  type TeamLedgerRow = {
    id: string
    created_at: string
    teamId: string
    teamName: string
    league: { id: string; name: string; price_cents: number; drop_in_price_cents: number | null; currency: string; payment_mode: string }
    payment: (PaymentRecord & { discountCode: string | null; discountCents: number }) | null
  }
  const teamLedgerRows: TeamLedgerRow[] = []
  {
    const perTeamLeagues = new Map<string, TeamLedgerRow['league']>()
    for (const r of rows ?? []) {
      const l = Array.isArray(r.league) ? r.league[0] : r.league
      if (l?.payment_mode === 'per_team' && (l?.price_cents ?? 0) > 0) perTeamLeagues.set(l.id, l)
    }
    // Filtering by a code: team fees carrying it are found from the payments
    // themselves (the registration rows above are only the code's players).
    if (codeId) {
      const { data: codeTeamPays } = await supabase
        .from('payments')
        .select('league:leagues!payments_league_id_fkey(id, name, price_cents, drop_in_price_cents, currency, payment_mode)')
        .eq('organization_id', org.id).eq('payment_type', 'team').eq('discount_code_id', codeId)
      for (const p of codeTeamPays ?? []) {
        const l = Array.isArray(p.league) ? p.league[0] : p.league
        if (l && (scope.isOrgAdmin || scope.assignedLeagueIds?.includes(l.id))) perTeamLeagues.set(l.id, l as TeamLedgerRow['league'])
      }
    }
    if (perTeamLeagues.size > 0) {
      const { data: teams } = await supabase
        .from('teams').select('id, league_id, name, created_at')
        .in('league_id', [...perTeamLeagues.keys()]).eq('organization_id', org.id).eq('status', 'active')
      const teamIds = (teams ?? []).map(t => t.id)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const payByTeam = new Map<string, any>()
      if (teamIds.length > 0) {
        const { data: teamPays } = await supabase
          .from('payments')
          .select('id, team_id, amount_cents, tax_cents, refunded_cents, currency, status, payment_method, paid_at, notes, discount_cents, discount_code_id, discount_code:discount_codes(code)')
          .eq('organization_id', org.id).eq('payment_type', 'team').in('team_id', teamIds)
          .order('created_at', { ascending: false })
        // Prefer a paid row per team; otherwise keep the newest (pending/failed).
        for (const pmt of teamPays ?? []) {
          if (!pmt.team_id) continue
          const prev = payByTeam.get(pmt.team_id)
          const paidish = pmt.status === 'paid' || pmt.status === 'manual'
          const prevPaidish = prev && (prev.status === 'paid' || prev.status === 'manual')
          if (!prev || (paidish && !prevPaidish)) payByTeam.set(pmt.team_id, pmt)
        }
      }
      for (const t of teams ?? []) {
        const league = perTeamLeagues.get(t.league_id)
        if (!league) continue
        const pmt = payByTeam.get(t.id)
        teamLedgerRows.push({
          id: `team-${t.id}`,
          created_at: pmt?.paid_at ?? t.created_at,
          teamId: t.id,
          teamName: t.name,
          league,
          payment: pmt ? {
            ...pmt,
            discountCode: (Array.isArray(pmt.discount_code) ? pmt.discount_code[0] : pmt.discount_code)?.code ?? null,
            discountCents: pmt.discount_cents ?? 0,
          } : null,
        })
      }
    }
  }


  const registrations = (rows ?? []).map(r => {
    // Guest registrations have no profile (user_id is null) — fall back to the
    // inline guest name/email so the Player column isn't blank.
    const player = (Array.isArray(r.player) ? r.player[0] : r.player)
      ?? (r.guest_name ? { id: '', full_name: r.guest_name, email: r.guest_email ?? '' } : null)
    const leagueRow = Array.isArray(r.league) ? r.league[0] : r.league
    // A free agent owes the event's free agent fee, not the team's price.
    const freeAgent = isPayingFreeAgent(leagueRow, r)
    const league = leagueRow && freeAgent ? { ...leagueRow, price_cents: freeAgentFeeCents(leagueRow) } : leagueRow
    // A registration can have several payment rows (each checkout attempt adds one).
    const paymentRaw = pickLedgerPayment(r.payment)
    const discountCode = paymentRaw
      ? (Array.isArray(paymentRaw.discount_code) ? paymentRaw.discount_code[0] : paymentRaw.discount_code)
      : null
    const payment = paymentRaw
      ? { ...paymentRaw, discountCode: discountCode?.code ?? null, discountCents: paymentRaw.discount_cents ?? 0 }
      : null

    const isDropIn = r.registration_type === 'drop_in'
    const effectivePrice = isDropIn
      ? (league?.drop_in_price_cents ?? league?.price_cents ?? 0)
      : (league?.price_cents ?? 0)
    const isFree = effectivePrice === 0
    let paymentStatus: string
    if (isFree || isFreePlayPayment(payment)) paymentStatus = 'free'
    else if (payment?.status === 'paid' || payment?.status === 'manual') paymentStatus = 'paid'
    else if (payment?.status === 'pending') paymentStatus = 'pending'
    else if (payment?.status === 'failed') paymentStatus = 'failed'
    else if (payment?.status === 'refunded') paymentStatus = 'refunded'
    else paymentStatus = 'unpaid'

    return { ...r, player: player ?? null, league: league ?? null, payment: payment ?? null, paymentStatus, isFree, freeAgent }
  })
    // Per-team leagues: members owe nothing individually — the team row carries
    // the fee. Keep a member row only when it's a free agent's (they pay their
    // own) or has a payment of its own.
    .filter(r => r.freeAgent || !(r.league?.payment_mode === 'per_team' && (r.league?.price_cents ?? 0) > 0 && !r.payment))

  const teamRows = teamLedgerRows.map(t => {
    const status = t.payment?.status
    const paymentStatus =
      status === 'paid' || status === 'manual' ? 'paid'
      : status === 'pending' ? 'pending'
      : status === 'failed' ? 'failed'
      : status === 'refunded' ? 'refunded'
      : 'unpaid'
    return {
      id: t.id,
      created_at: t.created_at,
      registration_type: null,
      guest_name: null,
      guest_email: null,
      player: null,
      teamId: t.teamId,
      teamName: t.teamName,
      league: t.league,
      payment: t.payment,
      paymentStatus,
      isFree: false,
    }
  })

  // A code filter keeps only the team fees that carry the code.
  const ledger = [...registrations, ...(codeId
    ? teamRows.filter((t) => (t.payment as { discount_code_id?: string | null } | null)?.discount_code_id === codeId)
    : teamRows)]
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))

  return (
    <div>
      <h1 className="text-2xl font-bold mb-6">Payments</h1>
      {codeId && (
        <p className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-900">
          <span><InlineIcon icon={Tag} />Showing payments that used <span className="font-mono font-semibold">{codeName ?? 'this code'}</span></span>
          <Link href="/admin/payments" className="font-semibold underline">Show all payments</Link>
        </p>
      )}
      <PaymentsTable rows={ledger} isOrgAdmin={scope.isOrgAdmin} taxRates={taxRates} initialStatus={initialStatus} timeZone={await getOrgTimezone(org.id)} />
    </div>
  )
}
