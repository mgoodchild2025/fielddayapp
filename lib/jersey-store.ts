/**
 * Loading team jersey orders and deciding who may touch them. Plain module
 * (not server actions): callers get rows only through the access checks here.
 */
import { headers } from 'next/headers'
import { assertOrgAdmin } from '@/lib/auth'
import { canAccess } from '@/lib/features'
import { payOptions } from '@/lib/jersey-pay'
import { getOrgTaxRates } from '@/lib/tax'
import { getCurrentOrg } from '@/lib/tenant'
import { createServerClient } from '@/lib/supabase/server'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { isLettering, LETTERING_IDS, type LetteringId } from '@/lib/jersey-lettering'
import { asSingle, cleanNumber, defaultPrintName, matchSize, NUMBER_OUTLINES, readPrintSizes, withOutline, withQuote, type NumberOutline, type JerseyLine, type JerseyLogo, type JerseyProduct, type JerseyQuote, type JerseyStatus, type LogoSpot } from '@/lib/jersey'
import type { Database } from '@/types/database'

export type Db = ReturnType<typeof createServiceRoleClient>
type Tables = Database['public']['Tables']
export type OrderRow = Tables['team_jersey_orders']['Row']

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface JerseyOrder {
  id: string
  teamId: string | null
  teamName: string
  eventName: string | null
  status: JerseyStatus
  /** One player's own shirt, not the team's order. */
  isSingle: boolean
  buyerName: string | null
  /** 'players': the captain sets the design and everyone orders their own. */
  payMode: 'captain' | 'players'
  colour: string
  printColour: string
  lettering: LetteringId
  outline: NumberOutline
  /** Only with a second-colour outline. */
  outlineColour: string | null
  logoSpot: LogoSpot | null
  logo: JerseyLogo | null
  /** Changes with each upload, so a new logo is never the browser's cached old one. */
  logoVersion: string | null
  notes: string | null
  askedAt: string | null
  submittedAt: string | null
  reopenedAt: string | null
  pay: {
    /** Frozen when the order goes in; null before (and on orders from before payments). */
    dueCents: number | null
    dueTaxCents: number
    paidCents: number | null
    paidAt: string | null
    refundedCents: number
    method: string | null
  }
  /** What a paid order's shirts came to before tax; null while unpaid. */
  paidTotalCents: number | null
  /** The jersey, with the terms frozen at submission once submitted. */
  product: JerseyProduct
  /** The shirts to print: everything that counts, prices or exports reads this. */
  lines: JerseyLine[]
  /** Players who said they don't want one. */
  declined: JerseyLine[]
}

const outlineOf = (v: string | null | undefined): NumberOutline => NUMBER_OUTLINES.find((o) => o === v) ?? 'none'

export function toProduct(r: Tables['jersey_products']['Row']): JerseyProduct {
  const lettering = (r.lettering ?? LETTERING_IDS).filter(isLettering)
  return {
    id: r.id, name: r.name, description: r.description, sizeChartUrl: r.size_chart_url, priceCents: r.price_cents,
    colours: (r.colours ?? []) as unknown as JerseyProduct['colours'],
    printColours: (r.print_colours ?? []) as unknown as JerseyProduct['printColours'],
    sizes: (r.sizes ?? []) as unknown as JerseyProduct['sizes'],
    logoSpots: r.logo_spots as LogoSpot[],
    hasFrontNumber: r.has_front_number, hasBackName: r.has_back_name, hasBackNumber: r.has_back_number,
    minQuantity: r.min_quantity, singlePriceCents: r.single_price_cents ?? null, orderDeadline: r.order_deadline, leagueIds: r.league_ids, isActive: r.is_active,
    payInstructions: r.pay_instructions ?? null,
    lettering: lettering.length > 0 ? lettering : [LETTERING_IDS[0]], printSizes: readPrintSizes(r.print_sizes), printNotes: r.print_notes ?? null,
    outlines: NUMBER_OUTLINES.filter((o) => (r.number_outlines ?? ['none']).includes(o)), outlineExtraCents: r.outline_extra_cents ?? 0,
  }
}

export function toLine(r: Tables['team_jersey_lines']['Row']): JerseyLine {
  return { id: r.id, userId: r.user_id, label: r.label, printName: r.print_name, number: r.number, size: r.size, confirmed: !!r.confirmed_at }
}

