'use server'

import { randomUUID } from 'node:crypto'
import { headers } from 'next/headers'
import { after } from 'next/server'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { assertOrgAdmin } from '@/lib/auth'
import { canAccess } from '@/lib/features'
import { AUDIT_ACTIONS, getAuditActor, recordAuditLog } from '@/lib/audit'
import { formatDollars } from '@/lib/money'
import { createNotifications } from '@/lib/notify'
import { JERSEY_SESSION_SECONDS, notifyJerseyAdmins, releaseJerseyCheckout, settleJerseyCheckout, stripeForOrg } from '@/lib/payments/jersey-sessions'
import { checkoutRateLimiter } from '@/lib/rate-limit'
import { getOrgTaxRates } from '@/lib/tax'
import { trustedOrigin } from '@/lib/trusted-origin'
import { chargeLines, jerseyDue } from '@/lib/jersey-pay'
import { getCurrentOrg, getOrgTimezone } from '@/lib/tenant'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { teamLogoPath } from '@/lib/team-carryover'
import { webLink } from '@/lib/zod-web-link'
import {
  checkOrder, cleanNumber, cleanPrintName, dayInTimezone, JERSEY_STATUSES, LOGO_SPOTS, makeQuote,
  MAX_LINES, nextStatuses, NUMBER_OUTLINES, offeredTo, outlineColourFor, outlinesOffered, orderName, pastDeadline, PRINT_LIMITS, singlesOpen, type JerseyStatus, type PrintSizes,
} from '@/lib/jersey'
import { LETTERING_IDS } from '@/lib/jersey-lettering'
import { sendJerseyRequests } from '@/lib/jersey-request-send'
import { JERSEY_BUCKET, JERSEY_LOGO_MAX, LOGO_CONTENT_TYPE, LOGO_EXT, processLogo, safeFileName } from '@/lib/jersey-logo'
import { jerseyAccess, loadJerseyOrder, loadOrderProduct, loadPayContext, orderAccess, prefillRows, toProduct, UUID, type Db, type JerseyAccess, type OrderRow } from '@/lib/jersey-store'
import type { Json } from '@/types/database'

type Result = { error: string | null }
const LOCKED = 'This order has been submitted, so it can’t be changed. Ask your organizer to reopen it.'
const NOT_MANAGER = 'Only the captain or coach can do that.'
const FAILED = "Couldn't save that. Try again."

function refresh(teamId: string | null, orderId?: string) {
  if (teamId) {
    revalidatePath(`/teams/${teamId}/jerseys`)
    revalidatePath(`/teams/${teamId}`)
  }
  revalidatePath('/admin/shop/jerseys')
  if (orderId) revalidatePath(`/admin/shop/jerseys/${orderId}`)
}

// ── Admin: jersey setup ───────────────────────────────────────────────────────

async function jerseyAdmin() {
  const org = await getCurrentOrg(await headers())
  // Same people as the rest of Admin → Shop.
  const auth = await assertOrgAdmin(org, ['org_admin'])
  if (auth.error) return { error: auth.error }
  if (!(await canAccess(org.id, 'merchandise_shop'))) return { error: "The shop isn't on your plan." }
  return { org, db: createServiceRoleClient(), userId: auth.userId! }
}

