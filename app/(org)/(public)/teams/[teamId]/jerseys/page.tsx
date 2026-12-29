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
import { settleTeamCheckouts } from '@/lib/payments/jersey-sessions'
import { SingleJersey } from '@/components/jerseys/single-jersey'
import { TeamSingles } from '@/components/jerseys/open-jersey'
import { JerseyPayment, JerseyTotal } from '@/components/jerseys/jersey-payment'
import { teamLogoPath } from '@/lib/team-carryover'
import { countBySize, dayInTimezone, offeredTo, pastDeadline, asSingle, singlesOpen, withOutline } from '@/lib/jersey'
import { lookOf } from '@/lib/jersey-look'
import { jerseyAccess, loadJerseyProducts, loadMySingles, loadPayContext, loadTeamJerseyOrder, loadTeamSingles, prefillJersey, type Db, type JerseyOrder } from '@/lib/jersey-store'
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

function paidText(pay: JerseyOrder['pay'], timeZone: string): string | null {
  if (!pay.paidAt) return null
  if (pay.paidCents === 0) return 'Nothing to pay'
  return [
    `Paid ${formatDollars(pay.paidCents ?? 0)} on ${new Date(pay.paidAt).toLocaleDateString('en-CA', { month: 'long', day: 'numeric', timeZone })}`,
    pay.refundedCents > 0 && `${formatDollars(pay.refundedCents)} refunded`,
  ].filter(Boolean).join(' · ')
}

async function nameOf(db: Db, userId: string): Promise<string> {
  const { data } = await db.from('profiles').select('full_name').eq('id', userId).maybeSingle()
  return data?.full_name?.trim() || 'Player'
}

