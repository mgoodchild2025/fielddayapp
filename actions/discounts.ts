'use server'

import { z } from 'zod'
import { headers } from 'next/headers'
import { revalidatePath } from 'next/cache'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { getCurrentOrg, getOrgTimezone } from '@/lib/tenant'
import { parseLocalToUtc } from '@/lib/format-time'
import { assertOrgAdmin } from '@/lib/auth'
import { createRateLimiter } from '@/lib/rate-limit'
import { loadDiscountUses, isCodeUsedUp } from '@/lib/discount-uses'
import { formatDollars } from '@/lib/money'

// Checking a code is open to guests; this bounds how fast codes can be guessed.
const codeGuessLimiter = createRateLimiter({ windowMs: 10 * 60_000, max: 30 })

const discountSchema = z.object({
  code: z.string().min(2).max(30).transform(s => s.toUpperCase().trim()),
  type: z.enum(['percent', 'fixed']),
  value: z.coerce.number().positive(),
  max_uses: z.coerce.number().int().positive().optional().nullable(),
  expires_at: z.string().optional().nullable(),
  applies_to: z.enum(['all', 'leagues', 'dropins', 'shop']).default('all'),
  league_id: z.string().uuid().optional().nullable(),
})

/** "Expires Oct 31" means through the END of Oct 31 in the org's timezone.
 *  The date-only value used to be stored as-is — UTC midnight, i.e. 8pm on
 *  Oct 30 in Toronto — so codes stopped working a day early. */
async function endOfDayInOrg(value: string | null | undefined, orgId: string): Promise<string | null> {
  if (!value) return null
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return value
  const tz = await getOrgTimezone(orgId)
  return new Date(new Date(parseLocalToUtc(value, '23:59', tz)).getTime() + 59_999).toISOString()
}

export async function createDiscount(input: z.infer<typeof discountSchema>) {
  const parsed = discountSchema.safeParse(input)
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input' }

  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  const auth = await assertOrgAdmin(org, ['org_admin'])
  if (auth.error) return { error: auth.error }
  const supabase = createServiceRoleClient()

  const { data: existing } = await supabase
    .from('discount_codes')
    .select('id')
    .eq('organization_id', org.id)
    .eq('code', parsed.data.code)
    .single()
  if (existing) return { error: `Code "${parsed.data.code}" already exists` }


  const { error } = await supabase.from('discount_codes').insert({
    organization_id: org.id,
    ...parsed.data,
    max_uses: parsed.data.max_uses ?? null,
    expires_at: await endOfDayInOrg(parsed.data.expires_at, org.id),
    league_id: parsed.data.league_id || null,
    use_count: 0,
    active: true,
  })

  if (error) return { error: error.message }
  revalidatePath('/admin/settings/discounts')
  return { error: null }
}

export async function updateDiscount(id: string, input: Partial<z.infer<typeof discountSchema>> & { active?: boolean }) {
  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  const auth = await assertOrgAdmin(org, ['org_admin'])
  if (auth.error) return { error: auth.error }
  const supabase = createServiceRoleClient()

  // Validate + whitelist: the raw input was spread into the update, so a
  // caller could set organization_id (move a code to another org) or use_count.
  // Zod objects strip unknown keys.
  const parsed = discountSchema.partial().extend({ active: z.boolean().optional() }).safeParse(input)
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input' }
  // Only the fields the caller sent — zod 4 fills .default()s even under
  // .partial(), which would reset applies_to to 'all' on an active toggle.
  const changes = Object.fromEntries(Object.entries(parsed.data).filter(([k]) => k in (input as object)))
  if ('expires_at' in changes) changes.expires_at = await endOfDayInOrg(changes.expires_at as string | null, org.id)

  const { error } = await supabase
    .from('discount_codes')
    .update({ ...changes, updated_at: new Date().toISOString() })
    .eq('id', id)
    .eq('organization_id', org.id)

  if (error) return { error: error.message }
  revalidatePath('/admin/settings/discounts')
  return { error: null }
}

