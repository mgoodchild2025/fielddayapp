'use server'

import { revalidatePath } from 'next/cache'
import { headers } from 'next/headers'
import { getCurrentOrg } from '@/lib/tenant'
import { createServerClient } from '@/lib/supabase/server'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { convertToWebP } from '@/lib/image-utils'
import { createNotifications } from '@/lib/notify'
import { requireCurrentOrgAdmin } from '@/lib/auth'
import { escapeHtml } from '@/lib/html-escape'
import { z } from 'zod'
import { planVariantSave, validateVariantInput, optionAxes, cleanColourImages, type VariantInput, type ExistingVariant } from '@/lib/merch-options'
import { assertEventAdmin } from '@/lib/event-access'

// ── Types ──────────────────────────────────────────────────────────────────────

export type MerchVariant = {
  id: string
  label: string
  /** Colour × size items (lib/merch-options.ts); both null = a plain option. */
  colour: string | null
  size: string | null
  stock_quantity: number | null
  sort_order: number
}

// Internal type that includes the FK column (used when reading from DB)
type MerchVariantRow = MerchVariant & { item_id: string }

export type MerchItem = {
  id: string
  organization_id: string
  name: string
  description: string | null
  price_cents: number
  cost_cents: number | null
  currency: string
  image_url: string | null
  is_active: boolean
  shop_enabled: boolean
  stock_quantity: number | null
  low_stock_threshold: number
  created_at: string
  /** Optional photo per colour: { "Black": "<one of the item's photos>" }. */
  colour_images: Record<string, string> | null
  variants: MerchVariant[]
}

/** Simplified item type used by the standalone shop page. */
export type ShopItem = {
  id: string
  name: string
  description: string | null
  price_cents: number
  currency: string
  image_url: string | null
  additional_images: string[]
  colour_images: Record<string, string> | null
  variants: MerchVariant[]
}

/** Variant with computed available_stock (stock_quantity minus active orders). */
export type LeagueMerchVariant = {
  id: string
  label: string
  colour: string | null
  size: string | null
  stock_quantity: number | null  // raw DB value
  available_stock: number | null // null = unlimited; computed server-side
  sort_order: number
}

/** Item attached to a league, including price override and stock-aware variants. */
export type LeagueMerchItem = {
  id: string
  organization_id: string
  name: string
  description: string | null
  price_cents: number           // base item price
  price_override_cents: number | null  // league-specific override
  effective_price_cents: number        // override ?? base
  currency: string
  image_url: string | null
  is_active: boolean
  created_at: string
  variants: LeagueMerchVariant[]
}

export type MerchOrder = {
  id: string
  organization_id: string
  league_id: string | null
  registration_id: string | null
  user_id: string | null
  buyer_name: string | null
  buyer_email: string | null
  created_by_admin: string | null
  sale_source: 'online' | 'in_person'
  item_id: string
  variant_id: string | null
  quantity: number
  unit_price_cents: number
  discount_cents: number
  discount_code_id: string | null
  status: 'pending' | 'paid' | 'fulfilled' | 'cancelled'
  notes: string | null
  payment_id: string | null
  created_at: string
  fulfilled_at: string | null
  paid_at: string | null
  payment_method: string | null
  paid_by: string | null
  /**
   * Actual amount collected when an admin marks the order paid manually.
   * NULL means the standard price was charged. When set, the orders table
   * shows a diff badge so the override is visible at a glance.
   */
  amount_paid_cents: number | null
  // joined fields
  player_name?: string | null
  player_email?: string | null
  item_name?: string
  variant_label?: string | null
  league_name?: string | null
  discount_code_label?: string | null
  paid_by_name?: string | null
}

export type MerchOrderInput = {
  itemId: string
  variantId: string | null
  quantity: number
  unitPriceCents: number
}

// ── Helpers ────────────────────────────────────────────────────────────────────

async function getCallerRole(orgId: string) {
  const supabase = await createServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null

  const db = createServiceRoleClient()
  const { data: member } = await db
    .from('org_members')
    .select('role')
    .eq('organization_id', orgId)
    .eq('user_id', user.id).eq('status', 'active')
    .single()

  return member?.role ?? null
}

// ── Read actions ───────────────────────────────────────────────────────────────

/** Fetch all merchandise items (active + inactive) for the org's item library. */
export async function getMerchandiseItems(orgId: string): Promise<MerchItem[]> {
  await requireCurrentOrgAdmin({ orgId })
  const db = createServiceRoleClient()


  const { data: items, error } = await db
    .from('merchandise_items')
    .select('*')
    .eq('organization_id', orgId)
    .order('created_at', { ascending: true })

  if (error || !items) return []


  const { data: variants } = await db
    .from('merchandise_variants')
    .select('*')
    .in('item_id', (items as unknown as MerchItem[]).map((i) => i.id))
    .order('sort_order', { ascending: true })

  const variantsByItem = new Map<string, MerchVariant[]>()
  for (const v of (variants ?? []) as MerchVariantRow[]) {
    const arr = variantsByItem.get(v.item_id) ?? []
    arr.push(v)
    variantsByItem.set(v.item_id, arr)
  }

  return (items as unknown as MerchItem[]).map((item) => ({
    ...item,
    variants: variantsByItem.get(item.id) ?? [],
  }))
}

/**
 * Fetch items + variants attached to a specific league (active items only).
 * Returns LeagueMerchItem[] with:
 *   - price_override_cents: league-specific price override
 *   - effective_price_cents: override ?? base price
 *   - variants[].available_stock: stock_quantity minus active (pending+paid) orders
 */
