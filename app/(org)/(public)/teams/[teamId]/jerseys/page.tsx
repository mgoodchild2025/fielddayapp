import { headers } from 'next/headers'
import { notFound } from 'next/navigation'
import { Shirt } from 'lucide-react'
import type { Metadata } from 'next'
import { redirectToLogin } from '@/lib/auth'
import { getCurrentOrg, getOrgTimezone } from '@/lib/tenant'
import { createServerClient } from '@/lib/supabase/server'
import { formatDateOnly } from '@/lib/format-time'
import { formatDollars } from '@/lib/money'
import { jerseyDue } from '@/lib/jersey-pay'
import { settleTeamCheckout } from '@/lib/payments/jersey-sessions'
import { JerseyPayment, JerseyTotal } from '@/components/jerseys/jersey-payment'
import { teamLogoPath } from '@/lib/team-carryover'
import { countBySize, dayInTimezone, offeredTo, pastDeadline } from '@/lib/jersey'
import { lookOf } from '@/lib/jersey-look'
import { jerseyAccess, loadJerseyProducts, loadPayContext, loadTeamJerseyOrder } from '@/lib/jersey-store'
import { JerseyGallery } from '@/components/jerseys/jersey-gallery'
import { JerseyOrderEditor } from '@/components/jerseys/jersey-order-editor'
import { JerseyStart } from '@/components/jerseys/jersey-start'
import { JerseyStatusPill } from '@/components/jerseys/jersey-status'
import { MyJersey, NoJersey } from '@/components/jerseys/my-jersey'
import { OrgNav } from '@/components/layout/org-nav'
import { Footer } from '@/components/layout/footer'
import { BackLink } from '@/components/ui/back-link'
import { EmptyState } from '@/components/ui/empty-state'

export const metadata: Metadata = { title: 'Team jerseys' }