/** The team's jersey order. Captains run it; players check their own shirt. */
export default async function TeamJerseysPage({ params, searchParams }: {
  params: Promise<{ teamId: string }>
  searchParams: Promise<{ checkout?: string; order?: string }>
}) {
  const [{ teamId }, { checkout, order: checkoutOrder }] = await Promise.all([params, searchParams])
  const org = await getCurrentOrg(await headers())
  const { data: { user } } = await (await createServerClient()).auth.getUser()
  if (!user) return redirectToLogin()
  const a = await jerseyAccess(teamId)
  if ('error' in a || (!a.isMember && !a.isManager)) notFound()

  // Back from Stripe (or a checkout left open): settle it before showing the
  // order, so a payment shows as paid even if the webhook is late.
  await settleTeamCheckouts(a.db, org.id, teamId, { userId: user.id, isManager: a.isManager }, checkout === 'cancelled' ? checkoutOrder ?? null : null)

  const [{ data: branding }, { data: team }, order, products, tz, singles, teamSingles] = await Promise.all([
    a.db.from('org_branding').select('logo_url').eq('organization_id', org.id).maybeSingle(),
    a.db.from('teams').select('id, name, logo_url, league_id').eq('id', teamId).eq('organization_id', org.id).maybeSingle(),
    loadTeamJerseyOrder(a.db, org.id, teamId),
    loadJerseyProducts(a.db, org.id),
    getOrgTimezone(org.id),
    loadMySingles(a.db, org.id, teamId, user.id),
    loadTeamSingles(a.db, org.id, teamId),
  ])
  if (!team) notFound()
  const today = dayInTimezone(tz)
  const open = products.filter((p) => offeredTo(p, team.league_id) && !pastDeadline(p.orderDeadline, today))
  const collecting = order?.status === 'collecting'
  const mine = order?.lines.find((l) => l.userId === user.id) ?? null
  const declined = order?.declined.find((l) => l.userId === user.id) ?? null

  let notOnOrder: { userId: string; name: string; isCoach: boolean }[] = []
  if (order && collecting && a.isManager) {
    const { data: members } = await a.db.from('team_members')
      .select('user_id, role, profile:profiles!team_members_user_id_fkey(full_name)')
      .eq('team_id', teamId).eq('organization_id', org.id).eq('status', 'active')
    const on = new Set([...order.lines, ...order.declined].map((l) => l.userId))
    notOnOrder = (members ?? []).flatMap((m) => {
      const profile = Array.isArray(m.profile) ? m.profile[0] : m.profile
      return m.user_id && !on.has(m.user_id) ? [{ userId: m.user_id, name: profile?.full_name?.trim() || 'Player', isCoach: m.role === 'coach' }] : []
    })
  }
  // A shirt of their own, in the team's design.
  const live = order ? products.find((p) => p.id === order.product.id) : undefined
  const canOrderOwn = !!order && !!live && a.isMember && singlesOpen(live, order.status, team.league_id)
  const draft = singles.find((o) => o.status === 'collecting') ?? null
  const sent = singles.filter((o) => o.status !== 'collecting')
  const single = draft?.pay.paidAt ? draft.product : live && order ? asSingle(withOutline(live, order.outline)) : null
  const showForm = !!single && !!order && (!!draft?.pay.paidAt || canOrderOwn)
  const ownPay = singles.length > 0 || showForm ? await loadPayContext(a.db, org.id, single ?? order?.product ?? singles[0].product) : null
  let startWith = { printName: '', number: '', size: '', label: '' }
  if (showForm) {
    const l = draft?.lines[0] ?? (await prefillJersey(a.db, org.id, single!, [{ userId: user.id, name: await nameOf(a.db, user.id) }]))[0]
    startWith = { printName: l?.printName ?? '', number: l?.number ?? '', size: l?.size ?? '', label: '' }
  }
  const taken: Record<string, string> = {}
  for (const l of [...(order?.lines ?? []).map((x) => ({ userId: x.userId, name: x.label, number: x.number })), ...teamSingles]) {
    if (l.number && l.userId !== user.id) taken[l.number] ??= l.name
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

          {order && !collecting && order.status !== 'open' && pay && due && (
            <JerseyPayment
              orderId={order.id} waiting={order.status === 'checkout'} owedCents={order.pay.dueCents ?? due.totalCents}
              canCard={pay.options.card} instructions={pay.options.instructions}
              paidText={paidText(order.pay, tz)}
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

          {sent.map((o) => {
            const l = o.lines[0]
            const owed = o.pay.dueCents ?? 0
            return (
              <section key={o.id} className="space-y-3" aria-label="Your own shirt">
                <div className="flex items-center justify-between gap-3 rounded-xl border bg-white px-4 py-3">
                  <p className="min-w-0 text-sm"><span className="block font-medium text-gray-900">Your own shirt</span><span className="block text-gray-500">{[l?.printName, l?.number, l?.size].filter(Boolean).join(' · ')}</span></p>
                  <JerseyStatusPill status={o.status} />
                </div>
                {ownPay && <JerseyPayment orderId={o.id} waiting={o.status === 'checkout'} owedCents={owed} canCard={ownPay.options.card} instructions={ownPay.options.instructions} paidText={paidText(o.pay, tz)} />}
              </section>
            )
          })}
          {showForm && ownPay && !singles.some((o) => o.status === 'checkout') && (
            <SingleJersey
              key={draft?.id ?? `new-${singles.length}`} teamId={teamId} orderId={draft?.id ?? null} product={single!}
              look={lookOf(draft?.pay.paidAt ? draft : order!)} start={startWith} rates={ownPay.rates} payBy={ownPay.options}
              paid={!!draft?.pay.paidAt} taken={taken} folded={!draft && (order!.status !== 'open' || singles.length > 0)}
            />
          )}

          {order && a.isManager && (order.status === 'open' || teamSingles.length > 0) && (
            <TeamSingles orderId={order.id} singles={teamSingles} open={order.status === 'open'} canChangeDesign={order.status === 'open' && teamSingles.length === 0} />
          )}

          {order && collecting && order.payMode === 'players' && !a.isManager && (
            <EmptyState icon={Shirt} title="Your captain is choosing the design" hint="You’ll get an alert when you can order your shirt." />
          )}

          {order && collecting && order.payMode === 'captain' && !a.isManager && !mine && !declined && (
            <EmptyState icon={Shirt} title="You’re not on this order yet" hint="Ask your captain to add you if you’d like a shirt." />
          )}

          {order && !collecting && order.status !== 'open' && due && (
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

          {order && !collecting && order.status !== 'open' && !a.isManager && !mine && <EmptyState icon={Shirt} title={order.status === 'checkout' ? 'Your captain is paying for the jerseys' : 'Your captain has submitted the jersey order'} />}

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