const colour = z.object({ name: z.string().trim().min(1).max(30), hex: z.string().regex(/^#[0-9a-f]{6}$/i) })
const inches = (k: keyof PrintSizes) => z.number().min(PRINT_LIMITS[k][0]).max(PRINT_LIMITS[k][1])
const distinct = (names: string[]) => new Set(names.map((n) => n.toLowerCase())).size === names.length

const productSchema = z.object({
  name: z.string().trim().min(1, 'Give the jersey a name.').max(80),
  description: z.string().trim().max(1000),
  sizeChartUrl: webLink,
  priceCents: z.number().int().min(0).max(100_000),
  colours: z.array(colour).min(1, 'Add at least one shirt colour.').max(40).refine((l) => distinct(l.map((c) => c.name)), 'Two shirt colours have the same name.'),
  printColours: z.array(colour.extend({ code: z.string().trim().max(30).optional().transform((c) => c || undefined) })).min(1, 'Add at least one print colour.').max(20).refine((l) => distinct(l.map((c) => c.name)), 'Two print colours have the same name.'),
  sizes: z.array(z.object({ label: z.string().trim().min(1).max(20), extraCents: z.number().int().min(0).max(50_000), small: z.boolean().optional() }))
    .min(1, 'Add at least one size.').max(40).refine((l) => distinct(l.map((s) => s.label)), 'Two sizes have the same name.'),
  logoSpots: z.array(z.enum(LOGO_SPOTS as unknown as [string, ...string[]])).min(1, 'Pick at least one spot for the logo.').refine(distinct),
  hasFrontNumber: z.boolean(),
  hasBackName: z.boolean(),
  hasBackNumber: z.boolean(),
  minQuantity: z.number().int().min(1).max(500),
  orderDeadline: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  leagueIds: z.array(z.string().regex(UUID)).max(200).nullable(),
  isActive: z.boolean(),
  payInstructions: z.string().trim().max(1000),
  singlePriceCents: z.number().int().min(0).max(100_000).nullable(),
  lettering: z.array(z.enum(LETTERING_IDS as [string, ...string[]])).min(1, 'Pick at least one lettering style.').refine(distinct),
  printSizes: z.object({
    backNumber: inches('backNumber'), frontNumber: inches('frontNumber'), backName: inches('backName'),
    chestLogo: inches('chestLogo'), centreLogo: inches('centreLogo'), outline: inches('outline'), smallPercent: inches('smallPercent'),
  }),
  printNotes: z.string().trim().max(500),
  outlines: z.array(z.enum(NUMBER_OUTLINES as unknown as [string, ...string[]])).min(1, 'Pick at least one outline choice for the numbers.').refine(distinct),
  outlineExtraCents: z.number().int().min(0).max(50_000),
})
export type JerseyProductInput = z.input<typeof productSchema>

export async function saveJerseyProduct(productId: string | null, input: JerseyProductInput): Promise<Result> {
  const a = await jerseyAdmin()
  if ('error' in a) return { error: a.error! }
  if (productId !== null && !UUID.test(productId)) return { error: 'Jersey not found.' }
  const parsed = productSchema.safeParse(input)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    return { error: issue && !/^(Invalid|Too)/.test(issue.message) ? issue.message : 'Check the details and try again.' }
  }
  const d = parsed.data

  // Only this club's own events.
  let leagueIds: string[] | null = null
  if (d.leagueIds) {
    const { data } = d.leagueIds.length > 0
      ? await a.db.from('leagues').select('id').eq('organization_id', a.org.id).in('id', d.leagueIds)
      : { data: [] as { id: string }[] }
    leagueIds = (data ?? []).map((l) => l.id)
    if (leagueIds.length === 0) return { error: 'Pick at least one event, or offer it to every event.' }
  }

  const row = {
    name: d.name, description: d.description || null, size_chart_url: d.sizeChartUrl || null, price_cents: d.priceCents,
    colours: d.colours as Json, print_colours: d.printColours as Json, sizes: d.sizes as Json, logo_spots: d.logoSpots,
    has_front_number: d.hasFrontNumber, has_back_name: d.hasBackName, has_back_number: d.hasBackNumber,
    min_quantity: d.minQuantity, order_deadline: d.orderDeadline, league_ids: leagueIds, is_active: d.isActive,
    pay_instructions: d.payInstructions || null, single_price_cents: d.singlePriceCents,
    lettering: d.lettering, print_sizes: d.printSizes as Json, print_notes: d.printNotes || null,
    number_outlines: d.outlines, outline_extra_cents: d.outlineExtraCents,
  }
  const { data, error } = productId
    ? await a.db.from('jersey_products').update(row).eq('id', productId).eq('organization_id', a.org.id).select('id')
    : await a.db.from('jersey_products').insert({ ...row, organization_id: a.org.id }).select('id')
  if (error) return { error: FAILED }
  if (!data?.length) return { error: 'Jersey not found.' }
  revalidatePath('/admin/shop/jerseys')
  return { error: null }
}

/** Only a jersey nobody has ordered; the rest are turned off instead. */
export async function deleteJerseyProduct(productId: string): Promise<Result> {
  const a = await jerseyAdmin()
  if ('error' in a) return { error: a.error! }
  if (!UUID.test(productId)) return { error: 'Jersey not found.' }
  const { data: used } = await a.db.from('team_jersey_orders').select('id').eq('product_id', productId).eq('organization_id', a.org.id).limit(1)
  if (used?.length) return { error: 'A team has ordered this jersey. Turn it off instead.' }
  const { error } = await a.db.from('jersey_products').delete().eq('id', productId).eq('organization_id', a.org.id)
  if (error) return { error: FAILED }
  revalidatePath('/admin/shop/jerseys')
  return { error: null }
}

export async function setJerseyOrderStatus(orderId: string, status: JerseyStatus): Promise<Result> {
  const a = await jerseyAdmin()
  if ('error' in a) return { error: a.error! }
  if (!UUID.test(orderId) || !JERSEY_STATUSES.includes(status)) return { error: 'Order not found.' }
  const { data: row } = await a.db.from('team_jersey_orders').select('*').eq('id', orderId).eq('organization_id', a.org.id).maybeSingle()
  if (!row) return { error: 'Order not found.' }
  const from = row.status as JerseyStatus
  if (!nextStatuses(from).includes(status)) return { error: 'This order has moved on. Reload the page and try again.' }

  const reopening = status === 'collecting'
  // Nobody may pay for an order that's being changed or called off.
  if (reopening || status === 'cancelled') {
    const closing = await closeCheckout(a.db, a.org.id, row)
    if (closing) { refresh(row.team_id, orderId); return { error: closing } }
  }
  // A paid order keeps its terms: its shirts must still come to what was paid.
  const reopened = {
    status, reopened_at: new Date().toISOString(),
    ...(!row.paid_at && { quote: null, due_cents: null, due_tax_cents: 0 }),
  }
  // Closing the checkout has already opened an order that was waiting on it.
  let write = a.db.from('team_jersey_orders').update(reopening ? reopened : { status }).eq('id', orderId).eq('organization_id', a.org.id)
  write = from === 'checkout' ? write.in('status', ['checkout', 'collecting']) : write.eq('status', from)
  if (reopening || status === 'cancelled') write = row.paid_at ? write.not('paid_at', 'is', null) : write.is('paid_at', null).is('stripe_session_id', null)
  const { data: moved, error } = await write.select('id')
  if (error) return { error: FAILED }
  if (!moved?.length) return { error: 'This order has moved on. Reload the page and try again.' }

  if (reopening && row.submitted_by && row.submitted_by !== a.userId && row.team_id) {
    await createNotifications({
      organization_id: a.org.id, user_id: row.submitted_by, type: 'jersey_order',
      title: '👕 Your jersey order is open again',
      body: `Make your changes to ${row.is_single ? `your ${row.team_name} jersey` : `the ${row.team_name} jerseys`}, then submit the order again.`,
      data: { href: `/teams/${row.team_id}/jerseys`, link_label: 'Open the order', team_id: row.team_id },
    })
  }
  const captain = row.submitted_by ?? row.created_by
  if (status === 'ready' && from === 'ordered' && captain && captain !== a.userId && row.team_id) {
    await createNotifications({
      organization_id: a.org.id, user_id: captain, type: 'jersey_order',
      title: row.is_single ? '👕 Your jersey is ready' : '👕 Your team’s jerseys are ready',
      body: row.is_single ? `Your ${row.team_name} jersey is ready for pickup.` : `The ${row.team_name} jerseys are ready for pickup.`,
      data: { href: `/teams/${row.team_id}/jerseys`, link_label: 'Open the order', team_id: row.team_id },
    })
  }
  refresh(row.team_id, orderId)
  return { error: null }
}

// ── Captain: the order ────────────────────────────────────────────────────────

const one = <T,>(v: T | T[] | null | undefined): T | null => (Array.isArray(v) ? v[0] ?? null : v ?? null)

async function rosterOf(db: Db, orgId: string, teamId: string, roles: string[] | null) {
  let q = db.from('team_members').select('user_id, role, profile:profiles!team_members_user_id_fkey(full_name)')
    .eq('team_id', teamId).eq('organization_id', orgId).eq('status', 'active').not('user_id', 'is', null)
  if (roles) q = q.in('role', roles)
  const { data } = await q
  return (data ?? []).flatMap((m) => (m.user_id ? [{ userId: m.user_id, name: one(m.profile)?.full_name?.trim() || 'Player' }] : []))
}

export async function startJerseyOrder(teamId: string, productId: string): Promise<Result> {
  const a = await jerseyAccess(teamId)
  if ('error' in a) return a
  if (!a.isManager) return { error: NOT_MANAGER }
  if (!UUID.test(productId)) return { error: 'Jersey not found.' }
  const [{ data: team }, { data: p }, tz] = await Promise.all([
    a.db.from('teams').select('id, name, logo_url, league_id, league:leagues!teams_league_id_fkey(name)').eq('id', teamId).eq('organization_id', a.org.id).maybeSingle(),
    a.db.from('jersey_products').select('*').eq('id', productId).eq('organization_id', a.org.id).maybeSingle(),
    getOrgTimezone(a.org.id),
  ])
  if (!team) return { error: 'Team not found.' }
  const product = p ? toProduct(p) : null
  if (!product || !offeredTo(product, team.league_id)) return { error: 'That jersey isn’t available for this team.' }
  if (pastDeadline(product.orderDeadline, dayInTimezone(tz))) return { error: 'The order deadline for this jersey has passed.' }

  const { data: created, error } = await a.db.from('team_jersey_orders').insert({
    organization_id: a.org.id, product_id: product.id, team_id: team.id, team_name: team.name,
    event_name: one(team.league)?.name ?? null,
    colour: product.colours[0].name, print_colour: product.printColours[0].name, logo_spot: product.logoSpots[0], lettering: product.lettering[0], number_outline: outlinesOffered(product)[0],
    outline_colour: outlinesOffered(product)[0] === 'second' ? outlineColourFor(product, product.printColours[0].name, null) : null,
    created_by: a.userId,
  }).select('*').single()
  if (error || !created) {
    return { error: error?.code === '23505' ? 'Your team already has a jersey order. Reload the page to see it.' : FAILED }
  }

  const lines = await prefillRows(a.db, a.org.id, product, (await rosterOf(a.db, a.org.id, teamId, ['captain', 'player'])).slice(0, MAX_LINES))
  if (lines.length > 0) {
    const { error: linesError } = await a.db.from('team_jersey_lines')
      .insert(lines.map((l) => ({ ...l, organization_id: a.org.id, order_id: created.id })))
    if (linesError) {
      await a.db.from('team_jersey_orders').delete().eq('id', created.id).eq('organization_id', a.org.id)
      return { error: FAILED }
    }
  }
  // Start with the team's own logo so the first preview already looks right.
  await copyTeamLogo(a.db, a.org.id, created, team.logo_url).catch(() => null)
  refresh(teamId)
  return { error: null }
}

/** The TEAM's order, when the caller runs it and it's still open. A single's design is the team's. */
async function openTeamOrder(orderId: string) {
  const a = await openOrder(orderId)
  if ('error' in a) return a
  return a.row.is_single ? { error: 'This shirt uses the team’s design.' } : a
}

/** The order, when the caller runs it and it's still open. */
async function openOrder(orderId: string) {
  const a = await orderAccess(orderId)
  if ('error' in a) return a
  if (!a.isManager) return { error: NOT_MANAGER }
  if (a.row.status !== 'collecting') return { error: LOCKED }
  return a
}

const designSchema = z.object({
  colour: z.string().max(30),
  printColour: z.string().max(30),
  lettering: z.enum(LETTERING_IDS as [string, ...string[]]),
  outline: z.enum(NUMBER_OUTLINES as unknown as [string, ...string[]]),
  outlineColour: z.string().max(30),
  logoSpot: z.enum(LOGO_SPOTS as unknown as [string, ...string[]]),
  notes: z.string().trim().max(1000),
}).partial()

export async function updateJerseyDesign(orderId: string, input: z.input<typeof designSchema>): Promise<Result> {
  const a = await openTeamOrder(orderId)
  if ('error' in a) return { error: a.error }
  const parsed = designSchema.safeParse(input)
  if (!parsed.success) return { error: 'Check the details and try again.' }
  const product = await loadOrderProduct(a.db, a.org.id, a.row)
  if (!product) return { error: 'Jersey not found.' }
  const d = parsed.data
  if (d.colour !== undefined && !product.colours.some((c) => c.name === d.colour)) return { error: 'That shirt colour isn’t offered any more.' }
  if (d.printColour !== undefined && !product.printColours.some((c) => c.name === d.printColour)) return { error: 'That print colour isn’t offered any more.' }
  if (d.lettering !== undefined && !product.lettering.some((l) => l === d.lettering)) return { error: 'That lettering isn’t offered any more.' }
  if (d.logoSpot !== undefined && !product.logoSpots.some((s) => s === d.logoSpot)) return { error: 'That logo spot isn’t offered any more.' }

  // The outline and its colour are settled together, so it's never the numbers' own colour.
  const outline = d.outline ?? a.row.number_outline ?? 'none'
  if (d.outline !== undefined && !outlinesOffered(product).some((o) => o === d.outline)) return { error: 'That outline isn’t offered any more.' }
  const second = outline === 'second' ? outlineColourFor(product, d.printColour ?? a.row.print_colour, d.outlineColour ?? a.row.outline_colour) : null
  if (outline === 'second' && !second) return { error: 'There’s no second colour to use. Pick another outline.' }
  if (a.row.paid_at && product.outlineExtraCents > 0 && (outline === 'second') !== (a.row.number_outline === 'second')) {
    return { error: 'This order is already paid, and that outline changes the price. Ask your organizer.' }
  }
  const outlineTouched = d.outline !== undefined || d.outlineColour !== undefined || d.printColour !== undefined

  const write = {
    ...(outlineTouched && { number_outline: outline, outline_colour: second }),
    ...(d.colour !== undefined && { colour: d.colour }),
    ...(d.printColour !== undefined && { print_colour: d.printColour }),
    ...(d.lettering !== undefined && { lettering: d.lettering }),
    ...(d.logoSpot !== undefined && { logo_spot: d.logoSpot }),
    ...(d.notes !== undefined && { notes: d.notes || null }),
  }
  if (Object.keys(write).length === 0) return { error: null }
  const { data, error } = await a.db.from('team_jersey_orders').update(write)
    .eq('id', orderId).eq('organization_id', a.org.id).eq('status', 'collecting').select('id')
  if (error) return { error: FAILED }
  if (!data?.length) return { error: LOCKED }
  refresh(a.row.team_id, orderId)
  return { error: null }
}

function outlineProblem(p: ReturnType<typeof toProduct>, row: Pick<OrderRow, 'number_outline' | 'outline_colour' | 'print_colour'>): string | null {
  const outline = row.number_outline ?? 'none'
  if (!p.hasFrontNumber && !p.hasBackNumber) return null
  if (!outlinesOffered(p).some((o) => o === outline)) return 'Pick an outline for the numbers.'
  return outline === 'second' && (row.outline_colour === row.print_colour || !p.printColours.some((c) => c.name === row.outline_colour)) ? 'Pick a second colour for the outline.' : null
}

/** Players' own shirts share the team's logo file: keep it while any order still points at it. */
async function dropLogoFiles(db: Db, orgId: string, paths: string[]) {
  if (paths.length === 0) return
  const { data, error } = await db.from('team_jersey_orders').select('id').eq('organization_id', orgId).in('logo_path', paths).limit(1)
  if (!error && !data?.length) await db.storage.from(JERSEY_BUCKET).remove(paths)
}

async function storeLogo(db: Db, orgId: string, row: OrderRow, bytes: Buffer, fileName: string): Promise<Result> {
  const logo = await processLogo(bytes)
  if (!logo) return { error: 'Use a PNG, SVG, JPEG, WebP or PDF file.' }
  const id = randomUUID()
  const base = `${orgId}/${row.id}/${id}`
  const path = `${base}.${LOGO_EXT[logo.type]}`
  const previewPath = logo.preview ? `${base}-preview.png` : null
  const bucket = db.storage.from(JERSEY_BUCKET)
  const { error } = await bucket.upload(path, bytes, { contentType: LOGO_CONTENT_TYPE[logo.type] })
  if (error) return { error: "Couldn't upload the logo. Try again." }
  if (previewPath) {
    const { error: previewError } = await bucket.upload(previewPath, logo.preview!, { contentType: 'image/png' })
    if (previewError) {
      await bucket.remove([path])
      return { error: "Couldn't upload the logo. Try again." }
    }
  }
  const { data, error: saveError } = await db.from('team_jersey_orders').update({
    logo_path: path, logo_preview_path: previewPath, logo_file_name: safeFileName(fileName), logo_type: logo.type,
    logo_width: logo.width, logo_height: logo.height, logo_has_background: logo.hasBackground,
  }).eq('id', row.id).eq('organization_id', orgId).eq('status', 'collecting').select('id')
  if (saveError || !data?.length) {
    await bucket.remove([path, ...(previewPath ? [previewPath] : [])])
    return { error: saveError ? FAILED : LOCKED }
  }
  const old = [row.logo_path, row.logo_preview_path].filter((x): x is string => !!x)
  await dropLogoFiles(db, orgId, old)
  return { error: null }
}

async function copyTeamLogo(db: Db, orgId: string, row: OrderRow, logoUrl: string | null): Promise<Result> {
  const path = row.team_id ? teamLogoPath(logoUrl, orgId, row.team_id) : null
  if (!path) return { error: 'Your team doesn’t have a logo yet. Upload one here.' }
  const { data, error } = await db.storage.from('team-logos').download(path)
  if (error || !data) return { error: "Couldn't read the team logo. Upload it here instead." }
  return storeLogo(db, orgId, row, Buffer.from(await data.arrayBuffer()), `${row.team_name} logo.${path.split('.').pop()}`)
}

export async function uploadJerseyLogo(orderId: string, formData: FormData): Promise<Result> {
  const a = await openTeamOrder(orderId)
  if ('error' in a) return { error: a.error }
  const file = formData.get('file')
  if (!(file instanceof File) || file.size === 0) return { error: 'Pick a file first.' }
  if (file.size > JERSEY_LOGO_MAX) return { error: 'That file is over 10 MB. Use a smaller one.' }
  const r = await storeLogo(a.db, a.org.id, a.row, Buffer.from(await file.arrayBuffer()), file.name)
  if (!r.error) refresh(a.row.team_id, orderId)
  return r
}

export async function copyTeamLogoToJersey(orderId: string): Promise<Result> {
  const a = await openTeamOrder(orderId)
  if ('error' in a) return { error: a.error }
  const { data: team } = a.row.team_id
    ? await a.db.from('teams').select('logo_url').eq('id', a.row.team_id).eq('organization_id', a.org.id).maybeSingle()
    : { data: null }
  const r = await copyTeamLogo(a.db, a.org.id, a.row, team?.logo_url ?? null)
  if (!r.error) refresh(a.row.team_id, orderId)
  return r
}

export async function removeJerseyLogo(orderId: string): Promise<Result> {
  const a = await openTeamOrder(orderId)
  if ('error' in a) return { error: a.error }
  const { data, error } = await a.db.from('team_jersey_orders').update({
    logo_path: null, logo_preview_path: null, logo_file_name: null, logo_type: null, logo_width: null, logo_height: null, logo_has_background: null,
  }).eq('id', orderId).eq('organization_id', a.org.id).eq('status', 'collecting').select('id')
  if (error) return { error: FAILED }
  if (!data?.length) return { error: LOCKED }
  const old = [a.row.logo_path, a.row.logo_preview_path].filter((x): x is string => !!x)
  await dropLogoFiles(a.db, a.org.id, old)
  refresh(a.row.team_id, orderId)
  return { error: null }
}

// ── The shirts ────────────────────────────────────────────────────────────────

const lineSchema = z.object({
  printName: z.string().max(60),
  number: z.string().max(4),
  size: z.string().max(20),
  label: z.string().trim().min(1).max(80).optional(),
})

const saveLineSchema = lineSchema.extend({ userId: z.string().regex(UUID).optional() })

/**
 * The captain saves any shirt; a player saves (and so confirms) their own.
 * `userId` (captain only) hands a shirt typed in by hand to someone who has
 * joined the team since: it keeps what was typed, and they confirm it.
 */
export async function saveJerseyLine(orderId: string, lineId: string, input: z.input<typeof saveLineSchema>): Promise<Result> {
  const a = await orderAccess(orderId)
  if ('error' in a) return { error: a.error }
  if (a.row.status !== 'collecting') return { error: LOCKED }
  const parsed = saveLineSchema.safeParse(input)
  if (!parsed.success || !UUID.test(lineId)) return { error: 'Check the details and try again.' }
  const { data: line } = await a.db.from('team_jersey_lines').select('id, user_id, declined_at').eq('id', lineId).eq('order_id', orderId).eq('organization_id', a.org.id).maybeSingle()
  if (!line) return { error: 'That shirt isn’t on the order any more.' }
  const own = line.user_id === a.userId
  if (!own && !a.isManager) return { error: 'You can only change your own shirt.' }
  if (line.declined_at) return { error: own ? 'You said no to a shirt. Reload the page to change that.' : 'They’ve said they don’t want a shirt.' }

  const d = parsed.data
  const number = cleanNumber(d.number)
  if (d.number.trim() && !number) return { error: 'Use a number from 0 to 99.' }
  const product = await loadOrderProduct(a.db, a.org.id, a.row)
  const sizes = product?.sizes ?? []
  if (d.size && !sizes.some((s) => s.label === d.size)) return { error: 'That size isn’t offered any more.' }
  if (own && !d.size) return { error: 'Pick your size.' }

  // Blanks are filled from what the player has told us, as for anyone on the roster.
  let player: Awaited<ReturnType<typeof prefillRows>>[number] | null = null
  if (d.userId) {
    if (!a.isManager) return { error: NOT_MANAGER }
    if (line.user_id || a.row.is_single) return { error: 'That shirt already belongs to a player. Reload the page to see it.' }
    const person = a.row.team_id ? (await rosterOf(a.db, a.org.id, a.row.team_id, null)).find((m) => m.userId === d.userId) : undefined
    if (!person) return { error: 'That player isn’t on the team any more.' }
    if (!product) return { error: 'Jersey not found.' }
    player = (await prefillRows(a.db, a.org.id, product, [person]))[0]
  }

  let save = a.db.from('team_jersey_lines').update({
    print_name: cleanPrintName(d.printName) || (player?.print_name ?? null), number: number ?? player?.number ?? null, size: d.size || player?.size || null,
    // A spare's name is the captain's note; a player's comes from their account.
    ...(a.isManager && !line.user_id && d.label !== undefined && { label: d.label }),
    ...(player && { user_id: player.user_id, label: player.label, confirmed_at: null }),
    ...(own && { confirmed_at: new Date().toISOString() }),
  }).eq('id', lineId).eq('order_id', orderId).eq('organization_id', a.org.id)
  if (player) save = save.is('user_id', null)
  const { data, error } = await save.select('id')
  if (error?.code === '23505') return { error: 'They already have a shirt on this order. Reload the page to see it.' }
  if (error) return { error: /locked/.test(error.message) ? LOCKED : FAILED }
  if (!data?.length) return { error: 'That shirt isn’t on the order any more.' }
  refresh(a.row.team_id, orderId)
  return { error: null }
}

/** Someone on the roster (`userId`), or a spare / someone else (`label`). */
export async function addJerseyLine(orderId: string, who: { userId: string } | { label: string }): Promise<Result> {
  const a = await openTeamOrder(orderId)
  if ('error' in a) return { error: a.error }
  const { count } = await a.db.from('team_jersey_lines').select('id', { count: 'exact', head: true }).eq('order_id', orderId).is('declined_at', null)
  if ((count ?? 0) >= MAX_LINES) return { error: `An order can have up to ${MAX_LINES} shirts.` }

  let row
  if ('userId' in who) {
    const person = a.row.team_id ? (await rosterOf(a.db, a.org.id, a.row.team_id, null)).find((m) => m.userId === who.userId) : undefined
    if (!person) return { error: 'That player isn’t on the team any more.' }
    const product = await loadOrderProduct(a.db, a.org.id, a.row)
    if (!product) return { error: 'Jersey not found.' }
    row = (await prefillRows(a.db, a.org.id, product, [person]))[0]
  } else {
    const label = String(who.label ?? '').trim().slice(0, 80)
    if (!label) return { error: 'Enter a name, or “Spare”.' }
    row = { label, print_name: null }
  }
  const { error } = await a.db.from('team_jersey_lines').insert({ ...row, organization_id: a.org.id, order_id: orderId })
  if (error) return { error: error.code === '23505' ? 'They’ve already answered for this order. Reload the page to see it.' : /locked/.test(error.message) ? LOCKED : FAILED }
  refresh(a.row.team_id, orderId)
  return { error: null }
}

export async function removeJerseyLine(orderId: string, lineId: string): Promise<Result> {
  const a = await orderAccess(orderId)
  if ('error' in a) return { error: a.error }
  if (!a.isManager) return { error: NOT_MANAGER }
  if (!UUID.test(lineId)) return { error: 'Check the details and try again.' }
  if (a.row.is_single) return { error: 'Cancel the order instead.' }
  // Already gone is fine, even on a submitted order: submitting finishes any
  // removal still inside its Undo window, and the Undo toast then runs it again.
  const { data: line } = await a.db.from('team_jersey_lines').select('id').eq('id', lineId).eq('order_id', orderId).eq('organization_id', a.org.id).maybeSingle()
  if (!line) return { error: null }
  if (a.row.status !== 'collecting') return { error: LOCKED }
  const { error } = await a.db.from('team_jersey_lines').delete().eq('id', lineId).eq('order_id', orderId).eq('organization_id', a.org.id)
  if (error) return { error: FAILED }
  refresh(a.row.team_id, orderId)
  return { error: null }
}

/**
 * A player says they don't want a shirt, or changes their mind. Only the player
 * says no; the captain can put them back (or take the shirt off with the ✕).
 * Coming back asks them to check the details again.
 */
export async function setJerseyOptOut(orderId: string, lineId: string, out: boolean): Promise<Result> {
  const a = await orderAccess(orderId)
  if ('error' in a) return { error: a.error }
  if (!UUID.test(lineId) || typeof out !== 'boolean') return { error: 'Check the details and try again.' }
  if (a.row.is_single) return { error: 'Cancel the order instead.' }
  if (a.row.status !== 'collecting') return { error: LOCKED }
  const { data: line } = await a.db.from('team_jersey_lines').select('id, user_id').eq('id', lineId).eq('order_id', orderId).eq('organization_id', a.org.id).maybeSingle()
  if (!line) return { error: 'That shirt isn’t on the order any more.' }
  const own = line.user_id === a.userId
  if (!own && (out || !a.isManager)) return { error: 'You can only change your own shirt.' }
  // The captain has paid for a set number of shirts.
  if (a.row.paid_at) return { error: 'This order is already paid for. Ask your organizer.' }
  const { error } = await a.db.from('team_jersey_lines')
    .update({ declined_at: out ? new Date().toISOString() : null, confirmed_at: null })
    .eq('id', lineId).eq('order_id', orderId).eq('organization_id', a.org.id)
  if (error) return { error: /locked/.test(error.message) ? LOCKED : FAILED }
  refresh(a.row.team_id, orderId)
  return { error: null }
}

const ASK_EVERY_MS = 20 * 60 * 60 * 1000

/** Ask everyone who hasn't confirmed their shirt; at most about once a day. */
export async function askJerseyPlayers(orderId: string): Promise<Result & { sent: number }> {
  const a = await openTeamOrder(orderId)
  if ('error' in a) return { error: a.error, sent: 0 }
  const { data: waiting } = await a.db.from('team_jersey_lines').select('user_id, print_name, number, size')
    .eq('order_id', orderId).eq('organization_id', a.org.id).not('user_id', 'is', null).is('confirmed_at', null).is('declined_at', null)
  const ids = (waiting ?? []).map((l) => l.user_id).filter((id): id is string => !!id && id !== a.userId)
  if (ids.length === 0) return { error: null, sent: 0 }

  // Claim the ask first, so two taps can't send two rounds.
  const cutoff = new Date(Date.now() - ASK_EVERY_MS).toISOString()
  const { data: claimed } = await a.db.from('team_jersey_orders').update({ asked_at: new Date().toISOString() })
    .eq('id', orderId).eq('organization_id', a.org.id).eq('status', 'collecting')
    .or(`asked_at.is.null,asked_at.lt.${cutoff}`).select('id')
  if (!claimed?.length) return { error: 'You asked them in the last day. Try again tomorrow.', sent: 0 }

  const { data: me } = await a.db.from('profiles').select('full_name').eq('id', a.userId).maybeSingle()
  const from = me?.full_name?.split(' ')[0] || 'Your captain'
  const { error } = await createNotifications(ids.map((user_id) => ({
    organization_id: a.org.id, user_id, type: 'jersey_details',
    title: `👕 ${from} is ordering ${a.row.team_name} jerseys`,
    body: 'Check your name, number and size, or say you don’t want one.',
    data: { href: `/teams/${a.row.team_id}/jerseys`, link_label: 'Check my shirt', team_id: a.row.team_id },
  })))
  if (error) {
    await a.db.from('team_jersey_orders').update({ asked_at: a.row.asked_at }).eq('id', orderId).eq('organization_id', a.org.id)
    return { error: "Couldn't send the alerts. Try again.", sent: 0 }
  }
  if (a.row.team_id) {
    const [product, origin] = await Promise.all([loadOrderProduct(a.db, a.org.id, a.row), trustedOrigin(await headers())])
    const mail = {
      org: a.org, origin, teamId: a.row.team_id, teamName: a.row.team_name,
      people: (waiting ?? []).flatMap((l) => (l.user_id && l.user_id !== a.userId ? [{ userId: l.user_id, ask: {
        kind: 'check' as const, from, shirt: { printName: l.print_name, number: l.number, size: l.size },
        hasName: product?.hasBackName ?? true, hasNumber: product ? product.hasBackNumber || product.hasFrontNumber : true,
      } }] : [])),
    }
    after(() => sendJerseyRequests(a.db, mail))
  }
  refresh(a.row.team_id, orderId)
  return { error: null, sent: ids.length }
}

/**
 * Send the order in. 'card' locks it and goes to Stripe (backing out opens it
 * again); 'later' locks it and leaves the total owing. The amount is always
 * worked out here from the locked shirts.
 */
export async function submitJerseyOrder(orderId: string, how: 'card' | 'later'): Promise<Result & { url?: string }> {
  const a = await openOrder(orderId)
  if ('error' in a) return { error: a.error }
  if (how !== 'card' && how !== 'later') return { error: 'Pick how to pay.' }
  const check = async () => {
    const o = await loadJerseyOrder(a.db, a.org.id, orderId)
    if (!o) return null
    return { o, problems: checkOrder({ ...o, waiveMinimum: a.isAdmin }).problems }
  }
  const before = await check()
  if (!before) return { error: 'Order not found.' }
  if (before.problems.length > 0) return { error: before.problems[0] }
  // An order the organizer reopened may still go back in after the deadline.
  if (!a.isAdmin && !before.o.reopenedAt && pastDeadline(before.o.product.orderDeadline, dayInTimezone(await getOrgTimezone(a.org.id)))) {
    return { error: 'The order deadline has passed. Ask your organizer.' }
  }
  const alreadyPaid = !!a.row.paid_at
  const { options, rates } = await loadPayContext(a.db, a.org.id, before.o.product)
  const free = jerseyDue(before.o.product, before.o.lines, rates).totalCents === 0
  const byCard = how === 'card' && !alreadyPaid && !free
  if (!alreadyPaid && !free && !options[how]) return { error: how === 'card' ? 'Card payment isn’t available here.' : 'This order has to be paid by card.' }

  // Lock first, then count what's locked: a player's save can land between
  // the check above and here (the trigger refuses any after this).
  const to = byCard ? 'checkout' : 'submitted'
  const { data: locked, error } = await a.db.from('team_jersey_orders')
    .update({ status: to, submitted_at: new Date().toISOString(), submitted_by: a.userId, quote: makeQuote(before.o.product, before.o.lines) as unknown as Json })
    .eq('id', orderId).eq('organization_id', a.org.id).eq('status', 'collecting').select('id')
  if (error) return { error: FAILED }
  if (!locked?.length) return { error: LOCKED }
  const unlock = () => a.db.from('team_jersey_orders')
    .update({ status: 'collecting', submitted_at: null, submitted_by: null, quote: a.row.paid_at ? a.row.quote : null, ...(!a.row.paid_at && { due_cents: null, due_tax_cents: 0 }) })
    // Never while someone else has a live payment page for it.
    .eq('id', orderId).eq('organization_id', a.org.id).eq('status', to).or(`stripe_session_id.is.null,paid_at.not.is.null`)
  const after = await check()
  if (!after || after.problems.length > 0) {
    await unlock()
    refresh(a.row.team_id, orderId)
    return { error: after?.problems[0] ?? FAILED }
  }
  const quote = makeQuote(after.o.product, after.o.lines)
  const due = jerseyDue(after.o.product, after.o.lines, rates)
  const { error: dueError } = await a.db.from('team_jersey_orders').update({
    quote: quote as unknown as Json,
    ...(!alreadyPaid && { due_cents: due.totalCents, due_tax_cents: due.taxCents }),
    ...(!alreadyPaid && free && { paid_cents: 0, paid_at: new Date().toISOString(), pay_method: 'other' }),
  }).eq('id', orderId).eq('organization_id', a.org.id).eq('status', to)
  if (dueError) { await unlock(); return { error: FAILED } }

  if (byCard) {
    const r = await openCardCheckout(a, orderId)
    if (r.error) await unlock()
    refresh(a.row.team_id, orderId)
    return r
  }
  await notifyJerseyAdmins(a.db, a.org.id, orderId, `👕 ${orderName(a.row)} submitted a jersey order`,
    `${quote.quantity} ${quote.quantity === 1 ? 'shirt' : 'shirts'} · ${quote.productName}${alreadyPaid || free ? '' : ` · ${formatDollars(due.totalCents)} to pay`}`, a.userId)
  refresh(a.row.team_id, orderId)
  return { error: null }
}

/**
 * A Stripe Checkout page for a locked, unpaid order. An open one is used
 * again, so a double tap or a second tab can't lead to two payments.
 */
async function openCardCheckout(a: Pick<JerseyAccess, 'org' | 'db' | 'userId'>, orderId: string): Promise<Result & { url?: string }> {
  if (checkoutRateLimiter.check(`jersey:${a.userId}`).limited) return { error: 'Too many tries. Wait a few minutes, then try again.' }
  const [stripe, { data: row }, order] = await Promise.all([
    stripeForOrg(a.db, a.org.id),
    a.db.from('team_jersey_orders').select('*').eq('id', orderId).eq('organization_id', a.org.id).maybeSingle(),
    loadJerseyOrder(a.db, a.org.id, orderId),
  ])
  if (!row || !order || !row.team_id) return { error: 'Order not found.' }
  if (row.paid_at) return { error: 'This order is already paid.' }
  const { options, rates } = await loadPayContext(a.db, a.org.id, order.product)
  if (!stripe || !options.card) return { error: 'Card payment isn’t available here.' }
  const page = `${await trustedOrigin(await headers())}/teams/${row.team_id}/jerseys`
  let fresh: { id: string } | null = null
  try {
    if (row.stripe_session_id) {
      const open = await stripe.checkout.sessions.retrieve(row.stripe_session_id)
      if (open.status === 'open' && open.url) return { error: null, url: open.url }
      if (await settleJerseyCheckout(a.db, a.org.id, orderId, row.stripe_session_id, stripe, false) !== 'released') {
        return { error: 'This order has just been paid. Reload the page.' }
      }
      // An order waiting on that checkout has just opened again.
      if (row.status === 'checkout') return { error: 'That checkout ran out of time. Check the order and pay again.' }
    }
    // Frozen when it went in; an order from before payments gets its total now.
    const due = jerseyDue(order.product, order.lines, rates)
    const owed = row.due_cents ?? due.totalCents
    if (owed !== due.totalCents) {
      // The club's tax changed since: charge what was agreed.
      due.taxLines = [{ displayName: 'Sales tax', percentage: 0, taxCents: owed - due.subtotalCents }]
      due.inclusive = owed === due.subtotalCents
    }
    const { data: me } = await a.db.from('profiles').select('email').eq('id', a.userId).maybeSingle()
    const session = await stripe.checkout.sessions.create({
      payment_method_types: ['card'], mode: 'payment', currency: 'cad',
      line_items: chargeLines(order.product, order.lines, due).map((l) => ({
        price_data: { currency: 'cad', unit_amount: l.unitCents, product_data: { name: l.name.replace(' (0%)', '').slice(0, 200) } }, quantity: l.quantity,
      })),
      customer_email: me?.email ?? undefined,
      expires_at: Math.floor(Date.now() / 1000) + JERSEY_SESSION_SECONDS,
      metadata: { paymentType: 'jersey', orgId: a.org.id, jerseyOrderId: orderId },
      success_url: `${page}?checkout=done&order=${orderId}`,
      cancel_url: `${page}?checkout=cancelled&order=${orderId}`,
    })
    fresh = session
    // Only if nobody opened another one meanwhile.
    let claim = a.db.from('team_jersey_orders').update({ stripe_session_id: session.id, due_cents: owed, ...(row.due_cents === null && { due_tax_cents: due.taxCents }) })
      .eq('id', orderId).eq('organization_id', a.org.id).is('stripe_session_id', null).is('paid_at', null)
    claim = claim.in('status', ['checkout', 'submitted', 'ordered', 'ready', 'delivered'])
    const { data: mine } = await claim.select('id')
    if (!mine?.length || !session.url) {
      await stripe.checkout.sessions.expire(session.id)
      return { error: 'This order is being paid in another window. Reload the page.' }
    }
    return { error: null, url: session.url }
  } catch (err) {
    console.error('[jerseys] checkout failed:', err)
    // Never leave a payable page nobody is tracking.
    if (fresh) await stripe.checkout.sessions.expire(fresh.id).catch(() => {})
    return { error: 'Couldn’t open the card payment. Try again.' }
  }
}

/** Pay an order that's in but unpaid, or carry on with a checkout left open. */
export async function payJerseyOrder(orderId: string): Promise<Result & { url?: string }> {
  const a = await orderAccess(orderId)
  if ('error' in a) return { error: a.error }
  if (!a.isManager) return { error: NOT_MANAGER }
  if (['collecting', 'open', 'cancelled'].includes(a.row.status)) return { error: 'Submit the order first.' }
  const r = await openCardCheckout(a, orderId)
  if (r.error) refresh(a.row.team_id, orderId)
  return r
}

/**
 * Close a card checkout so nobody can pay it any more. Error text when it was
 * paid just now or Stripe can't say; null when there's nothing open.
 */
async function closeCheckout(db: Db, orgId: string, row: OrderRow): Promise<string | null> {
  if (!row.stripe_session_id || row.paid_at) return null
  const stripe = await stripeForOrg(db, orgId)
  // The club took its Stripe key out: there's nobody left to ask.
  if (!stripe) { await releaseJerseyCheckout(db, orgId, row.id, row.stripe_session_id); return null }
  try {
    const outcome = await settleJerseyCheckout(db, orgId, row.id, row.stripe_session_id, stripe, true)
    return outcome === 'released' ? null : 'A card payment has just gone through for this order. Reload the page.'
  } catch {
    return 'Couldn’t check the card payment with Stripe. Try again.'
  }
}

/** The captain chose to change the order instead of finishing the card payment. */
export async function leaveJerseyCheckout(orderId: string): Promise<Result> {
  const a = await orderAccess(orderId)
  if ('error' in a) return { error: a.error }
  if (!a.isManager) return { error: NOT_MANAGER }
  if (a.row.status !== 'checkout') return { error: null }
  let error = await closeCheckout(a.db, a.org.id, a.row)
  if (!error) {
    // No session was ever saved (the server stopped half way): just open it.
    const { error: failed } = await a.db.from('team_jersey_orders')
      .update({ status: 'collecting', quote: null, due_cents: null, due_tax_cents: 0, submitted_at: null, submitted_by: null })
      .eq('id', orderId).eq('organization_id', a.org.id).eq('status', 'checkout').is('stripe_session_id', null).is('paid_at', null)
    if (failed) error = FAILED
  }
  refresh(a.row.team_id, orderId)
  return { error }
}

// ── Everyone pays for their own ───────────────────────────────────────────────

/** Who pays: the captain for the whole team, or each player for their own shirt. */
export async function setJerseyPayMode(orderId: string, mode: 'captain' | 'players'): Promise<Result> {
  const a = await openTeamOrder(orderId)
  if ('error' in a) return { error: a.error }
  if (mode !== 'captain' && mode !== 'players') return { error: 'Pick who pays.' }
  if (a.row.paid_at) return { error: 'This order is already paid.' }
  if (mode === 'players' && (await loadOrderProduct(a.db, a.org.id, a.row))?.singlePriceCents == null) return { error: 'This jersey can’t be ordered one at a time.' }
  const { data, error } = await a.db.from('team_jersey_orders').update({ pay_mode: mode })
    .eq('id', orderId).eq('organization_id', a.org.id).eq('status', 'collecting').is('paid_at', null).select('id')
  if (error) return { error: FAILED }
  if (!data?.length) return { error: LOCKED }
  refresh(a.row.team_id, orderId)
  return { error: null }
}

/** The design is done: tell the team they can order. */
export async function openJerseyToPlayers(orderId: string): Promise<Result> {
  const a = await openTeamOrder(orderId)
  if ('error' in a) return { error: a.error }
  if (a.row.pay_mode !== 'players' || !a.row.team_id) return { error: 'The captain is paying for this order.' }
  const [product, { data: team }] = await Promise.all([
    loadOrderProduct(a.db, a.org.id, a.row),
    a.db.from('teams').select('league_id').eq('id', a.row.team_id).eq('organization_id', a.org.id).maybeSingle(),
  ])
  if (!product || !team || !singlesOpen(product, 'open', team.league_id)) return { error: 'This jersey can’t be ordered one at a time any more.' }
  if (!product.colours.some((c) => c.name === a.row.colour)) return { error: 'Pick a shirt colour.' }
  if (!product.printColours.some((c) => c.name === a.row.print_colour)) return { error: 'Pick a print colour.' }
  if (a.row.lettering && !product.lettering.some((l) => l === a.row.lettering)) return { error: 'Pick a lettering style.' }
  const looks = outlineProblem(product, a.row)
  if (looks) return { error: looks }
  const { data, error } = await a.db.from('team_jersey_orders').update({ status: 'open' })
    .eq('id', orderId).eq('organization_id', a.org.id).eq('status', 'collecting').eq('pay_mode', 'players').select('id')
  if (error) return { error: FAILED }
  if (!data?.length) return { error: LOCKED }
  const title = `👕 Order your ${a.row.team_name} jersey`
  const [people, { data: told }, origin] = await Promise.all([
    rosterOf(a.db, a.org.id, a.row.team_id, null),
    // Changing the design and opening it again the same day doesn't email everyone twice.
    a.db.from('notifications').select('id').eq('organization_id', a.org.id).eq('type', 'jersey_details').eq('title', title)
      .eq('data->>team_id', a.row.team_id).gte('created_at', new Date(Date.now() - ASK_EVERY_MS).toISOString()).limit(1),
    trustedOrigin(await headers()),
  ])
  const others = people.filter((m) => m.userId !== a.userId)
  await createNotifications(others.map((m) => ({
    organization_id: a.org.id, user_id: m.userId, type: 'jersey_details',
    title,
    body: `${formatDollars(product.singlePriceCents!)} each. Pick your name, number and size.`,
    data: { href: `/teams/${a.row.team_id}/jerseys`, link_label: 'Order my shirt', team_id: a.row.team_id },
  })))
  if (!told?.length) {
    const ask = { kind: 'order' as const, price: formatDollars(product.singlePriceCents!) }
    const mail = { org: a.org, origin, teamId: a.row.team_id, teamName: a.row.team_name, people: others.map((m) => ({ userId: m.userId, ask })) }
    after(() => sendJerseyRequests(a.db, mail))
  }
  refresh(a.row.team_id, orderId)
  return { error: null }
}

/** Back to the design, while nobody has ordered in it yet. */
export async function changeOpenJerseyDesign(orderId: string): Promise<Result> {
  const a = await orderAccess(orderId)
  if ('error' in a) return { error: a.error }
  if (!a.isManager || a.row.is_single) return { error: NOT_MANAGER }
  if (a.row.status !== 'open' || !a.row.team_id) return { error: null }
  const { data: taken, error: readError } = await a.db.from('team_jersey_orders').select('id').eq('team_id', a.row.team_id).eq('organization_id', a.org.id)
    .eq('is_single', true).in('status', ['checkout', 'submitted', 'ordered', 'ready', 'delivered']).limit(1)
  if (readError) return { error: FAILED }
  if (taken?.length) return { error: 'Someone has already ordered, so the design has to stay the same.' }
  const { error } = await a.db.from('team_jersey_orders').update({ status: 'collecting' }).eq('id', orderId).eq('organization_id', a.org.id).eq('status', 'open')
  if (error) return { error: FAILED }
  refresh(a.row.team_id, orderId)
  return { error: null }
}

const MAX_SINGLES = 5

/**
 * A player orders their own shirt in the team's design and pays for it.
 * `orderId` = one they started (backed out of the card page, or the organizer
 * reopened it); null = a new one. The price and the design come from here.
 */
export async function orderMyJersey(teamId: string, orderId: string | null, input: z.input<typeof lineSchema>, how: 'card' | 'later'): Promise<Result & { url?: string }> {
  const a = await jerseyAccess(teamId)
  if ('error' in a) return { error: a.error }
  if (!a.isMember) return { error: 'Only players on this team can order its shirt.' }
  const parsed = lineSchema.safeParse(input)
  if (!parsed.success || (orderId !== null && !UUID.test(orderId))) return { error: 'Check the details and try again.' }
  const number = cleanNumber(parsed.data.number)
  if (parsed.data.number.trim() && !number) return { error: 'Use a number from 0 to 99.' }
  if (!parsed.data.size) return { error: 'Pick your size.' }
  const shirt = { print_name: cleanPrintName(parsed.data.printName), number, size: parsed.data.size, confirmed_at: new Date().toISOString() }

  let own: OrderRow | null = null
  if (orderId) {
    const { data } = await a.db.from('team_jersey_orders').select('*').eq('id', orderId).eq('team_id', teamId).eq('organization_id', a.org.id)
      .eq('is_single', true).eq('created_by', a.userId).maybeSingle()
    if (!data) return { error: 'Order not found.' }
    if (data.status !== 'collecting') return { error: LOCKED }
    own = data
  }
  // A paid shirt sent back for a fix keeps the design and price it was bought with.
  if (!own?.paid_at) {
    const [{ data: design }, { data: team }, { data: me }] = await Promise.all([
      a.db.from('team_jersey_orders').select('*').eq('team_id', teamId).eq('organization_id', a.org.id).eq('is_single', false).neq('status', 'cancelled').maybeSingle(),
      a.db.from('teams').select('league_id').eq('id', teamId).eq('organization_id', a.org.id).maybeSingle(),
      a.db.from('profiles').select('full_name').eq('id', a.userId).maybeSingle(),
    ])
    const { data: p } = design ? await a.db.from('jersey_products').select('*').eq('id', design.product_id).eq('organization_id', a.org.id).maybeSingle() : { data: null }
    const product = p ? toProduct(p) : null
    if (!design || !team || !product || !singlesOpen(product, design.status as JerseyStatus, team.league_id)) return { error: 'You can’t order this shirt on your own right now.' }
    if (!product.colours.some((c) => c.name === design.colour) || !product.printColours.some((c) => c.name === design.print_colour)) return { error: 'The team’s colours aren’t offered any more. Ask your organizer.' }
    if (design.lettering && !product.lettering.some((l) => l === design.lettering)) return { error: 'The team’s lettering isn’t offered any more. Ask your organizer.' }
    if (outlineProblem(product, design)) return { error: 'The team’s outline isn’t offered any more. Ask your organizer.' }
    if (!product.sizes.some((s) => s.label === shirt.size)) return { error: 'That size isn’t offered any more.' }
    const name = me?.full_name?.trim().slice(0, 80) || 'Player'
    const look = {
      product_id: design.product_id, team_name: design.team_name, event_name: design.event_name, buyer_name: name,
      colour: design.colour, print_colour: design.print_colour, lettering: design.lettering, number_outline: design.number_outline, outline_colour: design.outline_colour, logo_spot: design.logo_spot,
      logo_path: design.logo_path, logo_preview_path: design.logo_preview_path, logo_file_name: design.logo_file_name, logo_type: design.logo_type,
      logo_width: design.logo_width, logo_height: design.logo_height, logo_has_background: design.logo_has_background,
    }
    if (own) {
      const { data, error } = await a.db.from('team_jersey_orders').update(look).eq('id', own.id).eq('organization_id', a.org.id).eq('status', 'collecting').is('paid_at', null).select('id')
      if (error) return { error: FAILED }
      if (!data?.length) return { error: LOCKED }
    } else {
      const { count } = await a.db.from('team_jersey_orders').select('id', { count: 'exact', head: true }).eq('team_id', teamId).eq('organization_id', a.org.id)
        .eq('is_single', true).eq('created_by', a.userId).neq('status', 'cancelled')
      if ((count ?? 0) >= MAX_SINGLES) return { error: `You’ve ordered ${MAX_SINGLES} already. Ask your organizer if you need more.` }
      const { data, error } = await a.db.from('team_jersey_orders').insert({ ...look, organization_id: a.org.id, team_id: teamId, is_single: true, created_by: a.userId }).select('*').single()
      if (error || !data) return { error: error?.code === '23505' ? 'You already have a shirt on the go. Reload the page to see it.' : FAILED }
      own = data
      const { error: lineError } = await a.db.from('team_jersey_lines').insert({ ...shirt, organization_id: a.org.id, order_id: own.id, user_id: a.userId, label: name })
      if (lineError) {
        await a.db.from('team_jersey_orders').delete().eq('id', own.id).eq('organization_id', a.org.id)
        return { error: FAILED }
      }
      return finishSingle(teamId, own.id, how)
    }
  }
  const { data: saved, error } = await a.db.from('team_jersey_lines').update(shirt).eq('order_id', own!.id).eq('organization_id', a.org.id).select('id')
  if (error) return { error: /locked/.test(error.message) ? LOCKED : FAILED }
  if (!saved?.length) return { error: FAILED }
  return finishSingle(teamId, own!.id, how)
}

/** Send it in; a refusal leaves it on the page, ready to try again. */
async function finishSingle(teamId: string, orderId: string, how: 'card' | 'later') {
  const r = await submitJerseyOrder(orderId, how)
  if (r.error) refresh(teamId, orderId)
  return r
}

/** Admin: these players' shirts have gone to the supplier. */
export async function markSinglesSent(orderIds: string[]): Promise<Result & { moved: number }> {
  const a = await jerseyAdmin()
  if ('error' in a) return { error: a.error!, moved: 0 }
  if (!Array.isArray(orderIds) || orderIds.length === 0 || orderIds.length > MAX_LINES || !orderIds.every((id) => UUID.test(id))) return { error: 'Pick the shirts first.', moved: 0 }
  const { data, error } = await a.db.from('team_jersey_orders').update({ status: 'ordered' })
    .in('id', orderIds).eq('organization_id', a.org.id).eq('is_single', true).eq('status', 'submitted').select('id, team_id')
  if (error) return { error: FAILED, moved: 0 }
  for (const teamId of new Set((data ?? []).map((r) => r.team_id))) refresh(teamId)
  return { error: null, moved: data?.length ?? 0 }
}

// ── Admin: the money ──────────────────────────────────────────────────────────

const OFFLINE = ['etransfer', 'cash', 'cheque', 'other'] as const
export type JerseyOfflineMethod = (typeof OFFLINE)[number]

async function moneyOrder(orderId: string) {
  // jerseyAdmin is org admins only: the same people who may record payments.
  const a = await jerseyAdmin()
  if ('error' in a) return { error: a.error! }
  if (!UUID.test(orderId)) return { error: 'Order not found.' }
  const { data: row } = await a.db.from('team_jersey_orders').select('*').eq('id', orderId).eq('organization_id', a.org.id).maybeSingle()
  return row ? { ...a, row } : { error: 'Order not found.' }
}

async function auditMoney(orgId: string, row: OrderRow, metadata: Record<string, unknown>) {
  const actor = await getAuditActor()
  await recordAuditLog({
    orgId, actorUserId: actor.actorUserId, actorLabel: actor.actorLabel, action: AUDIT_ACTIONS.PAYMENT_MANUAL_RECORDED,
    targetType: 'jersey_order', targetId: row.id, targetLabel: `${orderName(row)} ${row.is_single ? 'jersey' : 'jerseys'}`, metadata: metadata as Record<string, Json>,
  })
}

/** The whole amount arrived by e-transfer, cash… */
export async function markJerseyPaid(orderId: string, method: JerseyOfflineMethod): Promise<Result> {
  const a = await moneyOrder(orderId)
  if ('error' in a) return { error: a.error! }
  if (!OFFLINE.includes(method)) return { error: 'Pick how they paid.' }
  if (a.row.paid_at) return { error: 'This order is already paid.' }
  if (!['submitted', 'ordered', 'ready', 'delivered'].includes(a.row.status)) return { error: 'The captain hasn’t submitted this order yet.' }
  const closing = await closeCheckout(a.db, a.org.id, a.row)
  if (closing) { refresh(a.row.team_id, orderId); return { error: closing } }
  let owed = a.row.due_cents, tax = a.row.due_tax_cents
  if (owed === null) {
    const order = await loadJerseyOrder(a.db, a.org.id, orderId)
    if (!order) return { error: 'Order not found.' }
    const due = jerseyDue(order.product, order.lines, await getOrgTaxRates(a.db, a.org.id))
    owed = due.totalCents
    tax = due.taxCents
  }
  const { data, error } = await a.db.from('team_jersey_orders')
    .update({ due_cents: owed, due_tax_cents: tax, paid_cents: owed, paid_at: new Date().toISOString(), pay_method: method })
    .eq('id', orderId).eq('organization_id', a.org.id).is('paid_at', null).is('stripe_session_id', null).neq('status', 'collecting').select('id')
  if (error) return { error: FAILED }
  if (!data?.length) return { error: 'This order has changed. Reload the page and try again.' }
  await auditMoney(a.org.id, a.row, { status: 'paid', amount_cents: owed, method })
  const captain = a.row.submitted_by ?? a.row.created_by
  if (captain && captain !== a.userId && a.row.team_id) {
    await createNotifications({
      organization_id: a.org.id, user_id: captain, type: 'jersey_order', title: '👕 Jersey payment received',
      body: `${formatDollars(owed)} for ${a.row.is_single ? `your ${a.row.team_name} jersey` : `the ${a.row.team_name} jerseys`}. Thanks!`,
      data: { href: `/teams/${a.row.team_id}/jerseys`, link_label: 'Open the order', team_id: a.row.team_id },
    })
  }
  refresh(a.row.team_id, orderId)
  return { error: null }
}

/** Marked paid by mistake. Card payments can't be undone here, only refunded. */
export async function unmarkJerseyPaid(orderId: string): Promise<Result> {
  const a = await moneyOrder(orderId)
  if ('error' in a) return { error: a.error! }
  if (!a.row.paid_at) return { error: null }
  if (a.row.pay_method === 'card') return { error: 'This was paid by card. Refund it in Stripe, then record the refund here.' }
  if (a.row.refunded_cents > 0) return { error: 'A refund is recorded. Set it to $0 first.' }
  if (a.row.status === 'collecting') return { error: 'The captain is changing this order. Wait until it’s back in.' }
  const { data, error } = await a.db.from('team_jersey_orders').update({ paid_cents: null, paid_at: null, pay_method: null })
    .eq('id', orderId).eq('organization_id', a.org.id).eq('paid_at', a.row.paid_at).eq('refunded_cents', 0).neq('status', 'collecting').select('id')
  if (error) return { error: FAILED }
  if (!data?.length) return { error: 'This order has changed. Reload the page and try again.' }
  await auditMoney(a.org.id, a.row, { status: 'unpaid', amount_cents: a.row.paid_cents })
  refresh(a.row.team_id, orderId)
  return { error: null }
}

/** The total given back so far (0 clears it). Moves no money: a card refund is made in Stripe. */
export async function recordJerseyRefund(orderId: string, refundedCents: number): Promise<Result> {
  const a = await moneyOrder(orderId)
  if ('error' in a) return { error: a.error! }
  if (!a.row.paid_at || a.row.paid_cents === null) return { error: 'This order hasn’t been paid.' }
  if (!Number.isInteger(refundedCents) || refundedCents < 0 || refundedCents > a.row.paid_cents) {
    return { error: `Enter an amount up to ${formatDollars(a.row.paid_cents)}.` }
  }
  const { error } = await a.db.from('team_jersey_orders')
    .update({ refunded_cents: refundedCents, refunded_at: refundedCents > 0 ? new Date().toISOString() : null })
    .eq('id', orderId).eq('organization_id', a.org.id).not('paid_at', 'is', null)
  if (error) return { error: FAILED }
  await auditMoney(a.org.id, a.row, { status: 'refunded', refunded_cents: refundedCents })
  refresh(a.row.team_id, orderId)
  return { error: null }
}

export async function cancelJerseyOrder(orderId: string): Promise<Result> {
  const a = await openOrder(orderId)
  if ('error' in a) return { error: a.error }
  if (a.row.paid_at) return { error: 'This order is paid. Ask your organizer to cancel it.' }
  const { data, error } = await a.db.from('team_jersey_orders').update({ status: 'cancelled' })
    .eq('id', orderId).eq('organization_id', a.org.id).eq('status', 'collecting').is('paid_at', null).select('id')
  if (error) return { error: FAILED }
  if (!data?.length) return { error: LOCKED }
  refresh(a.row.team_id, orderId)
  return { error: null }
}