export async function getLeagueMerchandise(leagueId: string): Promise<LeagueMerchItem[]> {
  const db = createServiceRoleClient()


  const { data: rows, error } = await db
    .from('league_merchandise')
    .select('item_id, price_override_cents')
    .eq('league_id', leagueId)

  if (error || !rows || (rows as { item_id: string; price_override_cents: number | null }[]).length === 0) return []

  const typedRows = rows as { item_id: string; price_override_cents: number | null }[]
  const itemIds = typedRows.map((r) => r.item_id)
  const priceOverrideMap = new Map<string, number | null>(
    typedRows.map((r) => [r.item_id, r.price_override_cents])
  )


  const [{ data: items }, { data: variants }, { data: activeOrders }] = await Promise.all([

    db.from('merchandise_items')
      .select('*')
      .in('id', itemIds)
      .eq('is_active', true)
      .order('created_at', { ascending: true }),

    db.from('merchandise_variants')
      .select('*')
      .in('item_id', itemIds)
      .order('sort_order', { ascending: true }),
    // Active order quantities per variant — used for stock enforcement

    db.from('merchandise_orders')
      .select('variant_id, quantity')
      .eq('league_id', leagueId)
      .in('status', ['pending', 'paid'])
      .not('variant_id', 'is', null),
  ])

  // Sum ordered quantities per variant
  const orderedByVariant = new Map<string, number>()
  for (const order of (activeOrders ?? []) as { variant_id: string; quantity: number }[]) {
    if (order.variant_id) {
      orderedByVariant.set(
        order.variant_id,
        (orderedByVariant.get(order.variant_id) ?? 0) + order.quantity
      )
    }
  }

  // Build variant map with computed available_stock
  const variantsByItem = new Map<string, LeagueMerchVariant[]>()
  for (const v of (variants ?? []) as MerchVariantRow[]) {
    const arr = variantsByItem.get(v.item_id) ?? []
    const ordered = orderedByVariant.get(v.id) ?? 0
    arr.push({
      id: v.id,
      label: v.label,
      colour: v.colour ?? null,
      size: v.size ?? null,
      stock_quantity: v.stock_quantity,
      available_stock: v.stock_quantity !== null ? Math.max(0, v.stock_quantity - ordered) : null,
      sort_order: v.sort_order,
    })
    variantsByItem.set(v.item_id, arr)
  }

  return (items as unknown as MerchItem[]).map((item) => {
    const priceOverride = priceOverrideMap.get(item.id) ?? null
    return {
      ...item,
      price_override_cents: priceOverride,
      effective_price_cents: priceOverride ?? item.price_cents,
      variants: variantsByItem.get(item.id) ?? [],
    }
  })
}

/** Fetch all orders for a league with joined player and item details. */
export async function getMerchandiseOrders(leagueId: string): Promise<MerchOrder[]> {
  await requireCurrentOrgAdmin({ leagueId })
  const db = createServiceRoleClient()


  const { data: orders, error } = await db
    .from('merchandise_orders')
    .select('*')
    .eq('league_id', leagueId)
    .order('created_at', { ascending: false })

  if (error || !orders || (orders as MerchOrder[]).length === 0) return []

  const typedOrders = orders as MerchOrder[]
  const userIds = [...new Set(typedOrders.map((o) => o.user_id).filter(Boolean) as string[])]
  const itemIds = [...new Set(typedOrders.map((o) => o.item_id))]
  const variantIds = typedOrders.map((o) => o.variant_id).filter(Boolean) as string[]
  const discountCodeIds = typedOrders.map((o) => o.discount_code_id).filter(Boolean) as string[]
  const paidByIds = [...new Set(typedOrders.map((o) => o.paid_by).filter(Boolean) as string[])]

  const [{ data: profiles }, { data: items }, { data: variantRows }, { data: discountCodes }, { data: paidByProfiles }] = await Promise.all([
    db.from('profiles').select('id, full_name, email').in('id', userIds),

    db.from('merchandise_items').select('id, name').in('id', itemIds),
    variantIds.length > 0

      ? db.from('merchandise_variants').select('id, label').in('id', variantIds)
      : Promise.resolve({ data: [] }),
    discountCodeIds.length > 0

      ? db.from('discount_codes').select('id, code').in('id', discountCodeIds)
      : Promise.resolve({ data: [] }),
    paidByIds.length > 0
      ? db.from('profiles').select('id, full_name').in('id', paidByIds)
      : Promise.resolve({ data: [] }),
  ])

  const profileMap = new Map<string, { full_name: string | null; email: string | null }>()
  for (const p of (profiles ?? []) as { id: string; full_name: string | null; email: string | null }[]) {
    profileMap.set(p.id, p)
  }

  const itemMap = new Map<string, string>()
  for (const i of (items ?? []) as { id: string; name: string }[]) {
    itemMap.set(i.id, i.name)
  }

  const variantMap = new Map<string, string>()
  for (const v of (variantRows ?? []) as { id: string; label: string }[]) {
    variantMap.set(v.id, v.label)
  }

  const discountCodeMap = new Map<string, string>()
  for (const d of (discountCodes ?? []) as { id: string; code: string }[]) {
    discountCodeMap.set(d.id, d.code)
  }

  const paidByMap = new Map<string, string>()
  for (const p of (paidByProfiles ?? []) as { id: string; full_name: string | null }[]) {
    if (p.full_name) paidByMap.set(p.id, p.full_name)
  }

  return typedOrders.map((order) => ({
    ...order,
    player_name: (order.user_id ? profileMap.get(order.user_id)?.full_name : null) ?? order.buyer_name ?? null,
    player_email: (order.user_id ? profileMap.get(order.user_id)?.email : null) ?? order.buyer_email ?? null,
    item_name: itemMap.get(order.item_id) ?? 'Unknown item',
    variant_label: order.variant_id ? (variantMap.get(order.variant_id) ?? null) : null,
    discount_code_label: order.discount_code_id ? (discountCodeMap.get(order.discount_code_id) ?? null) : null,
    paid_by_name: order.paid_by ? (paidByMap.get(order.paid_by) ?? null) : null,
  }))
}

// ── Write actions ──────────────────────────────────────────────────────────────