export function toOrder(r: OrderRow, product: JerseyProduct, rows: Tables['team_jersey_lines']['Row'][]): JerseyOrder {
  const terms = withQuote(product, r.quote as unknown as JerseyQuote | null)
  return {
    id: r.id, teamId: r.team_id, teamName: r.team_name, eventName: r.event_name, status: r.status as JerseyStatus,
    isSingle: r.is_single, buyerName: r.buyer_name, payMode: r.pay_mode === 'players' ? 'players' : 'captain',
    colour: r.colour, printColour: r.print_colour, lettering: isLettering(r.lettering) ? r.lettering : terms.lettering[0],
    outline: outlineOf(r.number_outline), outlineColour: r.number_outline === 'second' ? r.outline_colour : null, logoSpot: r.logo_spot as LogoSpot | null,
    logo: r.logo_path
      ? { fileName: r.logo_file_name, type: r.logo_type, width: r.logo_width, height: r.logo_height, hasBackground: r.logo_has_background, canPreview: !!r.logo_preview_path }
      : null,
    logoVersion: r.logo_path ? r.logo_path.split('/').pop()!.slice(0, 8) : null,
    notes: r.notes, askedAt: r.asked_at, submittedAt: r.submitted_at, reopenedAt: r.reopened_at,
    pay: { dueCents: r.due_cents ?? null, dueTaxCents: r.due_tax_cents ?? 0, paidCents: r.paid_cents ?? null, paidAt: r.paid_at ?? null, refundedCents: r.refunded_cents ?? 0, method: r.pay_method ?? null },
    paidTotalCents: r.paid_at ? (r.quote as unknown as JerseyQuote | null)?.totalCents ?? null : null,
    product: terms,
    // When everyone orders their own, the roster isn't an order (it comes back if the captain changes their mind).
    lines: r.pay_mode === 'players' ? [] : rows.filter((l) => !l.declined_at).map(toLine),
    declined: r.pay_mode === 'players' ? [] : rows.filter((l) => l.declined_at).map(toLine),
  }
}

const termsFor = (row: OrderRow, p: JerseyProduct) => withOutline(row.is_single ? asSingle(p) : p, outlineOf(row.number_outline))

/** The jersey an order is on: its frozen terms once it has any, else today's setup. */
export async function loadOrderProduct(db: Db, orgId: string, row: OrderRow): Promise<JerseyProduct | null> {
  const { data } = await db.from('jersey_products').select('*').eq('id', row.product_id).eq('organization_id', orgId).maybeSingle()
  return data ? withQuote(termsFor(row, toProduct(data)), row.quote as unknown as JerseyQuote | null) : null
}

export async function loadJerseyProducts(db: Db, orgId: string): Promise<JerseyProduct[]> {
  const { data } = await db.from('jersey_products').select('*').eq('organization_id', orgId).order('created_at', { ascending: true })
  return (data ?? []).map(toProduct)
}

async function complete(db: Db, orgId: string, row: OrderRow): Promise<JerseyOrder | null> {
  const [{ data: product }, { data: lines }] = await Promise.all([
    db.from('jersey_products').select('*').eq('id', row.product_id).eq('organization_id', orgId).maybeSingle(),
    db.from('team_jersey_lines').select('*').eq('order_id', row.id).eq('organization_id', orgId)
      .order('created_at', { ascending: true }).order('label', { ascending: true }),
  ])
  return product ? toOrder(row, termsFor(row, toProduct(product)), lines ?? []) : null
}

export async function loadJerseyOrder(db: Db, orgId: string, orderId: string): Promise<JerseyOrder | null> {
  if (!UUID.test(orderId)) return null
  const { data } = await db.from('team_jersey_orders').select('*').eq('id', orderId).eq('organization_id', orgId).maybeSingle()
  return data ? complete(db, orgId, data) : null
}

/** The team's live order (at most one isn't cancelled). */
export async function loadTeamJerseyOrder(db: Db, orgId: string, teamId: string): Promise<JerseyOrder | null> {
  const { data } = await db.from('team_jersey_orders').select('*')
    .eq('team_id', teamId).eq('organization_id', orgId).eq('is_single', false).neq('status', 'cancelled').maybeSingle()
  return data ? complete(db, orgId, data) : null
}

/** A player's own shirts for this team, newest first. */
export async function loadMySingles(db: Db, orgId: string, teamId: string, userId: string): Promise<JerseyOrder[]> {
  const { data } = await db.from('team_jersey_orders').select('*').eq('team_id', teamId).eq('organization_id', orgId)
    .eq('is_single', true).eq('created_by', userId).neq('status', 'cancelled').order('created_at', { ascending: false }).limit(20)
  return (await Promise.all((data ?? []).map((r) => complete(db, orgId, r)))).filter((o): o is JerseyOrder => !!o)
}

export interface TeamSingle { id: string; userId: string | null; name: string; status: JerseyStatus; printName: string | null; number: string | null; size: string | null }

/** Shirts players have ordered on their own (sent in, not half-finished): for the captain, and to spot taken numbers. */
export async function loadTeamSingles(db: Db, orgId: string, teamId: string): Promise<TeamSingle[]> {
  const { data } = await db.from('team_jersey_orders').select('id, created_by, buyer_name, status, team_jersey_lines(print_name, number, size)')
    .eq('team_id', teamId).eq('organization_id', orgId).eq('is_single', true)
    .in('status', ['submitted', 'ordered', 'ready', 'delivered']).order('created_at', { ascending: true }).limit(200)
  return (data ?? []).map((r) => {
    const l = r.team_jersey_lines[0]
    return { id: r.id, userId: r.created_by, name: r.buyer_name ?? 'Player', status: r.status as JerseyStatus, printName: l?.print_name ?? null, number: l?.number ?? null, size: l?.size ?? null }
  })
}

