import { CreditCard } from 'lucide-react'
import { InlineIcon } from '@/components/ui/inline-icon'
import { formatDateOnly } from '@/lib/format-time'
import { headers } from 'next/headers'
import { requireEventAdmin } from '@/lib/auth'
import { notFound } from 'next/navigation'
import { getCurrentOrg, getOrgTimezone } from '@/lib/tenant'
import { createServerClient } from '@/lib/supabase/server'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { updateLeagueStatus } from '@/actions/events'
import { getLeagueOrganizers } from '@/actions/organizers'
import { canAccess } from '@/lib/features'
import { formatEventPrice } from '@/lib/event-price'
import { MapLink } from '@/components/ui/map-link'
import { getMerchandiseOrders } from '@/actions/merchandise'
import { getLeagueDocuments } from '@/actions/league-documents'
import { listAdminDocuments } from '@/actions/admin-documents'
import { AdminDocumentsCard } from '@/components/documents/admin-documents-card'
import { StatusChip, eventStatusLabel } from '@/components/ui/status-chip'
import { EditEventForm } from '@/components/events/edit-event-form'
import { DeleteEventButton } from '@/components/events/delete-event-button'
import { OrganizersPanel } from '@/components/events/organizers-panel'
import { ScorekeepersPanel } from '@/components/events/scorekeepers-panel'
import { listEventScorekeepers } from '@/actions/scorekeepers'
import { StatsVisibilityToggle } from '@/components/stats/stats-visibility-toggle'
import { EventLogoUpload } from '@/components/events/event-logo-upload'
import { MerchSummaryWidget } from '@/components/merchandise/merch-summary-widget'
import { LeagueDocumentsManager } from '@/components/events/league-documents-manager'
import { PaymentPlanConfig } from '@/components/events/payment-plan-config'
import { RichTextContent } from '@/components/ui/rich-text-content'
import type { Database } from '@/types/database'
import { SubmitButton } from '@/components/ui/submit-button'
import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Event' }

type LeagueStatus = Database['public']['Tables']['leagues']['Row']['status']

const statusFlow: Record<string, { next: LeagueStatus; label: string }> = {
  draft: { next: 'registration_open', label: 'Open Registration' },
  registration_open: { next: 'active', label: 'Start Season' },
  active: { next: 'completed', label: 'Complete Season' },
  completed: { next: 'archived', label: 'Archive League' },
  archived: { next: 'completed', label: 'Restore Event' },
}

