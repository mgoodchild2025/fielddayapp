/**
 * Loading team jersey orders and deciding who may touch them. Plain module
 * (not server actions): callers get rows only through the access checks here.
 */
import { headers } from 'next/headers'
import { assertOrgAdmin } from '@/lib/auth'
import { canAccess } from '@/lib/features'
import { getCurrentOrg } from '@/lib/tenant'
import { createServerClient } from '@/lib/supabase/server'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { withQuote, type JerseyLine, type JerseyLogo, type JerseyProduct, type JerseyQuote, type JerseyStatus, type LogoSpot } from '@/lib/jersey'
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
  colour: string
  printColour: string
  logoSpot: LogoSpot | null
  logo: JerseyLogo | null
  /** Changes with each upload, so a new logo is never the browser's cached old one. */
  logoVersion: string | null
  notes: string | null
  askedAt: string | null
  submittedAt: string | null
  reopenedAt: string | null
  /** The jersey, with the terms frozen at submission once submitted. */
  product: JerseyProduct
  lines: JerseyLine[]
}

export function toProduct(r: Tables['jersey_products']['Row']): JerseyProduct {
  return {
    id: r.id, name: r.name, description: r.description, sizeChartUrl: r.size_chart_url, priceCents: r.price_cents,
    colours: (r.colours ?? []) as unknown as JerseyProduct['colours'],
    printColours: (r.print_colours ?? []) as unknown as JerseyProduct['printColours'],
    sizes: (r.sizes ?? []) as unknown as JerseyProduct['sizes'],
    logoSpots: r.logo_spots as LogoSpot[],
    hasFrontNumber: r.has_front_number, hasBackName: r.has_back_name, hasBackNumber: r.has_back_number,
    minQuantity: r.min_quantity, orderDeadline: r.order_deadline, leagueIds: r.league_ids, isActive: r.is_active,
  }
}

export function toLine(r: Tables['team_jersey_lines']['Row']): JerseyLine {
  return { id: r.id, userId: r.user_id, label: r.label, printName: r.print_name, number: r.number, size: r.size, confirmed: !!r.confirmed_at }
}

export function toOrder(r: OrderRow, product: JerseyProduct, lines: JerseyLine[]): JerseyOrder {
  return {
    id: r.id, teamId: r.team_id, teamName: r.team_name, eventName: r.event_name, status: r.status as JerseyStatus,
    colour: r.colour, printColour: r.print_colour, logoSpot: r.logo_spot as LogoSpot | null,
    logo: r.logo_path
      ? { fileName: r.logo_file_name, type: r.logo_type, width: r.logo_width, height: r.logo_height, hasBackground: r.logo_has_background, canPreview: !!r.logo_preview_path }
      : null,
    logoVersion: r.logo_path ? r.logo_path.split('/').pop()!.slice(0, 8) : null,
    notes: r.notes, askedAt: r.asked_at, submittedAt: r.submitted_at, reopenedAt: r.reopened_at,
    product: withQuote(product, r.quote as unknown as JerseyQuote | null), lines,
  }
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
  return product ? toOrder(row, toProduct(product), (lines ?? []).map(toLine)) : null
}

export async function loadJerseyOrder(db: Db, orgId: string, orderId: string): Promise<JerseyOrder | null> {
  if (!UUID.test(orderId)) return null
  const { data } = await db.from('team_jersey_orders').select('*').eq('id', orderId).eq('organization_id', orgId).maybeSingle()
  return data ? complete(db, orgId, data) : null
}

/** The team's live order (at most one isn't cancelled). */
export async function loadTeamJerseyOrder(db: Db, orgId: string, teamId: string): Promise<JerseyOrder | null> {
  const { data } = await db.from('team_jersey_orders').select('*')
    .eq('team_id', teamId).eq('organization_id', orgId).neq('status', 'cancelled').maybeSingle()
  return data ? complete(db, orgId, data) : null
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
  if (!row || (!a.isMember && !a.isManager)) return { error: 'Order not found.' }
  return { ...a, row }
}