/** How this club's orders can be paid: for the screens; the actions work it out again. */
export async function loadPayContext(db: Db, orgId: string, product: JerseyProduct) {
  const [{ data: pay }, rates] = await Promise.all([
    db.from('org_payment_settings').select('stripe_secret_key, shop_payment_mode, manual_payment_instructions, registration_manual_instructions').eq('organization_id', orgId).maybeSingle(),
    getOrgTaxRates(db, orgId),
  ])
  return {
    rates,
    options: payOptions({
      hasStripe: !!pay?.stripe_secret_key, shopMode: pay?.shop_payment_mode, productInstructions: product.payInstructions,
      shopInstructions: pay?.manual_payment_instructions, registrationInstructions: pay?.registration_manual_instructions,
    }),
  }
}

export interface JerseyAccess {
  org: Awaited<ReturnType<typeof getCurrentOrg>>
  db: Db
  userId: string
  /** On the team (any role). */
  isMember: boolean
  /** Captain or coach of the team, or an admin: runs the order. */
  isManager: boolean
  isAdmin: boolean
}

/**
 * Who the caller is to this team, on this club's site. `teamId` null (the
 * team was deleted) leaves only admins. Returns an error when jerseys aren't
 * on the club's plan.
 */
export async function jerseyAccess(teamId: string | null): Promise<JerseyAccess | { error: string }> {
  const org = await getCurrentOrg(await headers())
  const supabase = await createServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Please sign in again.' }
  if (teamId !== null && !UUID.test(teamId)) return { error: 'Team not found.' }
  if (!(await canAccess(org.id, 'merchandise_shop'))) return { error: "Jersey orders aren't available on this site." }

  const db = createServiceRoleClient()
  const [admin, { data: member }] = await Promise.all([
    assertOrgAdmin(org),
    teamId
      ? db.from('team_members').select('role').eq('team_id', teamId).eq('organization_id', org.id)
          .eq('user_id', user.id).eq('status', 'active').maybeSingle()
      : Promise.resolve({ data: null as { role: string } | null }),
  ])
  const isAdmin = !admin.error
  return {
    org, db, userId: user.id, isAdmin,
    isMember: !!member,
    isManager: isAdmin || ['captain', 'coach'].includes(member?.role ?? ''),
  }
}

/** The order's row plus the caller's access to it. Someone else's order reads as not found. */
export async function orderAccess(orderId: string): Promise<(JerseyAccess & { row: OrderRow }) | { error: string }> {
  if (!UUID.test(orderId)) return { error: 'Order not found.' }
  const org = await getCurrentOrg(await headers())
  const { data: row } = await createServiceRoleClient()
    .from('team_jersey_orders').select('*').eq('id', orderId).eq('organization_id', org.id).maybeSingle()
  const a = await jerseyAccess(row?.team_id ?? null)
  if ('error' in a) return a
  if (!row || (!a.isMember && !a.isManager && !(row.is_single && row.created_by === a.userId))) return { error: 'Order not found.' }
  // A player's own shirt is theirs and the club's, not the captain's.
  if (row.is_single) {
    const own = row.created_by === a.userId
    return own || a.isAdmin ? { ...a, isManager: true, row } : { error: 'Order not found.' }
  }
  return { ...a, row }
}

/** Name, number and size to start with, from what the players already told us. */
export async function prefillRows(db: Db, orgId: string, product: JerseyProduct, people: { userId: string; name: string }[]) {
  const ids = people.map((p) => p.userId)
  if (ids.length === 0) return []
  const [{ data: bios }, { data: details }] = await Promise.all([
    db.from('player_bios').select('user_id, jersey_number').eq('organization_id', orgId).in('user_id', ids),
    db.from('player_details').select('user_id, t_shirt_size').eq('organization_id', orgId).in('user_id', ids),
  ])
  const numberOf = new Map((bios ?? []).map((b) => [b.user_id, b.jersey_number]))
  const sizeOf = new Map((details ?? []).map((d) => [d.user_id, d.t_shirt_size]))
  return people.map((p) => ({
    user_id: p.userId,
    label: p.name.slice(0, 80),
    print_name: defaultPrintName(p.name),
    number: cleanNumber(numberOf.get(p.userId)),
    size: matchSize(sizeOf.get(p.userId), product.sizes),
  }))
}

export async function prefillJersey(...args: Parameters<typeof prefillRows>) {
  return (await prefillRows(...args)).map((r) => ({ printName: r.print_name, number: r.number, size: r.size }))
}
