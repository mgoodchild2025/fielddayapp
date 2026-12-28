import { headers } from 'next/headers'
import { notFound } from 'next/navigation'
import { getCurrentOrg } from '@/lib/tenant'
import { createServerClient } from '@/lib/supabase/server'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { OrgNav } from '@/components/layout/org-nav'
import { MedalCase } from '@/components/medals/medal-case'
import { TeamPageNav } from '@/components/teams/team-page-nav'
import { getTeamMedals, getMedalCountsForUsers } from '@/lib/medal-queries'
import { BioNameButton } from '@/components/bios/bio-name-button'
import { JerseyTeamLink } from '@/components/jerseys/jersey-team-link'
import { TeamCardsProgress } from '@/components/bios/team-cards-progress'
import { cardGaps, describeGaps } from '@/lib/player-card-gaps'
import type { BioCardData } from '@/components/bios/player-bio-card'
import { Footer } from '@/components/layout/footer'
import { TeamMessageForm } from '@/components/teams/team-message-form'
import { RosterManager } from '@/components/teams/roster-manager'
import type { ActiveMember, PendingInvite } from '@/components/teams/roster-manager'
import { AdminEditTeamForm } from '@/components/teams/admin-edit-team-form'
import { PendingJoinRequests } from '@/components/teams/pending-join-requests'
import { TeamPaymentPanel } from '@/components/teams/team-payment-panel'
import { isPaidStatus } from '@/lib/team-payments'
import { teamFeeCents } from '@/lib/registration-price'
import { getPositionsForSport } from '@/actions/positions'
import { resolveLeagueMethods } from '@/lib/payment-methods'
import { getOrgTaxRates, taxSuffix } from '@/lib/tax'
import { getStatDefinitions, getLeagueStatTotals } from '@/actions/stats'
import { PlayerAvatar } from '@/components/ui/player-avatar'
import { TeamAvatar } from '@/components/ui/team-avatar'
import { CalendarSubscribeButton } from '@/components/teams/calendar-subscribe-button'
import { RosterNotesSection } from '@/components/teams/roster-notes-section'
import { getRosterNotes } from '@/actions/roster-notes'
import { maskEmail } from '@/lib/past-players'
import { TeamTutorial } from '@/components/teams/team-tutorial'
import Link from 'next/link'
import { CalendarDays, BarChart3 } from 'lucide-react'
import { redirectToLogin } from '@/lib/auth'
import { BackLink } from '@/components/ui/back-link'
import type { Metadata } from 'next'
import { isEventAdmin } from '@/lib/event-access'

export async function generateMetadata({ params }: { params: Promise<{ teamId: string }> }): Promise<Metadata> {
  const { teamId } = await params
  const org = await getCurrentOrg(await headers())
  const { data } = await createServiceRoleClient()
    .from('teams').select('name').eq('organization_id', org.id).eq('id', teamId).maybeSingle()
  return { title: data?.name ?? 'Team' }
}