/** The team's jersey order. Captains run it; players check their own shirt. */
export default async function TeamJerseysPage({ params, searchParams }: {
  params: Promise<{ teamId: string }>
  searchParams: Promise<{ checkout?: string }>
}) {
  const [{ teamId }, { checkout }] = await Promise.all([params, searchParams])
  const org = await getCurrentOrg(await headers())
  const { data: { user } } = await (await createServerClient()).auth.getUser()
  if (!user) return redirectToLogin()
  const a = await jerseyAccess(teamId)
  if ('error' in a || (!a.isMember && !a.isManager)) notFound()

  // Back from Stripe (or a checkout left open): settle it before showing the
  // order, so a payment shows as paid even if the webhook is late.
  if (a.isManager) await settleTeamCheckout(a.db, org.id, teamId, checkout === 'cancelled')

  const [{ data: branding }, { data: team }, order, products, tz] = await Promise.all([
    a.db.from('org_branding').select('logo_url').eq('organization_id', org.id).maybeSingle(),
    a.db.from('teams').select('id, name, logo_url, league_id').eq('id', teamId).eq('organization_id', org.id).maybeSingle(),
    loadTeamJerseyOrder(a.db, org.id, teamId),
    loadJerseyProducts(a.db, org.id),
    getOrgTimezone(org.id),
  ])
  if (!team) notFound()
  const today = dayInTimezone(tz)
  const open = products.filter((p) => offeredTo(p, team.league_id) && !pastDeadline(p.orderDeadline, today))
  const collecting = order?.status === 'collecting'
  const mine = order?.lines.find((l) => l.userId === user.id) ?? null
  const declined = order?.declined.find((l) => l.userId === user.id) ?? null

  let notOnOrder: { userId: string; name: string }[] = []
  if (order && collecting && a.isManager) {
    const { data: members } = await a.db.from('team_members')
      .select('user_id, profile:profiles!team_members_user_id_fkey(full_name)')
      .eq('team_id', teamId).eq('organization_id', org.id).eq('status', 'active')
    const on = new Set([...order.lines, ...order.declined].map((l) => l.userId))
    notOnOrder = (members ?? []).flatMap((m) => {
      const profile = Array.isArray(m.profile) ? m.profile[0] : m.profile
      return m.user_id && !on.has(m.user_id) ? [{ userId: m.user_id, name: profile?.full_name ?? 'Player' }] : []
    })
  }
  const pay = order && a.isManager ? await loadPayContext(a.db, org.id, order.product) : null
  const due = order && pay ? jerseyDue(order.product, order.lines, pay.rates) : null

  return (
    <div className="min-h-dvh flex flex-col" style={{ backgroundColor: 'var(--brand-bg)' }}>
      <OrgNav org={org} logoUrl={branding?.logo_url ?? null} />
      <main id="main" tabIndex={-1} className="flex-1 flex flex-col focus:outline-none">
        <div className="mx-auto w-full max-w-3xl space-y-4 px-4 py-6 sm:px-6 sm:py-10">
          <div>
            <BackLink fallbackHref={`/teams/${teamId}`} fallbackLabel={team.name} />
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-2xl font-bold" style={{ fontFamily: 'var(--brand-heading-font)' }}>Team jerseys</h1>
              {order && <JerseyStatusPill status={order.status} />}
            </div>
            {order && <p className="text-sm text-gray-500">{order.product.name}</p>}
          </div>

          {order && !collecting && pay && due && (
            <JerseyPayment
              orderId={order.id} waiting={order.status === 'checkout'} owedCents={order.pay.dueCents ?? due.totalCents}
              canCard={pay.options.card} instructions={pay.options.instructions}
              paidText={!order.pay.paidAt ? null : order.pay.paidCents === 0 ? 'Nothing to pay' : [
                `Paid ${formatDollars(order.pay.paidCents ?? 0)} on ${new Date(order.pay.paidAt).toLocaleDateString('en-CA', { month: 'long', day: 'numeric', timeZone: tz })}`,
                order.pay.refundedCents > 0 && `${formatDollars(order.pay.refundedCents)} refunded`,
              ].filter(Boolean).join(' · ')}
            />
          )}

          {order && mine && (
            <MyJersey key={`${mine.id}-${order.status}`} orderId={order.id} line={mine} product={order.product} look={lookOf(order)} open={collecting} canDecline={collecting && !order.pay.paidAt} />
          )}
          {order && declined && <NoJersey orderId={order.id} lineId={declined.id} canReturn={collecting && !order.pay.paidAt} />}

          {order && collecting && pay && (
            <JerseyOrderEditor
              key={order.id}
              order={order}
              notOnOrder={notOnOrder}
              viewerId={user.id}
              isAdmin={a.isAdmin}
              hasTeamLogo={!!teamLogoPath(team.logo_url, org.id, teamId)}
              rates={pay.rates}
              payBy={pay.options}
              deadlineText={order.product.orderDeadline ? formatDateOnly(order.product.orderDeadline) : null}
              closed={!a.isAdmin && !order.reopenedAt && pastDeadline(order.product.orderDeadline, today)}
            />
          )}

          {order && collecting && !a.isManager && !mine && !declined && (
            <EmptyState icon={Shirt} title="You’re not on this order yet" hint="Ask your captain to add you if you’d like a shirt." />
          )}

          {order && !collecting && due && (
            <section className="rounded-xl border bg-white p-4 sm:p-5" aria-labelledby="jersey-order">
              <h2 id="jersey-order" className="font-semibold">Your order</h2>
              <p className="mt-1 text-sm text-gray-600">
                {order.status === 'checkout' ? 'It’s locked while you pay.' : 'It’s locked now. Ask your organizer to reopen it if something is wrong.'}
              </p>
              <div className="mt-3 grid gap-5 sm:grid-cols-2">
                <JerseyGallery look={lookOf(order)} lines={order.lines} />
                <div>
                  <p className="text-sm text-gray-600">{countBySize(order.product.sizes, order.lines).map((s) => `${s.size} × ${s.count}`).join(', ')}</p>
                  {(order.pay.dueCents ?? due.totalCents) === due.totalCents && <JerseyTotal due={due} shirts={order.lines.length} />}
                  <ul className="mt-2 divide-y text-sm">
                    {order.lines.map((l) => (
                      <li key={l.id} className="flex justify-between gap-3 py-1.5">
                        <span className="min-w-0 truncate">{l.label}</span>
                        <span className="shrink-0 text-gray-600">{[l.printName, l.number, l.size].filter(Boolean).join(' · ')}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </section>
          )}

          {order && !collecting && !a.isManager && !mine && <EmptyState icon={Shirt} title={order.status === 'checkout' ? 'Your captain is paying for the jerseys' : 'Your captain has submitted the jersey order'} />}

          {!order && (a.isManager && open.length > 0 ? (
            <>
              <p className="text-sm text-gray-600">Pick a jersey, then choose colours and a logo. Your players check their own name, number and size.</p>
              <JerseyStart teamId={teamId} products={open.map((p) => ({ ...p, deadlineText: p.orderDeadline ? formatDateOnly(p.orderDeadline) : null }))} />
            </>
          ) : (
            <EmptyState icon={Shirt} title={open.length > 0 ? 'No jersey order yet' : 'No jerseys to order right now'} hint={open.length > 0 ? 'Your captain can start one from this page.' : undefined} />
          ))}
        </div>
      </main>
      <Footer org={org} />
    </div>
  )
}