export default async function EventOverviewPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  const timeZone = await getOrgTimezone(org.id)
  const supabase = await createServerClient()
  const db = createServiceRoleClient()

  // Who, and which event, first: the admin layout renders in parallel with this
  // page, so its redirect alone doesn't stop the guarded loaders below throwing
  // "Unauthorized" for a signed-out visitor, a non-admin, or another org's event.
  const [, { data: eventInOrg }] = await Promise.all([
    requireEventAdmin(org, { league: id }),
    db.from('leagues').select('id').eq('id', id).eq('organization_id', org.id).maybeSingle(),
  ])
  if (!eventInOrg) notFound()

  // All data fetches use the service role client — RLS on these tables requires
  // app.current_org_id to be set in the Postgres session, which the session
  // client does not provide. The service role bypasses RLS, and org scoping is
  // enforced by the explicit .eq('organization_id', org.id) filters below.
  const [
    { data: league },
    { count: regCount },
    { count: teamCount },
    { count: gameCount },
    { data: waivers },
    { data: ruleTemplates },
    organizersData,
    hasEarlyBird,
    merchOrders,
    leagueDocuments,
    canCoOrganizers,
    canPaymentPlans,
    adminDocuments,
    scorekeepers,
  ] = await Promise.all([

    db.from('leagues').select('*').eq('id', id).eq('organization_id', org.id).single(),

    db.from('registrations').select('*', { count: 'exact', head: true }).eq('league_id', id).eq('organization_id', org.id),

    db.from('teams').select('*', { count: 'exact', head: true }).eq('league_id', id).eq('organization_id', org.id),

    db.from('games').select('*', { count: 'exact', head: true }).eq('league_id', id).eq('organization_id', org.id),

    db.from('waivers').select('id, title, version').eq('organization_id', org.id).order('created_at', { ascending: false }),

    db.from('league_rule_templates').select('id, title, content').eq('organization_id', org.id).order('created_at', { ascending: false }),
    getLeagueOrganizers(id),
    canAccess(org.id, 'early_bird_pricing'),
    getMerchandiseOrders(id),
    getLeagueDocuments(id),
    canAccess(org.id, 'co_organizers'),
    canAccess(org.id, 'payment_plans'),
    listAdminDocuments(org.id, id),
    listEventScorekeepers(id),
  ])

  if (!league) notFound()

  // Determine if current user is an org_admin (controls edit access on organizers panel)
  const { data: { user: currentUser } } = await supabase.auth.getUser()

  const { data: currentMember } = currentUser
    ? await db.from('org_members').select('role').eq('organization_id', org.id).eq('user_id', currentUser.id).single()
    : { data: null }
  const isOrgAdmin = currentMember?.role === 'org_admin'

  // Fetch existing payment plan for this league (only when feature is available and event is team-based)
  const isTeamBased = (league as { league_type?: string }).league_type === 'team'
  let existingPaymentPlan: { id?: string; name: string; installments: number; interval_days: number; upfront_percent: number; enabled: boolean } | null = null
  if (canPaymentPlans && isTeamBased) {

    const { data: planRow } = await db
      .from('payment_plans')
      .select('id, name, installments, interval_days, upfront_percent, enabled')
      .eq('league_id', id)
      .eq('organization_id', org.id)
      .maybeSingle()
    existingPaymentPlan = planRow ?? null
  }

  const transition = statusFlow[league.status]

  async function changeStatus() {
    'use server'
    if (!transition) return
    await updateLeagueStatus(id, transition.next)
  }

  async function setStatus(formData: FormData) {
    'use server'
    const newStatus = formData.get('status') as LeagueStatus
    if (!newStatus) return
    await updateLeagueStatus(id, newStatus)
  }

  return (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
      {/* Stats row */}
      <div className="md:col-span-3 grid grid-cols-3 gap-4">
        {[
          { label: 'Registrations', value: regCount ?? 0, href: `/admin/events/${id}/registrations` },
          { label: 'Teams', value: teamCount ?? 0, href: `/admin/events/${id}/teams` },
          { label: 'Games', value: gameCount ?? 0, href: `/admin/events/${id}/schedule` },
        ].map((stat) => (
          <a key={stat.label} href={stat.href} className="bg-white rounded-lg border p-4 hover:shadow-sm transition-shadow">
            <p className="text-sm text-gray-500">{stat.label}</p>
            <p className="text-3xl font-bold mt-1">{stat.value}</p>
          </a>
        ))}
      </div>

      {/* Details */}
      <div className="md:col-span-2 bg-white rounded-lg border p-5">
        {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
        {isOrgAdmin && <EditEventForm league={league as any} waivers={waivers ?? []} ruleTemplates={ruleTemplates ?? []} hasEarlyBird={hasEarlyBird} timeZone={timeZone} />}
        <dl className="space-y-3 text-sm mt-4">
          <Row label="Sport" value={league.sport ?? '—'} />
          {league.age_group && <Row label="Age Group" value={league.age_group} />}
          <Row label="Price" value={formatEventPrice(league)} />
          <Row label="Payment Mode" value={league.payment_mode.replace('_', ' ')} />
          <Row label="Team Size" value={`${league.min_team_size ?? 1}–${league.max_team_size ?? '∞'} players`} />
          {league.max_teams && <Row label="Max Teams" value={String(league.max_teams)} />}
          {league.max_participants && <Row label="Max Participants" value={String(league.max_participants)} />}
          <Row label="Join Policy" value={(league.team_join_policy ?? 'open').replace('_', ' ')} />
          {league.venue_name && <Row label="Venue" value={league.venue_name} />}
          {league.venue_address && (
            <div className="flex justify-between items-center">
              <dt className="text-gray-500 text-sm">Address</dt>
              <dd className="font-medium text-sm flex items-center gap-2">
                <span>{league.venue_address}</span>
                <MapLink
                  address={league.venue_address}
                  title="Open in maps"
                  className="shrink-0 text-gray-500 hover:text-blue-600 transition-colors"
                >
                  <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                      d="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z" />
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                      d="M15 11a3 3 0 11-6 0 3 3 0 016 0z" />
                  </svg>
                </MapLink>
              </dd>
            </div>
          )}
          {league.season_start_date && (
            <Row label="Season Start" value={formatDateOnly(league.season_start_date, { month: 'long', day: 'numeric', year: 'numeric' })} />
          )}
          {league.season_end_date && (
            <Row label="Season End" value={formatDateOnly(league.season_end_date, { month: 'long', day: 'numeric', year: 'numeric' })} />
          )}
          {league.registration_opens_at && (
            <Row label="Reg Opens" value={new Date(league.registration_opens_at).toLocaleString('en-CA', { dateStyle: 'medium', timeStyle: 'short', timeZone })} />
          )}
          {league.registration_closes_at && (
            <Row label="Reg Closes" value={new Date(league.registration_closes_at).toLocaleString('en-CA', { dateStyle: 'medium', timeStyle: 'short', timeZone })} />
          )}
        </dl>
        {league.description && (
          <div className="mt-4 pt-4 border-t">
            <p className="text-xs font-medium text-gray-500 uppercase tracking-wide mb-1">Description</p>
            <RichTextContent content={league.description} className="text-sm text-gray-700" />
          </div>
        )}
      </div>

      {/* Sidebar */}
      <div className="space-y-4">
        {/* Logo upload */}
        <EventLogoUpload
          leagueId={id}
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          logoUrl={(league as any).logo_url ?? null}
          sport={league.sport ?? null}
          name={league.name}
        />

        {/* Event Info (documents) */}
        {isOrgAdmin && (
          <div className="bg-white rounded-lg border p-5">
            <div className="mb-4">
              <h2 className="font-semibold text-sm">Event Info</h2>
              <p className="text-xs text-gray-500 mt-0.5">
                PDF files players can download from the event page. Drag to reorder.
              </p>
            </div>
            <LeagueDocumentsManager leagueId={id} initialDocuments={leagueDocuments} />
          </div>
        )}

        {/* Admin documents (private: permits, insurance, contracts) */}
        <AdminDocumentsCard leagueId={id} initialDocuments={adminDocuments} />

        {/* Organizers */}
        <OrganizersPanel
          leagueId={id}
          organizers={organizersData.organizers}
          availableAdmins={organizersData.availableAdmins}
          isOrgAdmin={isOrgAdmin && canCoOrganizers}
        />

        {/* Scorekeepers — volunteers who only enter scores (shown to whoever runs this event) */}
        {!scorekeepers.error && <ScorekeepersPanel leagueId={id} initialRows={scorekeepers.rows} />}

        {/* Merchandise summary — only rendered when there are orders */}
        <MerchSummaryWidget orders={merchOrders} leagueId={id} />

        {/* Payment Plan — team-based events, Club tier only */}
        {isTeamBased && isOrgAdmin && (
          canPaymentPlans ? (
            <PaymentPlanConfig leagueId={id} existing={existingPaymentPlan} />
          ) : (
            <div className="bg-white rounded-lg border p-5">
              <h2 className="font-semibold text-sm mb-1">Payment Plan</h2>
              <p className="text-xs text-gray-500 mb-3">
                Let players pay their registration fee in instalments over time.
              </p>
              <div className="rounded-md bg-amber-50 border border-amber-200 px-3 py-2.5 text-xs text-amber-800">
                <InlineIcon icon={CreditCard} />Payment plans are available on the <strong>Club</strong> plan.{' '}
                <a href="/admin/settings/billing" className="underline font-medium">Upgrade to unlock</a>
              </div>
            </div>
          )
        )}

        {isOrgAdmin && (
          <div className="bg-white rounded-lg border p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold text-sm">Event Status</h2>
              <StatusBadge status={league.status} />
            </div>

            {/* Quick-advance button */}
            {transition && (
              <form action={changeStatus}>
                <SubmitButton
                  pendingLabel="Updating…"
                  className="press w-full min-h-10 rounded-md text-sm font-semibold bg-brand-primary text-on-brand hover:opacity-90"
                  confirm={transition.next === 'archived'
                    ? { title: 'Archive this event?', message: 'It moves out of the active lists and off the public site. You can restore it later.', confirmLabel: 'Archive' }
                    : undefined}
                >
                  {transition.label} →
                </SubmitButton>
              </form>
            )}

            {/* Manual override */}
            <form action={setStatus} className="space-y-2">
              <p className="text-xs text-gray-500">Set manually</p>
              <div className="flex gap-2">
                <select
                  name="status"
                  defaultValue={league.status}
                  className="flex-1 border rounded-md px-2 py-1.5 text-sm text-gray-700 bg-white"
                >
                  {([ 'draft', 'registration_open', 'active', 'completed', 'archived' ] as LeagueStatus[]).map((s) => (
                    <option key={s} value={s}>{eventStatusLabel(s)}</option>
                  ))}
                </select>
                <SubmitButton
                  pendingLabel="Setting…"
                  className="press min-h-9 px-3 rounded-md text-sm font-medium border border-gray-300 hover:bg-gray-50"
                  confirmIf={{ field: 'status', value: 'archived', title: 'Archive this event?', message: 'It moves out of the active lists and off the public site. You can restore it later.', confirmLabel: 'Archive' }}
                >
                  Set
                </SubmitButton>
              </div>
            </form>
          </div>
        )}
        {/* Stats visibility — only for team-based events that have stat support */}
        {(league.league_type === 'team' || league.league_type === 'tournament') && isOrgAdmin && (
          <StatsVisibilityToggle
            leagueId={id}
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            initialValue={(league as any).stats_public ?? false}
          />
        )}

        <div className="bg-white rounded-lg border p-5">
          <h2 className="font-semibold text-sm mb-2">URL Slug</h2>
          <code className="text-xs bg-gray-50 border rounded px-2 py-1.5 block break-all">{league.slug}</code>
        </div>

        {isOrgAdmin && (
          <div className="bg-white rounded-lg border p-5">
            <h2 className="font-semibold text-sm mb-3 text-red-600">Danger Zone</h2>
            <DeleteEventButton leagueId={league.id} eventName={league.name} />
          </div>
        )}

      </div>
    </div>
  )
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between">
      <dt className="text-gray-500">{label}</dt>
      <dd className="font-medium capitalize">{value}</dd>
    </div>
  )
}

function StatusBadge({ status }: { status: string }) {
  return <StatusChip kind="event" status={status} />
}