export async function deleteDiscount(id: string) {
  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  const auth = await assertOrgAdmin(org, ['org_admin'])
  if (auth.error) return { error: auth.error }
  const supabase = createServiceRoleClient()

  const { error } = await supabase
    .from('discount_codes')
    .delete()
    .eq('id', id)
    .eq('organization_id', org.id)

  if (error) return { error: error.message }
  revalidatePath('/admin/settings/discounts')
  return { error: null }
}

/**
 * Validate a discount code. Returns the discount if valid, or an error.
 *
 * context: the purchase context ('leagues' | 'dropins' | 'shop')
 * leagueId: when provided, codes scoped to a specific event must match it
 */
export async function validateDiscountCode(
  code: string,
  /** Ignored — the org is the site this was asked on. (It was trusted, so any org's codes could be tested from anywhere.) */
  _orgId: string,
  context: 'leagues' | 'dropins' | 'shop' | 'all' = 'all',
  leagueId?: string | null,
) {
  const headersList = await headers()
  const orgId = (await getCurrentOrg(headersList)).id
  // Guests check codes too, so there is no sign-in to lean on: cap the guesses.
  const ip = headersList.get('x-forwarded-for')?.split(',')[0]?.trim() ?? headersList.get('x-real-ip') ?? 'unknown'
  if (codeGuessLimiter.check(`${orgId}:${ip}`).limited) {
    return { valid: false, error: 'Too many attempts. Please wait a few minutes and try again.' }
  }
  if (typeof code !== 'string' || code.length > 60) return { valid: false, error: 'Invalid discount code' }

  const supabase = createServiceRoleClient()
  const { data } = await supabase
    .from('discount_codes')
    .select('*')
    .eq('organization_id', orgId)
    .eq('code', code.toUpperCase().trim())
    .eq('active', true)
    .single()

  if (!data) return { valid: false, error: 'Invalid discount code' }
  if (data.expires_at && new Date(data.expires_at) < new Date())
    return { valid: false, error: 'This code has expired' }
  if (await isCodeUsedUp(supabase, orgId, data))
    return { valid: false, error: 'This code has reached its usage limit' }

  // applies_to check: 'all' works everywhere; otherwise must match the context
  if (data.applies_to !== 'all' && data.applies_to !== context)
    return { valid: false, error: 'This code cannot be used here' }

  // Event-scoped codes: must be used for the specific league they were created for
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const scopedLeagueId = (data as any).league_id as string | null
  if (scopedLeagueId && leagueId && scopedLeagueId !== leagueId)
    return { valid: false, error: 'This code is not valid for this event' }
  if (scopedLeagueId && !leagueId)
    return { valid: false, error: 'This code is not valid here' }

  return {
    valid: true,
    error: null,
    discount: {
      id: data.id,
      code: data.code,
      type: data.type as 'percent' | 'fixed',
      value: data.value,
    },
  }
}

// ── Used by ──────────────────────────────────────────────────────────────────

export interface DiscountUseView {
  key: string
  name: string
  where: string
  when: string
  saved: string
  status: string
}

/** Who used a code: each registration payment and shop checkout carrying it (admins only). */
export async function getDiscountUses(discountId: string): Promise<{ uses: DiscountUseView[]; error: string | null }> {
  if (!z.string().uuid().safeParse(discountId).success) return { uses: [], error: 'Invalid input' }
  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  const auth = await assertOrgAdmin(org, ['org_admin'])
  if (auth.error) return { uses: [], error: auth.error }

  const db = createServiceRoleClient()
  const { data: code } = await db.from('discount_codes').select('id').eq('id', discountId).eq('organization_id', org.id).maybeSingle()
  if (!code) return { uses: [], error: 'Code not found' }

  try {
    const [uses, tz] = await Promise.all([loadDiscountUses(db, org.id, discountId), getOrgTimezone(org.id)])
    return {
      error: null,
      uses: uses.map((u) => ({
        key: u.key,
        name: u.name,
        where: u.where,
        when: u.at ? new Date(u.at).toLocaleDateString('en-CA', { month: 'short', day: 'numeric', year: 'numeric', timeZone: tz }) : '',
        saved: formatDollars(u.savedCents),
        status: u.status,
      })),
    }
  } catch (err) {
    console.error('[getDiscountUses]', err)
    return { uses: [], error: 'Couldn’t load who used this code.' }
  }
}