export default async function TeamDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ teamId: string }>
  searchParams: Promise<{ payment?: string; session_id?: string }>
}) {
  const { teamId } = await params
  const { payment: paymentResult, session_id: sessionId } = await searchParams
  const headersList = await headers()
  const org = await getCurrentOrg(headersList)

  const supabase = await createServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return redirectToLogin()

  const db = createServiceRoleClient()

  const [{ data: branding }, { data: team }, { data: myMembership }, { data: orgMember }, { data: joinRequests }, { data: orgBranding }, pendingInvitesResult] = await Promise.all([

    db.from('org_branding').select('logo_url').eq('organization_id', org.id).single(),

    db
      .from('teams')
      .select(`
        id, name, color, logo_url, team_code, league_id, calendar_token,
        league:leagues!teams_league_id_fkey(id, name, slug, sport, payment_mode, price_cents, early_bird_price_cents, early_bird_deadline, currency, payment_methods, payment_instructions),
        team_members(
          id, role, status, user_id, position,
          profile:profiles!team_members_user_id_fkey(full_name, email, phone, avatar_url, show_contact_info)
        )
      `)
      .eq('id', teamId)
      .eq('organization_id', org.id)
      .single(),
    db
      .from('team_members')
      .select('id, role')
      .eq('team_id', teamId)
      .eq('user_id', user.id)
      .eq('status', 'active')
      .maybeSingle(),
    db
      .from('org_members')
      .select('role')
      .eq('organization_id', org.id)
      .eq('user_id', user.id)
      .single(),
    db
      .from('team_join_requests')
      .select(`
        id, message, created_at,
        profile:profiles!team_join_requests_user_id_fkey(full_name, email)
      `)
      .eq('team_id', teamId)
      .eq('organization_id', org.id)
      .eq('status', 'pending'),
    db.from('org_branding').select('timezone').eq('organization_id', org.id).single(),

    db
      .from('team_invitations')
      .select('id, token, invited_email, role, created_at, expires_at, invited_by')
      .eq('team_id', teamId)
      .eq('organization_id', org.id)
      .eq('status', 'pending')
      .order('created_at', { ascending: false }),
  ])

  if (!team) notFound()

  // Lazy-generate calendar token on first view — one-time write, no per-request cost after that
  let calendarToken = (team as { calendar_token?: string | null }).calendar_token ?? null
  if (!calendarToken) {

    const { data: updated } = await db
      .from('teams')
      .update({ calendar_token: crypto.randomUUID() })
      .eq('id', teamId)
      .select('calendar_token')
      .single()
    calendarToken = updated?.calendar_token ?? null
  }

  const league = Array.isArray(team.league) ? team.league[0] : team.league
  const leagueId = (league as { id?: string } | null)?.id ?? ''
  const leagueSport = (league as { sport?: string } | null)?.sport ?? ''
  const paymentMode = (league as { payment_mode?: string } | null)?.payment_mode ?? 'per_player'
  // Early bird applies to team fees too (same rule as the checkout charge).
  const leaguePriceCents = league ? teamFeeCents(league as { price_cents: number | null; early_bird_price_cents?: number | null; early_bird_deadline?: string | null }) : 0
  const leagueCurrency = (league as { currency?: string } | null)?.currency ?? 'cad'
  const leagueSlug = (league as { slug?: string } | null)?.slug ?? ''
  const timezone = orgBranding?.timezone ?? 'America/Toronto'

  const isPerTeam = paymentMode === 'per_team' && leaguePriceCents > 0

  // Fetch team payment status + captain's own registration in parallel (per-team only)
  const [teamPaymentRes, myLeagueRegistrationRes] = isPerTeam
    ? await Promise.all([

        // No .maybeSingle(): repeated admin mark-as-paid clicks historically
        // created duplicate team rows, and maybeSingle errors (data: null) on
        // multiples — which read as "Payment required" on a paid team.
        db
          .from('payments')
          .select('id, status, paid_at, amount_cents, tax_cents, payment_method')
          .eq('team_id', teamId)
          .eq('league_id', leagueId)
          .eq('payment_type', 'team')
          .order('created_at', { ascending: false }),
        db
          .from('registrations')
          .select('id, status')
          .eq('league_id', leagueId)
          .eq('user_id', user.id)
          .eq('organization_id', org.id)
          .maybeSingle(),
      ])
    : [{ data: null }, { data: null }]
  // Prefer a paid row; otherwise the newest (pending/failed) one.
  const teamPaymentRows = (teamPaymentRes.data ?? []) as { id: string; status: string; paid_at: string | null; amount_cents: number; tax_cents?: number | null; payment_method?: string | null }[]
  let teamPayment = teamPaymentRows.find((pmt) => isPaidStatus(pmt.status)) ?? teamPaymentRows[0] ?? null
  // The captain chose e-transfer/cash/cheque and hasn't paid yet: the panel
  // keeps showing the instructions (a reload showed "Payment required" and
  // the card button again — a double-payment risk).
  const pendingOfflineTeamPayment = teamPayment && !isPaidStatus(teamPayment.status)
    ? teamPaymentRows.find((pmt) => pmt.status === 'pending' && ['etransfer', 'cash', 'cheque'].includes(pmt.payment_method ?? '')) ?? null
    : null
  const myLeagueRegistration = myLeagueRegistrationRes.data

  // Sales-tax hint for the team fee ("+ HST 13%" / "incl. …") — the charged
  // amount comes from the same rates via the checkout/offline actions.
  const teamTaxSuffix = isPerTeam ? taxSuffix(await getOrgTaxRates(db, org.id), 'registrations') : ''

  // If Stripe redirected back with session_id but the webhook hasn't fired yet,
  // verify the session directly and mark the payment paid immediately.
  if (paymentResult === 'success' && sessionId && teamPayment && teamPayment.status !== 'paid') {
    try {

      const { data: paymentSettings } = await db
        .from('org_payment_settings')
        .select('stripe_secret_key')
        .eq('organization_id', org.id)
        .single()

      if (paymentSettings?.stripe_secret_key) {
        const Stripe = (await import('stripe')).default
        const orgStripe = new Stripe(paymentSettings.stripe_secret_key, { apiVersion: '2026-05-27.dahlia' })
        const session = await orgStripe.checkout.sessions.retrieve(sessionId)
        if (session.payment_status === 'paid') {
          const paidAt = new Date(session.created * 1000).toISOString()

          await db
            .from('payments')
            .update({ status: 'paid', paid_at: paidAt })
            .eq('id', (teamPayment as { id: string }).id)

          // Activate all team member registrations
          const { data: members } = await db
            .from('team_members')
            .select('user_id')
            .eq('team_id', teamId)
            .eq('status', 'active')

          if (members && members.length > 0) {
            const userIds = members.map((m) => m.user_id).filter(Boolean) as string[]
            if (userIds.length > 0) {
              await db
                .from('registrations')
                .update({ status: 'active' })
                .eq('league_id', leagueId)
                .eq('organization_id', org.id)
                .in('user_id', userIds)
                .eq('free_agent', false) // a free agent pays for themselves
                .eq('status', 'pending')
            }
          }

          // Reflect the updated status in this render
          teamPayment = { ...teamPayment, status: 'paid', paid_at: paidAt }
        }
      }
    } catch (err) {
      console.error('[team-page] Stripe session verification failed:', err)
    }
  }

  const isOrgAdmin = ['org_admin', 'league_admin'].includes(orgMember?.role ?? '') && await isEventAdmin(org, { team: teamId })
  // Must be a team member OR an org admin
  if (!myMembership && !isOrgAdmin) notFound()

  type MemberProfile = { full_name: string; email: string; phone: string | null; avatar_url: string | null; show_contact_info?: boolean | null }
  const allMembers = (team.team_members ?? []) as unknown as Array<{
    id: string
    role: string
    status: string
    user_id: string | null
    position: string | null
    profile: MemberProfile | MemberProfile[] | null
  }>
  const activeMembers = allMembers.filter((m) => m.status === 'active')
  const isManager = isOrgAdmin || ['captain', 'coach'].includes(myMembership?.role ?? '')
  const captain = activeMembers.find((m) => m.role === 'captain')
  const captainProfile = captain ? (Array.isArray(captain.profile) ? captain.profile[0] : captain.profile) : null

  const [positions, statDefs, seasonTotals, rosterNotes, teamMedals, memberMedalCounts, { data: rosterBios }] = await Promise.all([
    getPositionsForSport(org.id, leagueSport),
    leagueId ? getStatDefinitions(org.id, leagueSport) : Promise.resolve([]),
    leagueId ? getLeagueStatTotals(leagueId, org.id) : Promise.resolve({} as Record<string, Record<string, number>>),
    isManager ? getRosterNotes(team.id) : Promise.resolve([]),
    // Trophy shelf: everything this team has won
    getTeamMedals(db, org.id, team.id),
    // Roster mini-medals: each member's career medals across all events
    getMedalCountsForUsers(db, org.id, activeMembers.map((m) => m.user_id).filter((u): u is string => !!u)),
    // Bio cards for the tap-a-name modal
    db.from('player_bios')
      .select('user_id, hero_photo_url, jersey_number, position, hometown, years_playing, tagline, hidden_by_admin')
      .eq('organization_id', org.id)
      .in('user_id', activeMembers.map((m) => m.user_id).filter((u): u is string => !!u)),
  ])

  // Filter out roster plan entries whose email already matches an active team member —
  // they've joined the team so no need to show them as "unregistered" in the plan.
  const activeMemberEmails = new Set(
    activeMembers
      .map((m) => {
        const profile = Array.isArray(m.profile) ? m.profile[0] : m.profile
        return profile?.email?.toLowerCase()
      })
      .filter((e): e is string => Boolean(e))
  )
  const activeMemberIds = new Set(activeMembers.map((m) => m.user_id).filter((u): u is string => !!u))
  const filteredRosterNotes = rosterNotes.filter((note) =>
    // A linked entry (picked from past players) matches by account; a captain
    // only holds its masked email.
    note.userId ? !activeMemberIds.has(note.userId)
    : !note.email || !activeMemberEmails.has(note.email.toLowerCase())
  )

  // For managers: fetch registration + waiver status for all active members
  const memberUserIds = activeMembers.map((m) => m.user_id).filter(Boolean) as string[]
  const [registrationsResult, waiverSigsResult, leagueWaiverResult, inviterProfilesResult] = isManager && leagueId && memberUserIds.length > 0
    ? await Promise.all([
        db.from('registrations')
          .select('user_id, status')
          .eq('league_id', leagueId)
          .eq('organization_id', org.id)
          .in('user_id', memberUserIds),
        db.from('waiver_signatures')
          .select('user_id')
          .eq('organization_id', org.id)
          .in('user_id', memberUserIds),
        db.from('waivers')
          .select('id')
          .eq('organization_id', org.id)
          .eq('is_active', true)
          .maybeSingle(),
        // Fetch inviter names for pending invites
        (async () => {
          const rawInvites = (pendingInvitesResult as { data: Array<{ invited_by: string }> | null }).data ?? []
          const inviterIds = [...new Set(rawInvites.map((i) => i.invited_by).filter(Boolean))]
          if (inviterIds.length === 0) return { data: [] }
          return db.from('profiles').select('id, full_name').in('id', inviterIds)
        })(),
      ])
    : [{ data: [] }, { data: [] }, { data: null }, { data: [] }]

  // Captains never see a player's full email when they invited them by name
  // (roster plan type-ahead): a pending invite to someone with an account is
  // shown to non-admins as "Name (s•••@gmail.com)".
  const inviteLabel = new Map<string, string>()
  if (isManager && !isOrgAdmin) {
    const emails = [...new Set(((pendingInvitesResult as { data: Array<{ invited_email: string }> | null }).data ?? [])
      .map((i) => i.invited_email?.toLowerCase()).filter((e): e is string => !!e))]
    if (emails.length > 0) {
      const { data: invitees } = await db.from('profiles').select('email, full_name').in('email', emails)
      for (const p of invitees ?? []) {
        if (!p.email) continue
        inviteLabel.set(p.email.toLowerCase(), `${p.full_name?.trim() || 'Player'} (${maskEmail(p.email)})`)
      }
    }
  }

  const regsByUser = Object.fromEntries(
    ((registrationsResult as { data: Array<{ user_id: string; status: string }> | null }).data ?? []).map((r) => [r.user_id, r.status])
  )
  const signedUserIds = new Set(
    ((waiverSigsResult as { data: Array<{ user_id: string }> | null }).data ?? []).map((s) => s.user_id)
  )
  const leagueHasWaiver = !!(leagueWaiverResult as { data: { id: string } | null }).data

  // Per-league payment methods for the team payment panel (captain/coach choice).
  let teamAcceptedMethods: ReturnType<typeof resolveLeagueMethods> = []
  let teamOfflineInstructions: string | null = null
  if (isManager && isPerTeam) {

    const { data: orgPay } = await db
      .from('org_payment_settings')
      .select('stripe_secret_key, registration_payment_mode, registration_manual_instructions')
      .eq('organization_id', org.id)
      .maybeSingle()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    teamAcceptedMethods = resolveLeagueMethods((league as any)?.payment_methods, orgPay)

    teamOfflineInstructions =
      ((league as any)?.payment_instructions?.trim() || null) ??
      (orgPay?.registration_manual_instructions ?? null)
  }

  const inviterMap = Object.fromEntries(
    ((inviterProfilesResult as { data: Array<{ id: string; full_name: string | null }> | null }).data ?? []).map((p) => [p.id, p.full_name])
  )

  // Top-2 stat keys to show as badges (by display_order)
  const badgeStats = statDefs.slice(0, 2)

  // Bio card per roster member (hidden bios excluded); medal shelf from counts
  const shelfFor = (userId: string | null): string | null => {
    const c = userId ? memberMedalCounts.get(userId) : undefined
    if (!c) return null
    const bits = ([['gold', '🥇'], ['silver', '🥈'], ['bronze', '🥉'], ['tier_champion', '🏆']] as const)
      .map(([k, g]) => { const n = c[k]; return n > 0 ? g.repeat(Math.min(n, 3)) + (n > 3 ? `×${n}` : '') : '' })
      .filter(Boolean)
    return bits.length > 0 ? bits.join(' ') : null
  }
  const bioByUser = new Map(
    ((rosterBios ?? []) as {
      user_id: string; hero_photo_url: string | null; jersey_number: string | null; position: string | null
      hometown: string | null; years_playing: number | null; tagline: string | null; hidden_by_admin: boolean
    }[]).filter((b) => !b.hidden_by_admin).map((b) => [b.user_id, b])
  )
  // Player cards done (lib/player-card-gaps): a card needs a number, a
  // position (the roster position counts) and a photo (the avatar counts).
  // Admin-hidden bios are left out — those players can't fix them.
  const hiddenBio = new Set(((rosterBios ?? []) as { user_id: string; hidden_by_admin: boolean }[]).filter((b) => b.hidden_by_admin).map((b) => b.user_id))
  const cardStatus = activeMembers
    .filter((m): m is typeof m & { user_id: string } => !!m.user_id && !hiddenBio.has(m.user_id))
    .map((m) => {
      const b = bioByUser.get(m.user_id)
      const profile = Array.isArray(m.profile) ? m.profile[0] : m.profile
      return {
        userId: m.user_id,
        gaps: cardGaps({ jerseyNumber: b?.jersey_number, position: b?.position ?? m.position, photoUrl: b?.hero_photo_url ?? profile?.avatar_url }),
      }
    })
  const cardsDone = cardStatus.filter((c) => c.gaps.length === 0).length
  const myCardStatus = cardStatus.find((c) => c.userId === user.id)
  const othersMissingCards = cardStatus.filter((c) => c.userId !== user.id && c.gaps.length > 0).length
  const canNudgeCards = ['captain', 'coach'].includes(myMembership?.role ?? '')

  const cardFor = (userId: string | null, name: string, avatarUrl: string | null, memberPosition: string | null): BioCardData => {
    const b = userId ? bioByUser.get(userId) : undefined
    return {
      name,
      photoUrl: b?.hero_photo_url ?? avatarUrl,
      teamName: team.name,
      position: b?.position ?? memberPosition,
      jerseyNumber: b?.jersey_number ?? null,
      hometown: b?.hometown ?? null,
      yearsPlaying: b?.years_playing ?? null,
      tagline: b?.tagline ?? null,
      medalShelf: shelfFor(userId),
    }
  }

  return (
    <div className="min-h-dvh" style={{ backgroundColor: 'var(--brand-bg)' }}>
      <OrgNav org={org} logoUrl={branding?.logo_url ?? null} />
      <main id="main" tabIndex={-1} className="flex-1 flex flex-col focus:outline-none">
      <div className="max-w-2xl mx-auto px-4 sm:px-6 py-6 sm:py-10">

        {/* Back names where it goes: your teams if you're on this one, else the event. */}
        {myMembership || !league?.slug
          ? <BackLink fallbackHref="/my-teams" fallbackLabel="My Teams" />
          : <BackLink fallbackHref={`/events/${league.slug}?tab=standings`} fallbackLabel={league.name} />}

        {/* Payment success banner */}
        {paymentResult === 'success' && (
          <div className="mt-4 bg-green-50 border border-green-200 rounded-lg px-5 py-4 text-sm text-green-800 font-medium">
            🎉 Payment received! All team members&apos; registrations are now confirmed.
          </div>
        )}

        {/* Team header */}
        <div className="mt-4 flex items-center gap-3" data-tutorial="team-header">
          <TeamAvatar logoUrl={team.logo_url ?? null} color={team.color} name={team.name} size="lg" />
          <div className="flex-1 min-w-0">
            <h1 className="text-2xl font-bold" style={{ fontFamily: 'var(--brand-heading-font)' }}>{team.name}</h1>
            {league && (
              <Link
                href={`/events/${(league as { slug?: string }).slug ?? ''}`}
                className="text-sm text-gray-500 hover:underline mt-0.5 block"
              >
                {(league as { name?: string }).name}
              </Link>
            )}
          </div>
          <div className="shrink-0 flex items-center gap-1">
            {/* Stats link — all team members */}
            <Link
              href={`/teams/${teamId}/stats`}
              className="press inline-flex items-center justify-center min-h-10 min-w-10 rounded-md text-gray-500 hover:text-gray-700 hover:bg-gray-100"
              aria-label="View team stats"
              title="Team stats"
            >
              <BarChart3 className="w-5 h-5" />
            </Link>
            {/* Edit team details — managers and org admins only */}
            {isManager && (
              <AdminEditTeamForm
                team={{ id: team.id, name: team.name, color: team.color, logo_url: team.logo_url ?? null }}
                leagueId={leagueId}
              />
            )}
          </div>
        </div>

        <TeamPageNav teamId={teamId} active="team" />

        {/* Trophy shelf — everything this team has won */}
        {teamMedals.length > 0 && (
          <div className="mt-4 bg-white rounded-xl border px-5 py-4">
            <MedalCase medals={teamMedals} title="Team trophies" />
          </div>
        )}

        {/* Team schedule + calendar subscription — all team members */}
        <div className="mt-4 flex gap-2">
          <Link
            href={`/teams/${teamId}/schedule`}
            className="press flex-1 min-h-11 rounded-md text-sm font-medium border hover:bg-gray-50 text-gray-700 flex items-center justify-center gap-2"
          >
            <CalendarDays className="w-4 h-4" />
            Team Schedule
          </Link>
          <Link
            href={`/teams/${teamId}/cards`}
            className="press flex-1 min-h-11 rounded-md text-sm font-medium border hover:bg-gray-50 text-gray-700 flex items-center justify-center gap-2"
            title="The roster as flippable player cards"
          >
            🃏 Card Binder
          </Link>
        </div>
        {calendarToken && (
          <CalendarSubscribeButton
            teamId={teamId}
            calendarToken={calendarToken}
            host={headersList.get('host') ?? ''}
          />
        )}

        <JerseyTeamLink db={db} orgId={org.id} teamId={team.id} leagueId={leagueId || null} userId={user.id} isManager={isManager} timezone={timezone} />

        <TeamCardsProgress
          teamId={team.id}
          done={cardsDone}
          total={cardStatus.length}
          myGapText={myCardStatus && myCardStatus.gaps.length > 0 ? describeGaps(myCardStatus.gaps) : null}
          canNudge={canNudgeCards}
          othersMissing={othersMissingCards}
        />

        {/* Roster — editable for managers, read-only for players */}
        {isManager ? (
          <RosterManager
            teamId={team.id}
            leagueId={leagueId}
            leagueSlug={leagueSlug}
            teamCode={(team as { team_code?: string | null }).team_code ?? null}
            leagueHasWaiver={leagueHasWaiver}
            positions={positions}
            initialInvites={(((pendingInvitesResult as { data: Array<{ id: string; token: string; invited_email: string; role: string; created_at: string; expires_at: string; invited_by: string }> | null }).data) ?? []).map((inv) => ({
              id: inv.id,
              token: inv.token,
              invitedEmail: inviteLabel.get(inv.invited_email?.toLowerCase() ?? '') ?? inv.invited_email,
              role: inv.role,
              invitedAt: inv.created_at,
              expiresAt: inv.expires_at,
              inviterName: inviterMap[inv.invited_by] ?? null,
            }) satisfies PendingInvite)}
            initialMembers={activeMembers.map((m) => {
              const profile = Array.isArray(m.profile) ? m.profile[0] : m.profile
              const regStatus = m.user_id ? (regsByUser[m.user_id] as 'active' | 'pending' | undefined) ?? 'none' : 'none'
              const waiverStatus = !leagueHasWaiver
                ? 'not_required'
                : m.user_id && signedUserIds.has(m.user_id)
                ? 'signed'
                : 'not_signed'
              return {
                id: m.id,
                role: m.role,
                position: m.position ?? null,
                userId: m.user_id,
                isMe: m.user_id === user.id,
                name: profile?.full_name ?? '',
                email: profile?.email ?? '',
                avatarUrl: profile?.avatar_url ?? null,
                registrationStatus: regStatus,
                waiverStatus: waiverStatus,
              } satisfies ActiveMember
            })}
          />
        ) : (
          <div className="mt-6 bg-white rounded-lg border overflow-hidden">
            <div className="px-5 py-4 border-b">
              <h2 className="font-semibold">
                Roster <span className="text-gray-500 font-normal text-sm ml-1">{activeMembers.length} player{activeMembers.length !== 1 ? 's' : ''}</span>
              </h2>
            </div>
            <ul className="divide-y">
              {activeMembers.map((m) => {
                const profile = Array.isArray(m.profile) ? m.profile[0] : m.profile
                const isMe = m.user_id === user.id
                return (
                  <li key={m.id} className="px-5 py-3 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 min-w-0">
                      <PlayerAvatar avatarUrl={profile?.avatar_url ?? null} name={profile?.full_name ?? '?'} size="sm" />
                      <div className="min-w-0">
                        <p className="text-sm font-medium truncate">
                          <BioNameButton bio={cardFor(m.user_id, profile?.full_name ?? '—', profile?.avatar_url ?? null, m.position)} userId={m.user_id}>
                            {profile?.full_name ?? '—'}
                          </BioNameButton>
                          {isMe && <span className="ml-1.5 text-xs text-gray-500">(you)</span>}
                          {(() => {
                            const c = m.user_id ? memberMedalCounts.get(m.user_id) : undefined
                            if (!c) return null
                            const bits = [
                              c.gold > 0 ? `🥇${c.gold > 1 ? c.gold : ''}` : '',
                              c.silver > 0 ? `🥈${c.silver > 1 ? c.silver : ''}` : '',
                              c.bronze > 0 ? `🥉${c.bronze > 1 ? c.bronze : ''}` : '',
                              c.tier_champion > 0 ? `🏆${c.tier_champion > 1 ? c.tier_champion : ''}` : '',
                            ].filter(Boolean).join(' ')
                            return bits ? <span className="ml-1.5 text-xs" title="Career medals">{bits}</span> : null
                          })()}
                        </p>
                        {/* Contact for players who opted in ("Show my contact info to
                            teammates" on the profile) — only teammates and admins
                            can open this page. */}
                        {(isMe || profile?.show_contact_info) && (profile?.email || profile?.phone) && (
                          <p className="flex flex-wrap gap-x-3 text-xs text-gray-500">
                            {profile?.email && (
                              <a href={`mailto:${profile.email}`} className="hover:text-gray-800 underline-offset-2 hover:underline truncate">
                                {profile.email}
                              </a>
                            )}
                            {profile?.phone && (
                              <a href={`tel:${profile.phone}`} className="hover:text-gray-800 underline-offset-2 hover:underline">
                                {profile.phone}
                              </a>
                            )}
                          </p>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {/* Season stat badges — show top-2 stats if any recorded */}
                      {badgeStats.length > 0 && m.user_id && (
                        <div className="flex items-center gap-1">
                          {badgeStats.map(def => {
                            const val = seasonTotals[m.user_id!]?.[def.key] ?? 0
                            if (val === 0) return null
                            return (
                              <span
                                key={def.key}
                                className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-gray-100 text-gray-600 tabular-nums"
                                title={def.label}
                              >
                                {Number.isInteger(val) ? val : val.toFixed(1)} {def.label.slice(0, 3)}
                              </span>
                            )
                          })}
                        </div>
                      )}
                      {m.role !== 'player' && (
                        <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${
                          m.role === 'captain' ? 'bg-blue-100 text-blue-700' :
                          m.role === 'coach' ? 'bg-purple-100 text-purple-700' :
                          'bg-gray-100 text-gray-600'
                        }`}>
                          {m.role}
                        </span>
                      )}
                    </div>
                  </li>
                )
              })}
              {activeMembers.length === 0 && (
                <li className="px-5 py-8 text-center text-sm text-gray-500">No active members yet.</li>
              )}
            </ul>
          </div>
        )}

        {/* Team payment — managers only, per-team leagues */}
        {isManager && isPerTeam && (
          <TeamPaymentPanel
            teamId={teamId}
            leagueId={leagueId}
            leagueSlug={leagueSlug}
            orgId={org.id}
            priceCents={leaguePriceCents}
            currency={leagueCurrency}
            memberCount={activeMembers.length}
            isPaid={isPaidStatus(teamPayment?.status)}
            pendingOffline={pendingOfflineTeamPayment ? { amountCents: pendingOfflineTeamPayment.amount_cents, taxCents: pendingOfflineTeamPayment.tax_cents ?? 0 } : null}
            paidAt={teamPayment?.paid_at ?? null}
            timezone={timezone}
            captainRegistrationStatus={
              myLeagueRegistration
                ? (myLeagueRegistration.status as string)
                : 'none'
            }
            acceptedMethods={teamAcceptedMethods}
            offlineInstructions={teamOfflineInstructions}
            taxSuffix={teamTaxSuffix}
            paidAmountCents={teamPayment?.amount_cents ?? null}
          />
        )}

        {/* Pending join requests — managers only */}
        {isManager && (
          <PendingJoinRequests
            teamId={team.id}
            initialRequests={(joinRequests ?? []).map((req) => {
              const profile = Array.isArray(req.profile) ? req.profile[0] : req.profile
              return {
                id: req.id,
                playerName: (profile as { full_name?: string } | null)?.full_name ?? '',
                playerEmail: (profile as { email?: string } | null)?.email ?? '',
                message: req.message ?? null,
                createdAt: req.created_at ?? new Date().toISOString(),
              }
            })}
          />
        )}

        {/* Roster planning notes — managers only */}
        {isManager && (
          <RosterNotesSection
            teamId={team.id}
            initialNotes={filteredRosterNotes}
            leagueSlug={leagueSlug || null}
          />
        )}

        {/* Payment status notice for regular players on per-team leagues */}
        {!isManager && isPerTeam && (
          <div className={`mt-4 rounded-lg border p-4 text-sm ${isPaidStatus(teamPayment?.status) ? 'bg-green-50 border-green-200 text-green-800' : 'bg-amber-50 border-amber-200 text-amber-800'}`}>
            {isPaidStatus(teamPayment?.status)
              ? '✓ Your team payment has been completed. Your registration is confirmed.'
              : '⚠ Team payment is pending. Your captain needs to complete payment to confirm your registration.'}
          </div>
        )}

        {/* Captain contact — shown to regular players */}
        {!isManager && captainProfile && (
          <div className="mt-4 bg-white rounded-lg border p-4">
            <p className="text-xs font-medium text-gray-500 uppercase tracking-wide mb-1">Team Captain</p>
            <p className="font-medium">{captainProfile.full_name}</p>
            {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
            {((captainProfile as any).show_contact_info || isOrgAdmin) && (
              <>
                {captainProfile.email && (
                  <a href={`mailto:${captainProfile.email}`} className="text-sm text-blue-600 hover:underline mt-0.5 block">
                    {captainProfile.email}
                  </a>
                )}
                {captainProfile.phone && (
                  <a href={`tel:${captainProfile.phone}`} className="text-sm text-gray-500 hover:underline mt-0.5 block">
                    {captainProfile.phone}
                  </a>
                )}
              </>
            )}
          </div>
        )}

        {/* Message team — managers only */}
        {isManager && activeMembers.length > 1 && (
          <div className="mt-4 bg-white rounded-lg border p-5">
            <h2 className="font-semibold mb-3">Message Team</h2>
            <TeamMessageForm teamId={team.id} memberCount={activeMembers.length} />
          </div>
        )}
      </div>
      </main>
      <Footer org={org} />
      {/* Captain/coach onboarding tutorial — client component, no-ops for players */}
      <TeamTutorial teamId={team.id} isManager={isManager} />
    </div>
  )
}