/** Upload an image for a merchandise item. Org/league admin only. */
export async function uploadMerchandiseImage(
  itemId: string,
  formData: FormData
): Promise<{ error: string | null; url: string | null }> {
  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  const role = await getCallerRole(org.id)
  if (role !== 'org_admin') {
    return { error: 'Unauthorized', url: null }
  }

  const file = formData.get('image') as File | null
  if (!file || file.size === 0) return { error: 'No file provided', url: null }
  if (file.size > 5 * 1024 * 1024) return { error: 'File must be under 5 MB', url: null }

  const allowedTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif']
  if (!allowedTypes.includes(file.type)) {
    return { error: 'File must be JPEG, PNG, GIF, or WebP', url: null }
  }

  const db = createServiceRoleClient()
  const arrayBuffer = await file.arrayBuffer()

  const converted = await convertToWebP(arrayBuffer, file.type, { maxWidth: 1200, maxHeight: 1200 })
  const uploadBytes = converted?.buffer ?? Buffer.from(arrayBuffer)
  const uploadType = converted?.contentType ?? file.type
  const ext = converted ? 'webp' : (file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg')
  const path = `${org.id}/${itemId}.${ext}`

  const { error: uploadError } = await db.storage
    .from('merchandise-images')
    .upload(path, uploadBytes, { contentType: uploadType, upsert: true })

  if (uploadError) return { error: uploadError.message, url: null }

  const { data: { publicUrl } } = db.storage
    .from('merchandise-images')
    .getPublicUrl(path)

  const url = `${publicUrl}?t=${Date.now()}`

  // Persist on the item row

  await db
    .from('merchandise_items')
    .update({ image_url: url })
    .eq('id', itemId)
    .eq('organization_id', org.id)

  revalidatePath('/admin/settings/merchandise')
  return { error: null, url }
}

/** Upload an additional gallery image for a merchandise item (appended to additional_images). */
export async function uploadMerchandiseGalleryImage(
  itemId: string,
  formData: FormData
): Promise<{ error: string | null; url: string | null }> {
  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  const role = await getCallerRole(org.id)
  if (role !== 'org_admin') {
    return { error: 'Unauthorized', url: null }
  }

  const file = formData.get('image') as File | null
  if (!file || file.size === 0) return { error: 'No file provided', url: null }
  if (file.size > 5 * 1024 * 1024) return { error: 'File must be under 5 MB', url: null }

  const allowedTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif']
  if (!allowedTypes.includes(file.type)) {
    return { error: 'File must be JPEG, PNG, GIF, or WebP', url: null }
  }

  const db = createServiceRoleClient()
  const arrayBuffer = await file.arrayBuffer()

  const converted = await convertToWebP(arrayBuffer, file.type, { maxWidth: 1200, maxHeight: 1200 })
  const uploadBytes = converted?.buffer ?? Buffer.from(arrayBuffer)
  const uploadType = converted?.contentType ?? file.type
  const ext = converted ? 'webp' : (file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg')
  const path = `${org.id}/${itemId}-gallery-${Date.now()}.${ext}`

  const { error: uploadError } = await db.storage
    .from('merchandise-images')
    .upload(path, uploadBytes, { contentType: uploadType, upsert: false })

  if (uploadError) return { error: uploadError.message, url: null }

  const { data: { publicUrl } } = db.storage.from('merchandise-images').getPublicUrl(path)
  const url = `${publicUrl}?t=${Date.now()}`

  // Append to additional_images array

  const { data: item } = await db
    .from('merchandise_items')
    .select('additional_images')
    .eq('id', itemId)
    .eq('organization_id', org.id)
    .single()

  const existing: string[] = (item?.additional_images as string[] | null) ?? []

  await db
    .from('merchandise_items')
    .update({ additional_images: [...existing, url] })
    .eq('id', itemId)
    .eq('organization_id', org.id)

  revalidatePath('/admin/settings/merchandise')
  return { error: null, url }
}

/** Remove a gallery image from a merchandise item. */
export async function removeMerchandiseGalleryImage(
  itemId: string,
  imageUrl: string
): Promise<{ error: string | null }> {
  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  const role = await getCallerRole(org.id)
  if (role !== 'org_admin') {
    return { error: 'Unauthorized' }
  }

  const db = createServiceRoleClient()


  const { data: item } = await db
    .from('merchandise_items')
    .select('additional_images')
    .eq('id', itemId)
    .eq('organization_id', org.id)
    .single()

  const existing: string[] = (item?.additional_images as string[] | null) ?? []

  await db
    .from('merchandise_items')
    .update({ additional_images: existing.filter((u: string) => u !== imageUrl) })
    .eq('id', itemId)
    .eq('organization_id', org.id)

  revalidatePath('/admin/settings/merchandise')
  return { error: null }
}

/** Create or update a merchandise item. Org admin only. */
export async function upsertMerchandiseItem(data: {
  id?: string
  name: string
  description?: string | null
  price_cents: number
  cost_cents?: number | null
  currency?: string
  image_url?: string | null
  is_active?: boolean
  shop_enabled?: boolean
  stock_quantity?: number | null
  low_stock_threshold?: number
}): Promise<{ error: string | null; id: string | null }> {
  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  const role = await getCallerRole(org.id)
  if (role !== 'org_admin') {
    return { error: 'Unauthorized', id: null }
  }

  const db = createServiceRoleClient()
  const row = {
    organization_id: org.id,
    name: data.name.trim(),
    description: data.description?.trim() ?? null,
    price_cents: data.price_cents,
    cost_cents: data.cost_cents ?? null,
    currency: data.currency ?? 'cad',
    image_url: data.image_url ?? null,
    is_active: data.is_active ?? true,
    shop_enabled: data.shop_enabled ?? false,
    stock_quantity: data.stock_quantity ?? null,
    low_stock_threshold: data.low_stock_threshold ?? 5,
  }

  if (data.id) {

    const { error } = await db
      .from('merchandise_items')
      .update(row)
      .eq('id', data.id)
      .eq('organization_id', org.id)

    if (error) return { error: error.message, id: null }
    revalidatePath('/admin/settings/merchandise')
    return { error: null, id: data.id }
  } else {

    const { data: inserted, error } = await db
      .from('merchandise_items')
      .insert(row)
      .select('id')
      .single()

    if (error) return { error: error.message, id: null }
    revalidatePath('/admin/settings/merchandise')
    return { error: null, id: (inserted as { id: string }).id }
  }
}

/** Soft-delete a merchandise item (set is_active=false). Org admin only. */
export async function deleteMerchandiseItem(itemId: string): Promise<{ error: string | null }> {
  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  const role = await getCallerRole(org.id)
  if (role !== 'org_admin') {
    return { error: 'Unauthorized' }
  }

  const db = createServiceRoleClient()

  const { error } = await db
    .from('merchandise_items')
    .update({ is_active: false })
    .eq('id', itemId)
    .eq('organization_id', org.id)

  if (error) return { error: error.message }
  revalidatePath('/admin/settings/merchandise')
  return { error: null }
}

/** Replace all variants for an item. Pass an empty array to remove all. */
const variantInputSchema = z.array(z.object({
  id: z.string().uuid().nullish(),
  label: z.string().max(80).nullish(),
  colour: z.string().max(40).nullish(),
  size: z.string().max(40).nullish(),
  stock_quantity: z.number().int().min(0).nullish(),
})).max(200)

/**
 * Saves an item's options IN PLACE (lib/merch-options.ts#planVariantSave):
 * options that still exist keep their id, so past orders and carts keep their
 * size/colour — the old delete-and-reinsert set every order's variant to null.
 * `colourImages` (colour → one of the item's own photos) is saved on the item.
 */
export async function upsertMerchandiseVariants(
  itemId: string,
  variants: VariantInput[],
  colourImages?: Record<string, string> | null,
): Promise<{ error: string | null }> {
  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  const role = await getCallerRole(org.id)
  if (role !== 'org_admin') {
    return { error: 'Unauthorized' }
  }

  const parsed = variantInputSchema.safeParse(variants)
  if (!parsed.success) return { error: 'Invalid options' }
  const invalid = validateVariantInput(parsed.data)
  if (invalid) return { error: invalid }

  const db = createServiceRoleClient()

  // Verify the item belongs to this org
  const { data: item } = await db
    .from('merchandise_items')
    .select('id, image_url, additional_images')
    .eq('id', itemId)
    .eq('organization_id', org.id)
    .single()

  if (!item) return { error: 'Item not found' }

  const { data: existing, error: readErr } = await db
    .from('merchandise_variants')
    .select('id, label, colour, size')
    .eq('item_id', itemId)
  if (readErr) return { error: readErr.message }

  const plan = planVariantSave((existing ?? []) as ExistingVariant[], parsed.data)

  // Removals first: a kept row may be renamed to a label a removed row had.
  if (plan.remove.length > 0) {
    const { error } = await db.from('merchandise_variants').delete().eq('item_id', itemId).in('id', plan.remove)
    if (error) return { error: error.message }
  }
  for (const { id, ...row } of plan.update) {
    const { error } = await db.from('merchandise_variants').update(row).eq('id', id).eq('item_id', itemId)
    if (error) return { error: error.message }
  }
  if (plan.insert.length > 0) {
    const { error } = await db.from('merchandise_variants').insert(plan.insert.map((row) => ({ ...row, item_id: itemId })))
    if (error) return { error: error.message }
  }

  if (colourImages !== undefined) {
    const photos = [item.image_url, ...((item.additional_images as string[] | null) ?? [])].filter(Boolean) as string[]
    const colours = optionAxes(parsed.data.map((v) => ({ colour: v.colour ?? null, size: v.size ?? null }))).colours
    const { error } = await db.from('merchandise_items')
      .update({ colour_images: cleanColourImages(colourImages, colours, photos) })
      .eq('id', itemId).eq('organization_id', org.id)
    if (error) return { error: error.message }
  }

  revalidatePath('/admin/settings/merchandise')
  revalidatePath('/shop')
  return { error: null }
}

/** Attach or detach an item from a league. */
export async function toggleLeagueMerchandise(
  leagueId: string,
  itemId: string,
  enabled: boolean
): Promise<{ error: string | null }> {
  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  const role = await getCallerRole(org.id)
  if (!role || !['org_admin', 'league_admin'].includes(role)) {
    return { error: 'Unauthorized' }
  }
  const access = await assertEventAdmin(org, { league: leagueId })
  if (access.error !== undefined) return { error: access.error }

  const db = createServiceRoleClient()

  // Both the event and the item must be this org's (these rows carry no
  // organization_id of their own, so scoping happens here).
  const [{ data: ownLeague }, { data: ownItem }] = await Promise.all([
    db.from('leagues').select('id').eq('id', leagueId).eq('organization_id', org.id).maybeSingle(),
    db.from('merchandise_items').select('id').eq('id', itemId).eq('organization_id', org.id).maybeSingle(),
  ])
  if (!ownLeague || !ownItem) return { error: 'Not found' }

  if (enabled) {

    const { error } = await db
      .from('league_merchandise')
      .upsert({ league_id: leagueId, item_id: itemId }, { onConflict: 'league_id,item_id', ignoreDuplicates: true })

    if (error) return { error: error.message }
  } else {

    const { error } = await db
      .from('league_merchandise')
      .delete()
      .eq('league_id', leagueId)
      .eq('item_id', itemId)

    if (error) return { error: error.message }
  }

  revalidatePath(`/admin/events/${leagueId}/merchandise`)
  return { error: null }
}

/** Set or clear a per-event price override for a league merchandise item. */
export async function updateLeagueMerchandisePrice(
  leagueId: string,
  itemId: string,
  priceOverrideCents: number | null
): Promise<{ error: string | null }> {
  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  const role = await getCallerRole(org.id)
  if (!role || !['org_admin', 'league_admin'].includes(role)) {
    return { error: 'Unauthorized' }
  }
  const access = await assertEventAdmin(org, { league: leagueId })
  if (access.error !== undefined) return { error: access.error }

  const db = createServiceRoleClient()

  // Both the event and the item must be this org's (these rows carry no
  // organization_id of their own, so scoping happens here).
  const [{ data: ownLeague }, { data: ownItem }] = await Promise.all([
    db.from('leagues').select('id').eq('id', leagueId).eq('organization_id', org.id).maybeSingle(),
    db.from('merchandise_items').select('id').eq('id', itemId).eq('organization_id', org.id).maybeSingle(),
  ])
  if (!ownLeague || !ownItem) return { error: 'Not found' }

  const { error } = await db
    .from('league_merchandise')
    .update({ price_override_cents: priceOverrideCents })
    .eq('league_id', leagueId)
    .eq('item_id', itemId)

  if (error) return { error: error.message }
  revalidatePath(`/admin/events/${leagueId}/merchandise`)
  return { error: null }
}

/** Create pending merchandise orders before Stripe redirect. */
// createMerchandiseOrders was removed in the security sweep. It was an
// unreferenced 'use server' export that inserted merchandise_orders rows with
// a client-supplied unitPriceCents and no auth check — a callable endpoint
// letting anyone create orders at any price. Nothing referenced it; the real
// order path goes through the Stripe checkout routes, which price server-side.
// Restore from git history if needed, with a price lookup and an admin check.

/** Mark a single pending order as paid (manual/offline payment orgs). */
export async function markMerchandiseOrderPaid(
  orderId: string,
  { method, notes, amountCents }: { method?: string; notes?: string; amountCents?: number } = {}
): Promise<{ error: string | null; collectedByName?: string | null }> {
  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  const role = await getCallerRole(org.id)
  if (!role || !['org_admin', 'league_admin'].includes(role)) {
    return { error: 'Unauthorized' }
  }
  const access = await assertEventAdmin(org, { merchOrder: orderId })
  if (access.error !== undefined) return { error: access.error }

  const supabase = await createServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  const db = createServiceRoleClient()

  // Fetch current status so we know whether to advance it or leave it at fulfilled

  const { data: current } = await db
    .from('merchandise_orders')
    .select('status')
    .eq('id', orderId)
    .eq('organization_id', org.id)
    .single()

  if (!current) return { error: 'Order not found' }
  if (current.status === 'paid' || current.status === 'cancelled') {
    return { error: null } // already paid or cancelled — no-op
  }

  // If already fulfilled, stay fulfilled; if pending, advance to paid
  const newStatus = current.status === 'fulfilled' ? 'fulfilled' : 'paid'

  // Fetch the order's standard price to determine if an override is needed

  const { data: orderRow } = await db
    .from('merchandise_orders')
    .select('unit_price_cents, quantity, discount_cents')
    .eq('id', orderId)
    .eq('organization_id', org.id)
    .single() as { data: { unit_price_cents: number; quantity: number; discount_cents: number } | null }

  const standardAmountCents = orderRow
    ? orderRow.unit_price_cents * orderRow.quantity - (orderRow.discount_cents ?? 0)
    : null

  // Store the override only when it differs from the standard price
  const amountPaidCents = amountCents !== undefined && standardAmountCents !== null && amountCents !== standardAmountCents
    ? amountCents
    : null


  const { error } = await db
    .from('merchandise_orders')
    .update({
      status: newStatus,
      paid_at: new Date().toISOString(),
      payment_method: method ?? null,
      paid_by: user?.id ?? null,
      notes: notes?.trim() || null,
      amount_paid_cents: amountPaidCents,
    })
    .eq('id', orderId)
    .eq('organization_id', org.id)

  if (error) return { error: error.message }

  // Resolve the admin's name for the optimistic UI update
  let collectedByName: string | null = null
  if (user?.id) {
    const { data: profile } = await db.from('profiles').select('full_name').eq('id', user.id).single()
    collectedByName = profile?.full_name ?? null
  }

  revalidatePath('/admin/shop')
  return { error: null, collectedByName }
}

/** Mark a single order as fulfilled. */
export async function fulfillMerchandiseOrder(orderId: string): Promise<{ error: string | null }> {
  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  const role = await getCallerRole(org.id)
  if (!role || !['org_admin', 'league_admin'].includes(role)) {
    return { error: 'Unauthorized' }
  }
  const access = await assertEventAdmin(org, { merchOrder: orderId })
  if (access.error !== undefined) return { error: access.error }

  const db = createServiceRoleClient()

  const { error } = await db
    .from('merchandise_orders')
    .update({ status: 'fulfilled', fulfilled_at: new Date().toISOString() })
    .eq('id', orderId)
    .eq('organization_id', org.id)

  if (error) return { error: error.message }
  return { error: null }
}

/** Bulk fulfill all pending/paid orders for a league. */
export async function fulfillAllMerchandiseOrders(leagueId: string): Promise<{ error: string | null; count: number }> {
  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  const role = await getCallerRole(org.id)
  if (!role || !['org_admin', 'league_admin'].includes(role)) {
    return { error: 'Unauthorized', count: 0 }
  }
  const access = await assertEventAdmin(org, { league: leagueId })
  if (access.error !== undefined) return { error: access.error, count: 0 }

  const db = createServiceRoleClient()

  const { data, error } = await db
    .from('merchandise_orders')
    .update({ status: 'fulfilled', fulfilled_at: new Date().toISOString() })
    .eq('league_id', leagueId)
    .eq('organization_id', org.id)
    .in('status', ['pending', 'paid'])
    .select('id')

  if (error) return { error: error.message, count: 0 }
  return { error: null, count: ((data ?? []) as unknown[]).length }
}

/** Cancel all pending orders for a registration (player abandoned checkout). */
export async function cancelMerchandiseOrders(registrationId: string): Promise<{ error: string | null }> {
  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  const role = await getCallerRole(org.id)
  if (!role || !['org_admin', 'league_admin'].includes(role)) return { error: 'Unauthorized' }
  const access = await assertEventAdmin(org, { registration: registrationId })
  if (access.error !== undefined) return { error: access.error }

  const db = createServiceRoleClient()

  const { error } = await db
    .from('merchandise_orders')
    .update({ status: 'cancelled' })
    .eq('registration_id', registrationId)
    .eq('organization_id', org.id)
    .eq('status', 'pending')

  if (error) return { error: error.message }
  return { error: null }
}

export type InPersonSaleLine = {
  itemId: string
  variantId: string | null
  quantity: number
  unitPriceCents: number
}

/**
 * Record an in-person / off-system sale to a non-registered buyer (spectator,
 * walk-up). Creates merchandise_orders rows with no user_id, marks them paid
 * (and optionally fulfilled), and decrements stock the same way the online shop
 * does. Inventory is the merchandise_*.stock_quantity column for shop-style
 * sales, so we decrement it directly rather than relying on order-count
 * reservations (which is how the league/registration path tracks stock).
 */
export async function recordInPersonSale(input: {
  lines: InPersonSaleLine[]
  buyerName?: string
  buyerEmail?: string
  paymentMethod: string        // cash | etransfer | card | other
  fulfillNow: boolean          // true → paid + fulfilled; false → paid, stays in queue
  notes?: string
}): Promise<{ error: string | null; orderIds: string[] }> {
  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  const role = await getCallerRole(org.id)
  if (!role || !['org_admin', 'league_admin'].includes(role)) {
    return { error: 'Unauthorized', orderIds: [] }
  }

  const lines = input.lines.filter((l) => l.quantity > 0)
  if (lines.length === 0) return { error: 'Add at least one item.', orderIds: [] }

  const supabase = await createServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  const db = createServiceRoleClient()
  const now = new Date().toISOString()

  // Validate items belong to this org (and resolve variant ↔ item).
  const itemIds = [...new Set(lines.map((l) => l.itemId))]

  const { data: items } = await db
    .from('merchandise_items')
    .select('id')
    .eq('organization_id', org.id)
    .in('id', itemIds)
  const validItemIds = new Set(((items ?? []) as { id: string }[]).map((i) => i.id))
  if (lines.some((l) => !validItemIds.has(l.itemId))) {
    return { error: 'One or more items are not part of this organization.', orderIds: [] }
  }
  // …and each variant must belong to its line's item (else another org's
  // variant stock could be decremented below).
  const variantIds = [...new Set(lines.map((l) => l.variantId).filter(Boolean) as string[])]
  if (variantIds.length > 0) {
    const { data: variants } = await db
      .from('merchandise_variants').select('id, item_id').in('id', variantIds)
    const itemOf = new Map(((variants ?? []) as { id: string; item_id: string }[]).map((v) => [v.id, v.item_id]))
    if (lines.some((l) => l.variantId && itemOf.get(l.variantId) !== l.itemId)) {
      return { error: 'One or more sizes don\u2019t match their item.', orderIds: [] }
    }
  }

  // Insert the order rows (the sale + revenue ledger).
  const rows = lines.map((l) => ({
    organization_id: org.id,
    league_id: null,
    registration_id: null,
    user_id: null,
    buyer_name: input.buyerName?.trim() || null,
    buyer_email: input.buyerEmail?.trim() || null,
    created_by_admin: user?.id ?? null,
    sale_source: 'in_person',
    item_id: l.itemId,
    variant_id: l.variantId ?? null,
    quantity: l.quantity,
    unit_price_cents: l.unitPriceCents,
    status: input.fulfillNow ? 'fulfilled' : 'paid',
    paid_at: now,
    payment_method: input.paymentMethod,
    paid_by: user?.id ?? null,
    fulfilled_at: input.fulfillNow ? now : null,
    notes: input.notes?.trim() || null,
  }))


  const { data: inserted, error } = await db
    .from('merchandise_orders')
    .insert(rows)
    .select('id')
  if (error) return { error: error.message, orderIds: [] }
  const orderIds = ((inserted ?? []) as { id: string }[]).map((r) => r.id)

  // Decrement stock the same way the shop checkout does: variant-level stock
  // when a variant is chosen, otherwise item-level stock. null stock = unlimited
  // (skip). Clamp at 0 — the admin physically holds the goods, so we never block.
  for (const l of lines) {
    const table = l.variantId ? 'merchandise_variants' : 'merchandise_items'
    const id = l.variantId ?? l.itemId

    const { data: row } = await db
      .from(table)
      .select('stock_quantity')
      .eq('id', id)
      .single() as { data: { stock_quantity: number | null } | null }
    if (!row || row.stock_quantity === null) continue // untracked / unlimited
    const newQty = Math.max(0, row.stock_quantity - l.quantity)

    await db.from(table).update({ stock_quantity: newQty }).eq('id', id)
  }

  // Low-stock alert (uses the freshly decremented values).
  await checkAndNotifyLowStock(org.id, orderIds)

  revalidatePath('/admin/shop')
  return { error: null, orderIds }
}

// ── Standalone Shop ────────────────────────────────────────────────────────────

/** Fetch items available in the standalone shop (shop_enabled=true, active). */
export async function getShopItems(orgId: string): Promise<ShopItem[]> {
  const db = createServiceRoleClient()


  const { data: items, error } = await db
    .from('merchandise_items')
    .select('id, name, description, price_cents, currency, image_url, additional_images, colour_images')
    .eq('organization_id', orgId)
    .eq('shop_enabled', true)
    .eq('is_active', true)
    .order('name')

  if (error || !items) return []

  const itemIds = (items as ShopItem[]).map((i) => i.id)


  const { data: variants } = await db
    .from('merchandise_variants')
    .select('id, item_id, label, colour, size, stock_quantity, sort_order')
    .in('item_id', itemIds)
    .order('sort_order', { ascending: true })

  const variantsByItem = new Map<string, MerchVariant[]>()
  for (const v of (variants ?? []) as MerchVariantRow[]) {
    const arr = variantsByItem.get(v.item_id) ?? []
    arr.push({ id: v.id, label: v.label, colour: v.colour ?? null, size: v.size ?? null, stock_quantity: v.stock_quantity, sort_order: v.sort_order })
    variantsByItem.set(v.item_id, arr)
  }

  return (items as ShopItem[]).map((item) => ({
    ...item,
    // Keep the full description (with line breaks) — the modal preserves them.
    // The card derives its own collapsed, truncated preview, so no normalization
    // is needed here.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    additional_images: (item as any).additional_images ?? [],
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    colour_images: ((item as any).colour_images as Record<string, string> | null) ?? null,
    variants: variantsByItem.get(item.id) ?? [],
  }))
}

/** Fetch all standalone shop orders (league_id IS NULL) for an org. */
export async function getShopOrders(orgId: string): Promise<MerchOrder[]> {
  await requireCurrentOrgAdmin({ orgId }, ['org_admin'])
  const db = createServiceRoleClient()


  const { data: orders, error } = await db
    .from('merchandise_orders')
    .select('*')
    .eq('organization_id', orgId)
    .is('league_id', null)
    .order('created_at', { ascending: false })

  if (error || !orders || (orders as MerchOrder[]).length === 0) return []

  const typedOrders = orders as MerchOrder[]
  const userIds = [...new Set(typedOrders.map((o) => o.user_id).filter(Boolean) as string[])]
  const itemIds = [...new Set(typedOrders.map((o) => o.item_id))]
  const variantIds = typedOrders.map((o) => o.variant_id).filter(Boolean) as string[]
  const discountCodeIds = typedOrders.map((o) => o.discount_code_id).filter(Boolean) as string[]
  const paidByIds = [...new Set(typedOrders.map((o) => o.paid_by).filter(Boolean) as string[])]

  const [{ data: profiles }, { data: items }, { data: variantRows }, { data: discountCodes }, { data: paidByProfiles }] = await Promise.all([
    db.from('profiles').select('id, full_name, email').in('id', userIds),

    db.from('merchandise_items').select('id, name').in('id', itemIds),
    variantIds.length > 0

      ? db.from('merchandise_variants').select('id, label').in('id', variantIds)
      : Promise.resolve({ data: [] }),
    discountCodeIds.length > 0

      ? db.from('discount_codes').select('id, code').in('id', discountCodeIds)
      : Promise.resolve({ data: [] }),
    paidByIds.length > 0
      ? db.from('profiles').select('id, full_name').in('id', paidByIds)
      : Promise.resolve({ data: [] }),
  ])

  const profileMap = new Map<string, { full_name: string | null; email: string | null }>()
  for (const p of (profiles ?? []) as { id: string; full_name: string | null; email: string | null }[]) {
    profileMap.set(p.id, p)
  }
  const itemMap = new Map<string, string>()
  for (const i of (items ?? []) as { id: string; name: string }[]) {
    itemMap.set(i.id, i.name)
  }
  const variantMap = new Map<string, string>()
  for (const v of (variantRows ?? []) as { id: string; label: string }[]) {
    variantMap.set(v.id, v.label)
  }
  const discountCodeMap = new Map<string, string>()
  for (const d of (discountCodes ?? []) as { id: string; code: string }[]) {
    discountCodeMap.set(d.id, d.code)
  }
  const paidByMap = new Map<string, string>()
  for (const p of (paidByProfiles ?? []) as { id: string; full_name: string | null }[]) {
    if (p.full_name) paidByMap.set(p.id, p.full_name)
  }

  return typedOrders.map((order) => ({
    ...order,
    player_name: (order.user_id ? profileMap.get(order.user_id)?.full_name : null) ?? order.buyer_name ?? null,
    player_email: (order.user_id ? profileMap.get(order.user_id)?.email : null) ?? order.buyer_email ?? null,
    item_name: itemMap.get(order.item_id) ?? 'Unknown item',
    variant_label: order.variant_id ? (variantMap.get(order.variant_id) ?? null) : null,
    discount_code_label: order.discount_code_id ? (discountCodeMap.get(order.discount_code_id) ?? null) : null,
    paid_by_name: order.paid_by ? (paidByMap.get(order.paid_by) ?? null) : null,
  }))
}

/** Fetch ALL merchandise orders for an org across shop + all events, with league name. */
export async function getAllMerchandiseOrders(orgId: string): Promise<MerchOrder[]> {
  await requireCurrentOrgAdmin({ orgId }, ['org_admin'])
  const db = createServiceRoleClient()


  const { data: orders, error } = await db
    .from('merchandise_orders')
    .select('*')
    .eq('organization_id', orgId)
    .order('created_at', { ascending: false })

  if (error || !orders || (orders as MerchOrder[]).length === 0) return []

  const typedOrders = orders as MerchOrder[]
  const userIds = [...new Set(typedOrders.map((o) => o.user_id).filter(Boolean) as string[])]
  const itemIds = [...new Set(typedOrders.map((o) => o.item_id))]
  const variantIds = typedOrders.map((o) => o.variant_id).filter(Boolean) as string[]
  const leagueIds = typedOrders.map((o) => o.league_id).filter(Boolean) as string[]
  const discountCodeIds = typedOrders.map((o) => o.discount_code_id).filter(Boolean) as string[]
  const paidByIds = [...new Set(typedOrders.map((o) => o.paid_by).filter(Boolean) as string[])]

  const [{ data: profiles }, { data: items }, { data: variantRows }, { data: leagues }, { data: discountCodes }, { data: paidByProfiles }] = await Promise.all([
    db.from('profiles').select('id, full_name, email').in('id', userIds),

    db.from('merchandise_items').select('id, name').in('id', itemIds),
    variantIds.length > 0

      ? db.from('merchandise_variants').select('id, label').in('id', variantIds)
      : Promise.resolve({ data: [] }),
    leagueIds.length > 0
      ? db.from('leagues').select('id, name').in('id', leagueIds)
      : Promise.resolve({ data: [] }),
    discountCodeIds.length > 0

      ? db.from('discount_codes').select('id, code').in('id', discountCodeIds)
      : Promise.resolve({ data: [] }),
    paidByIds.length > 0
      ? db.from('profiles').select('id, full_name').in('id', paidByIds)
      : Promise.resolve({ data: [] }),
  ])

  const profileMap = new Map<string, { full_name: string | null; email: string | null }>()
  for (const p of (profiles ?? []) as { id: string; full_name: string | null; email: string | null }[]) {
    profileMap.set(p.id, p)
  }
  const itemMap = new Map<string, string>()
  for (const i of (items ?? []) as { id: string; name: string }[]) {
    itemMap.set(i.id, i.name)
  }
  const variantMap = new Map<string, string>()
  for (const v of (variantRows ?? []) as { id: string; label: string }[]) {
    variantMap.set(v.id, v.label)
  }
  const leagueMap = new Map<string, string>()
  for (const l of (leagues ?? []) as { id: string; name: string }[]) {
    leagueMap.set(l.id, l.name)
  }
  const discountCodeMap = new Map<string, string>()
  for (const d of (discountCodes ?? []) as { id: string; code: string }[]) {
    discountCodeMap.set(d.id, d.code)
  }
  const paidByMap = new Map<string, string>()
  for (const p of (paidByProfiles ?? []) as { id: string; full_name: string | null }[]) {
    if (p.full_name) paidByMap.set(p.id, p.full_name)
  }

  return typedOrders.map((order) => ({
    ...order,
    player_name: (order.user_id ? profileMap.get(order.user_id)?.full_name : null) ?? order.buyer_name ?? null,
    player_email: (order.user_id ? profileMap.get(order.user_id)?.email : null) ?? order.buyer_email ?? null,
    item_name: itemMap.get(order.item_id) ?? 'Unknown item',
    variant_label: order.variant_id ? (variantMap.get(order.variant_id) ?? null) : null,
    league_name: order.league_id ? (leagueMap.get(order.league_id) ?? null) : null,
    discount_code_label: order.discount_code_id ? (discountCodeMap.get(order.discount_code_id) ?? null) : null,
    paid_by_name: order.paid_by ? (paidByMap.get(order.paid_by) ?? null) : null,
  }))
}

/** Mark all pending/paid orders org-wide as fulfilled. */
export async function fulfillAllOrgOrders(orgId: string): Promise<{ error: string | null; count: number }> {
  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  const role = await getCallerRole(org.id)
  if (orgId !== org.id) return { error: 'Unauthorized', count: 0 } // another org's orders
  if (role !== 'org_admin') {
    return { error: 'Unauthorized', count: 0 }
  }

  const db = createServiceRoleClient()

  const { data, error } = await db
    .from('merchandise_orders')
    .update({ status: 'fulfilled', fulfilled_at: new Date().toISOString() })
    .eq('organization_id', org.id) // the caller's org — never the argument (cross-org write)
    .in('status', ['pending', 'paid'])
    .select('id')

  if (error) return { error: error.message, count: 0 }
  revalidatePath('/admin/shop')
  return { error: null, count: (data as { id: string }[]).length }
}

// ── Low-stock notifications ────────────────────────────────────────────────────

export type LowStockAlert = {
  itemId: string
  itemName: string
  variantId: string | null
  variantLabel: string | null
  currentStock: number
  threshold: number
}

/**
 * After orders are paid, check if any item/variant has dropped to or below its
 * low_stock_threshold and send in-app + email notifications to all org admins.
 *
 * Called from the Stripe webhook (no auth context available — uses service role).
 */
export async function checkAndNotifyLowStock(
  orgId: string,
  orderIds: string[]
): Promise<void> {
  if (!orderIds.length) return

  const db = createServiceRoleClient()

  // Fetch the paid orders to know which items/variants were affected

  const { data: orders } = await db
    .from('merchandise_orders')
    .select('item_id, variant_id, quantity')
    .in('id', orderIds)

  if (!orders || (orders as { item_id: string; variant_id: string | null }[]).length === 0) return

  const typedOrders = orders as { item_id: string; variant_id: string | null; quantity: number }[]

  // Collect unique item ids + variant ids
  const itemIds = [...new Set(typedOrders.map((o) => o.item_id))]
  const variantIds = [...new Set(typedOrders.map((o) => o.variant_id).filter(Boolean) as string[])]

  // Fetch items with their thresholds and stock

  const { data: items } = await db
    .from('merchandise_items')
    .select('id, name, stock_quantity, low_stock_threshold')
    .in('id', itemIds)

  // Fetch affected variants with their stock
  const { data: variants } = variantIds.length > 0

    ? await db
        .from('merchandise_variants')
        .select('id, item_id, label, stock_quantity')
        .in('id', variantIds)
    : { data: [] }

  const itemMap = new Map<string, { name: string; stock_quantity: number | null; low_stock_threshold: number }>()
  for (const item of (items ?? []) as { id: string; name: string; stock_quantity: number | null; low_stock_threshold: number }[]) {
    itemMap.set(item.id, item)
  }

  // Build list of alerts
  const alerts: LowStockAlert[] = []

  for (const variant of (variants ?? []) as { id: string; item_id: string; label: string; stock_quantity: number | null }[]) {
    const item = itemMap.get(variant.item_id)
    if (!item || variant.stock_quantity === null) continue
    if (variant.stock_quantity <= item.low_stock_threshold) {
      alerts.push({
        itemId: variant.item_id,
        itemName: item.name,
        variantId: variant.id,
        variantLabel: variant.label,
        currentStock: variant.stock_quantity,
        threshold: item.low_stock_threshold,
      })
    }
  }

  // For items with no variants, check item-level stock
  for (const order of typedOrders) {
    if (order.variant_id) continue // handled above
    const item = itemMap.get(order.item_id)
    if (!item || item.stock_quantity === null) continue
    if (item.stock_quantity <= item.low_stock_threshold) {
      // Avoid duplicates if same item appears in multiple orders
      if (!alerts.find((a) => a.itemId === order.item_id && a.variantId === null)) {
        alerts.push({
          itemId: order.item_id,
          itemName: item.name,
          variantId: null,
          variantLabel: null,
          currentStock: item.stock_quantity,
          threshold: item.low_stock_threshold,
        })
      }
    }
  }

  if (!alerts.length) return

  // Fetch org admin user ids and emails

  const { data: admins } = await db
    .from('org_members')
    .select('user_id, profiles(full_name, email)')
    .eq('organization_id', orgId)
    .eq('role', 'org_admin')

  if (!admins || (admins as unknown[]).length === 0) return

  const typedAdmins = admins as { user_id: string; profiles: { full_name: string | null; email: string | null } | null }[]

  // Build a readable summary for the notification body
  const alertLines = alerts.map((a) => {
    const label = a.variantLabel ? `${a.itemName} (${a.variantLabel})` : a.itemName
    return a.currentStock === 0 ? `${label}: out of stock` : `${label}: ${a.currentStock} left`
  })
  const isOutOfStock = alerts.some((a) => a.currentStock === 0)
  const title = isOutOfStock ? '⚠️ Merchandise out of stock' : '⚠️ Merchandise running low'
  const body = alertLines.slice(0, 3).join(' · ') + (alertLines.length > 3 ? ` (+${alertLines.length - 3} more)` : '')

  // Insert in-app notifications for all org admins

  await createNotifications(
      typedAdmins.map((admin) => ({
        organization_id: orgId,
        user_id: admin.user_id,
        type: 'merch_low_stock',
        title,
        body,
        data: { alerts },
      }))
    )

  // Send email to each admin
  const { RESEND_API_KEY, EMAIL_FROM } = process.env
  if (!RESEND_API_KEY) return

  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? ''

  await Promise.allSettled(
    typedAdmins
      .filter((a) => !!a.profiles?.email)
      .map((admin) => {
        const rows = alerts
          .map((a) => {
            const label = escapeHtml(a.variantLabel ? `${a.itemName} (${a.variantLabel})` : a.itemName)
            const stockText = a.currentStock === 0
              ? '<span style="color:#dc2626;font-weight:600">Out of stock</span>'
              : `<span style="color:#d97706;font-weight:600">${a.currentStock} left</span>`
            return `<tr>
              <td style="padding:8px 12px;border-bottom:1px solid #f3f4f6">${label}</td>
              <td style="padding:8px 12px;border-bottom:1px solid #f3f4f6;text-align:right">${stockText}</td>
            </tr>`
          })
          .join('')

        const html = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:Arial,sans-serif;">
<div style="max-width:560px;margin:32px auto;background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,.1)">
  <div style="background:#7c3aed;padding:24px 32px">
    <p style="margin:0;color:#ede9fe;font-size:13px;font-weight:600;letter-spacing:.05em;text-transform:uppercase">Fieldday</p>
  </div>
  <div style="padding:32px">
    <h1 style="margin:0 0 8px;font-size:20px;color:#111827">Merchandise stock alert</h1>
    <p style="margin:0 0 24px;font-size:14px;color:#6b7280">
      ${isOutOfStock ? 'One or more items are out of stock and can no longer be sold.' : 'One or more items are running low and may sell out soon.'}
    </p>
    <table style="width:100%;border-collapse:collapse;font-size:14px">
      <thead>
        <tr>
          <th style="padding:8px 12px;text-align:left;border-bottom:2px solid #e5e7eb;color:#374151">Item</th>
          <th style="padding:8px 12px;text-align:right;border-bottom:2px solid #e5e7eb;color:#374151">Stock</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
    <div style="margin-top:24px">
      <a href="${appUrl}/admin/settings/merchandise" style="display:inline-block;padding:10px 20px;background:#7c3aed;color:#fff;border-radius:8px;font-size:14px;font-weight:600;text-decoration:none">
        Manage merchandise →
      </a>
    </div>
  </div>
</div>
</body>
</html>`

        return fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${RESEND_API_KEY}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: EMAIL_FROM ?? 'noreply@fielddayapp.ca',
            to: admin.profiles!.email!,
            subject: `${title} — action needed`,
            html,
          }),
        })
      })
  )
}

/** Bulk fulfill all paid standalone shop orders for an org. */
export async function fulfillAllShopOrders(orgId: string): Promise<{ error: string | null; count: number }> {
  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  const role = await getCallerRole(org.id)
  if (orgId !== org.id) return { error: 'Unauthorized', count: 0 } // another org's orders
  if (role !== 'org_admin') {
    return { error: 'Unauthorized', count: 0 }
  }

  const db = createServiceRoleClient()

  const { data, error } = await db
    .from('merchandise_orders')
    .update({ status: 'fulfilled', fulfilled_at: new Date().toISOString() })
    .eq('organization_id', org.id) // the caller's org — never the argument (cross-org write)
    .is('league_id', null)
    .in('status', ['pending', 'paid'])
    .select('id')

  if (error) return { error: error.message, count: 0 }
  return { error: null, count: ((data ?? []) as unknown[]).length }
}

/** Toggle shop_enabled for an item (org admin only). */
export async function setItemShopEnabled(itemId: string, shopEnabled: boolean): Promise<{ error: string | null }> {
  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  const role = await getCallerRole(org.id)
  if (role !== 'org_admin') {
    return { error: 'Unauthorized' }
  }

  const db = createServiceRoleClient()

  const { error } = await db
    .from('merchandise_items')
    .update({ shop_enabled: shopEnabled })
    .eq('id', itemId)
    .eq('organization_id', org.id)

  if (error) return { error: error.message }
  revalidatePath('/admin/settings/merchandise')
  revalidatePath('/shop')
  return { error: null }
}
