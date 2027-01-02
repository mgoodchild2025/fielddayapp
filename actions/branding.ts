'use server'

import { headers } from 'next/headers'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { createServerClient } from '@/lib/supabase/server'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { getCurrentOrg } from '@/lib/tenant'
import { prepareImage, UNREADABLE_IMAGE } from '@/lib/image-utils'
import { addRailwayCustomDomain, removeRailwayCustomDomain, getRailwayDomainStatus, isRailwayConfigured, type RailwayDnsRecord } from '@/lib/railway'
import { syncCustomDomainRedirectUrls, isSupabaseAuthMgmtConfigured } from '@/lib/supabase-management'
import { recordAuditLog, AUDIT_ACTIONS } from '@/lib/audit'
import { verifyCnameRecords } from '@/lib/dns-check'
import { assertOrgAdmin } from '@/lib/auth'
import { invalidateOrgCache } from '@/lib/org-cache'
import { safeHttpUrl } from '@/lib/safe-url'

// Colours and fonts are written into a <style> block on every page of the
// org's site (BrandProvider), so they are a fixed shape — a free string here
// let an admin close the style tag and inject script for every visitor.
const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Colours must be hex values like #FF5C00')
const fontName = z.string().regex(/^[A-Za-z0-9 \-]{1,60}$/, 'Font names use letters, numbers and spaces only')
// A social link is a web address or nothing (lib/safe-url.ts adds https://).
const socialLink = (label: string) =>
  z.string().max(300).optional().transform((v, ctx) => {
    if (!v?.trim()) return undefined
    const url = safeHttpUrl(v)
    if (!url) {
      ctx.addIssue({ code: 'custom', message: `Enter the full ${label} link, like https://${label.toLowerCase().replace(/[^a-z]/g, '')}.com/yourpage` })
      return z.NEVER
    }
    return url
  })

const brandingSchema = z.object({
  orgId: z.string().uuid(),
  primary_color: hexColor,
  secondary_color: hexColor,
  bg_color: hexColor,
  text_color: hexColor,
  heading_font: fontName,
  body_font: fontName,
})

const clubDetailsSchema = z.object({
  orgId: z.string().uuid(),
  tagline: z.string().max(200).optional(),
  contact_email: z.string().email('Enter a valid contact email').optional().or(z.literal('')),
  custom_domain: z.string().max(253).optional(),
  social_instagram: socialLink('Instagram'),
  social_facebook: socialLink('Facebook'),
  social_x: socialLink('X'),
  social_tiktok: socialLink('TikTok'),
  social_youtube: socialLink('YouTube'),
  // Every game time is shown in it, so never store one the formatter rejects.
  timezone: z.string().max(64).refine((tz) => {
    try { new Intl.DateTimeFormat('en-CA', { timeZone: tz }); return true } catch { return false }
  }, 'Pick a time zone from the list'),
})

const PLATFORM_DOMAIN = process.env.NEXT_PUBLIC_PLATFORM_DOMAIN ?? 'fielddayapp.ca'
const HOSTNAME = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/

/** "https://Foo.com/" → "foo.com"; null when it isn't a hostname we would register. */
function normalizeCustomDomain(input: string | undefined): { domain: string | null; error: string | null } {
  const raw = (input ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '')
  if (!raw) return { domain: null, error: null }
  if (!HOSTNAME.test(raw)) return { domain: null, error: 'Enter the domain on its own, like play.yourclub.com' }
  if (raw === PLATFORM_DOMAIN || raw.endsWith(`.${PLATFORM_DOMAIN}`)) return { domain: null, error: `That is a ${PLATFORM_DOMAIN} address — your site already has one.` }
  return { domain: raw, error: null }
}

/** Colours and fonts only. Everything else about the club is updateClubDetails: sent from here it would be blanked. */
export async function updateBranding(input: z.input<typeof brandingSchema>): Promise<{ error: string | null }> {
  const parsed = brandingSchema.safeParse(input)
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? 'Invalid input' }

  const org = await getCurrentOrg(await headers())
  const { orgId, ...look } = parsed.data
  if (orgId !== org.id) return { error: 'Unauthorized' }
  const caller = await assertOrgAdmin(org, ['org_admin'])
  if (caller.error) return { error: caller.error }
  const { data: { user } } = await (await createServerClient()).auth.getUser()

  const db = createServiceRoleClient()
  const { error } = await db.from('org_branding').upsert({ organization_id: org.id, ...look }, { onConflict: 'organization_id' })
  if (error) return { error: error.message }
  invalidateOrgCache(org.id)
  await recordAuditLog({
    orgId: org.id,
    actorUserId: caller.userId ?? null,
    actorLabel: user?.email ?? null,
    action: AUDIT_ACTIONS.BRANDING_UPDATED,
    targetType: 'organization',
    targetId: org.id,
  })
  revalidatePath('/admin/settings/branding')
  revalidatePath('/', 'layout')
  return { error: null }
}

/** Tagline, contact, time zone, links and the custom domain (registered with the host when it changes). */
export async function updateClubDetails(input: z.input<typeof clubDetailsSchema>) {
  const parsed = clubDetailsSchema.safeParse(input)
  if (!parsed.success) return { data: null, error: parsed.error.issues[0]?.message ?? 'Invalid input' }

  const { orgId, ...details } = parsed.data

  // Verify the caller is an admin of this org
  const supabase = await createServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { data: null, error: 'Not authenticated' }

  const service = createServiceRoleClient()

  const { data: member } = await service
    .from('org_members')
    .select('role')
    .eq('organization_id', orgId)
    .eq('user_id', user.id).eq('status', 'active')
    .single()

  if (member?.role !== 'org_admin') {
    return { data: null, error: 'Unauthorized' }
  }

  // ── Custom domain: sync with Railway ──────────────────────────────────────
  // Read the current branding row so we know what domain (if any) is already registered.

  const { data: existing } = await service
    .from('org_branding')
    .select('custom_domain, railway_domain_id')
    .eq('organization_id', orgId)
    .maybeSingle() as { data: { custom_domain: string | null; railway_domain_id: string | null } | null }

  // Only an emptied box takes the domain off; a missing one leaves it as it is.
  const normalized = normalizeCustomDomain(details.custom_domain ?? existing?.custom_domain ?? undefined)
  if (normalized.error) return { data: null, error: normalized.error }
  const newDomain  = normalized.domain
  const oldDomain  = existing?.custom_domain ?? null
  const railwayId  = existing?.railway_domain_id ?? null
  const domainChanged = newDomain !== oldDomain
  if (domainChanged) {
    // The domain decides which hosts reach this org and is added to the
    // sign-in redirect allow-list: org admins only, and never one that
    // another organization already uses.
    if (member.role !== 'org_admin') return { data: null, error: 'Only an organization admin can change the custom domain.' }
    if (newDomain) {
      const bare = newDomain.replace(/^www\./, '')
      const { data: taken } = await service
        .from('org_branding').select('organization_id')
        .in('custom_domain', [bare, `www.${bare}`]).neq('organization_id', orgId).limit(1)
      if (taken && taken.length > 0) return { data: null, error: 'That domain is already connected to another organization.' }
    }
  }
  // Also re-register if the domain is already saved but was never successfully
  // registered with Railway (e.g. saved before the integration was set up)
  const needsRailwayRegistration = domainChanged || (!!newDomain && !railwayId)

  let newRailwayId: string | null = railwayId
  let dnsRecords: RailwayDnsRecord[] = []
  let domainError: string | null = null

  if (needsRailwayRegistration && isRailwayConfigured()) {
    // Remove the old domain from Railway if one was registered
    if (oldDomain && railwayId) {
      await removeRailwayCustomDomain(railwayId)
      newRailwayId = null
    }

    // Register the new domain with Railway (provisions TLS cert automatically)
    if (newDomain) {
      const result = await addRailwayCustomDomain(newDomain)
      if (result) {
        newRailwayId = result.id
        dnsRecords = result.dnsRecords
      } else {
        // Railway registration failed — save the domain anyway but surface a warning
        domainError = 'Domain saved, but could not register it with Railway automatically. ' +
          'Please add it manually in the Railway dashboard to enable SSL.'
      }
    }
  }

  // ── Save the details (without railway_domain_id — separate step below) ─────────
  const { error } = await service
    .from('org_branding')
    .upsert({
      organization_id: orgId,
      ...details,
      tagline: details.tagline || null,
      contact_email: details.contact_email || null,
      custom_domain: newDomain,
      social_instagram: details.social_instagram || null,
      social_facebook: details.social_facebook || null,
      social_x: details.social_x || null,
      social_tiktok: details.social_tiktok || null,
      social_youtube: details.social_youtube || null,
      timezone: details.timezone,
    }, { onConflict: 'organization_id' })
  invalidateOrgCache(orgId)

  if (error) return { data: null, error: error.message }

  // ── Keep the Supabase OAuth redirect allowlist in sync with the domain ─────
  // Google/OAuth sign-in must return to the custom domain's /auth/callback, and
  // that URL must be allowlisted or Supabase falls back to the Site URL
  // (app.fielddayapp.ca). The *.fielddayapp.ca wildcard doesn't cover custom
  // domains, so add the new one (and remove the old) automatically. Best-effort.
  if (domainChanged && isSupabaseAuthMgmtConfigured()) {
    const sync = await syncCustomDomainRedirectUrls({
      add: newDomain,
      remove: oldDomain && oldDomain !== newDomain ? oldDomain : null,
    })
    if (!sync.ok && newDomain) {
      domainError = domainError ??
        `Domain saved, but it couldn't be added to the sign-in allowlist automatically (${sync.error}). ` +
        `Google login may redirect to the main app until ${newDomain}/auth/callback is added in Supabase → Auth → URL Configuration.`
    }
  }

  // ── Persist Railway domain ID + DNS records (separate, non-blocking) ───────
  // Done separately so that missing columns (migrations not yet applied) never
  // prevent the details above from saving.
  if (needsRailwayRegistration && newRailwayId !== railwayId) {

    await service
      .from('org_branding')
      .update({
        railway_domain_id:  newRailwayId,
        railway_cname_host:  dnsRecords.find((r) => r.recordType === 'CNAME')?.hostlabel  ?? null,
        railway_cname_value: dnsRecords.find((r) => r.recordType === 'CNAME')?.requiredValue ?? null,
        railway_txt_host:    dnsRecords.find((r) => r.recordType === 'TXT')?.hostlabel    ?? null,
        railway_txt_value:   dnsRecords.find((r) => r.recordType === 'TXT')?.requiredValue ?? null,
      })
      .eq('organization_id', orgId)
    invalidateOrgCache(orgId)
  }

  await recordAuditLog({
    orgId,
    actorUserId: user.id,
    actorLabel: user.email ?? null,
    action: AUDIT_ACTIONS.BRANDING_UPDATED,
    targetType: 'organization',
    targetId: orgId,
  })
  if (domainChanged) {
    await recordAuditLog({
      orgId,
      actorUserId: user.id,
      actorLabel: user.email ?? null,
      action: AUDIT_ACTIONS.DOMAIN_CHANGED,
      targetType: 'organization',
      targetId: orgId,
      targetLabel: newDomain ?? oldDomain ?? null,
      metadata: { from: oldDomain, to: newDomain },
    })
  }

  revalidatePath('/admin/settings/club-details')
  revalidatePath('/', 'layout')

  // Return domain warning as a non-fatal advisory (settings were saved)
  return { data: null, error: null, domainWarning: domainError, dnsRecords }
}

/**
 * Re-query Railway for the latest DNS record statuses for the org's custom domain.
 * Called by the "Check DNS" button on Club details.
 */
export async function refreshDnsStatus(orgId: string): Promise<{ records: RailwayDnsRecord[] | null; error: string | null }> {
  const supabase = await createServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { records: null, error: 'Not authenticated' }

  const service = createServiceRoleClient()

  const { data: member } = await service
    .from('org_members')
    .select('role')
    .eq('organization_id', orgId)
    .eq('user_id', user.id).eq('status', 'active')
    .single()

  if (member?.role !== 'org_admin') {
    return { records: null, error: 'Unauthorized' }
  }

  const { data: branding } = await service
    .from('org_branding')
    .select('custom_domain, railway_domain_id')
    .eq('organization_id', orgId)
    .maybeSingle() as { data: { custom_domain: string | null; railway_domain_id: string | null } | null }

  let railwayDomainId = branding?.railway_domain_id ?? null

  // If we don't have a Railway domain ID yet but we have a saved custom domain,
  // try to register it now (Railway will recover an existing registration if the
  // domain was previously added manually or before ID-tracking was in place).
  if (!railwayDomainId && branding?.custom_domain) {
    if (!isRailwayConfigured()) {
      return { records: null, error: 'Railway API is not configured. Add RAILWAY_API_TOKEN to your environment.' }
    }
    const result = await addRailwayCustomDomain(branding.custom_domain)
    if (!result) {
      return { records: null, error: 'Could not register domain with Railway. Check RAILWAY_API_TOKEN and Railway dashboard.' }
    }
    railwayDomainId = result.id
    // Persist the recovered ID and DNS records for future calls

    await service
      .from('org_branding')
      .update({
        railway_domain_id:   result.id,
        railway_cname_host:  result.dnsRecords.find((r) => r.recordType === 'CNAME')?.hostlabel  ?? null,
        railway_cname_value: result.dnsRecords.find((r) => r.recordType === 'CNAME')?.requiredValue ?? null,
        railway_txt_host:    result.dnsRecords.find((r) => r.recordType === 'TXT')?.hostlabel    ?? null,
        railway_txt_value:   result.dnsRecords.find((r) => r.recordType === 'TXT')?.requiredValue ?? null,
      })
      .eq('organization_id', orgId)
    invalidateOrgCache(orgId)

    // Return records from the registration call, with our own DNS check layered on top
    if (result.dnsRecords.length > 0) {
      return { records: await verifyCnameRecords(result.dnsRecords, branding?.custom_domain ?? undefined), error: null }
    }
  }

  if (!railwayDomainId) {
    return { records: null, error: 'No custom domain saved. Enter a domain name and click Save first.' }
  }

  const rawRecords = await getRailwayDomainStatus(railwayDomainId)
  if (!rawRecords) return { records: null, error: 'Could not reach Railway API. Check RAILWAY_API_TOKEN.' }

  // Layer our own DNS resolution check on top of Railway's status —
  // Railway's verification can lag minutes behind actual propagation.
  const records = await verifyCnameRecords(rawRecords, branding?.custom_domain ?? undefined)

  // Persist latest DNS records back to DB so the page load always shows both records

  await service
    .from('org_branding')
    .update({
      railway_cname_host:  records.find((r) => r.recordType === 'CNAME')?.hostlabel  ?? null,
      railway_cname_value: records.find((r) => r.recordType === 'CNAME')?.requiredValue ?? null,
      railway_txt_host:    records.find((r) => r.recordType === 'TXT')?.hostlabel    ?? null,
      railway_txt_value:   records.find((r) => r.recordType === 'TXT')?.requiredValue ?? null,
    })
    .eq('organization_id', orgId)
  invalidateOrgCache(orgId)

  return { records, error: null }
}

const VALID_SOUNDS = new Set(['ding', 'chime', 'beep', 'success', 'airhorn'])

export async function updateCheckinSound(
  orgId: string,
  sound: string | null,
): Promise<{ error: string | null }> {
  if (sound !== null && !VALID_SOUNDS.has(sound)) {
    return { error: 'Invalid sound selection' }
  }

  const supabase = await createServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: 'Not authenticated' }

  const service = createServiceRoleClient()

  const { data: member } = await service
    .from('org_members')
    .select('role')
    .eq('organization_id', orgId)
    .eq('user_id', user.id).eq('status', 'active')
    .single()

  if (member?.role !== 'org_admin') {
    return { error: 'Unauthorized' }
  }


  const { error } = await service
    .from('org_branding')
    .upsert({ organization_id: orgId, checkin_sound: sound }, { onConflict: 'organization_id' })
  invalidateOrgCache(orgId)

  if (error) return { error: error.message }

  revalidatePath('/admin/settings/branding')
  return { error: null }
}

export async function uploadOrgLogo(formData: FormData): Promise<{ url: string | null; error: string | null }> {
  const headersList = await headers()
  const org = await getCurrentOrg(headersList)

  // Branding is admin-owned: without this anyone could replace an org's logo.
  const auth = await assertOrgAdmin(org, ['org_admin'])
  if (auth.error) return { url: null, error: auth.error }

  const file = formData.get('logo') as File | null
  if (!file || file.size === 0) return { url: null, error: 'No file provided' }
  if (file.size > 10 * 1024 * 1024) return { url: null, error: 'File must be under 10 MB' }
  if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/svg+xml'].includes(file.type)) {
    return { url: null, error: 'Unsupported file type' }
  }

  const bytes = await file.arrayBuffer()
  const image = await prepareImage(bytes, file.type, { maxWidth: 800, maxHeight: 800 })
  if (!image) return { url: null, error: UNREADABLE_IMAGE }
  const { uploadBytes, uploadType, ext } = image
  const path = `${org.id}/logo.${ext}`

  const service = createServiceRoleClient()

  // Delete any existing logo files before uploading (extension may differ)
  const { data: existing } = await service.storage.from('org-branding').list(org.id)
  if (existing && existing.length > 0) {
    const toRemove = existing.map((f) => `${org.id}/${f.name}`)
    await service.storage.from('org-branding').remove(toRemove)
  }

  const { error: uploadError } = await service.storage
    .from('org-branding')
    .upload(path, uploadBytes, { contentType: uploadType, upsert: true })

  if (uploadError) return { url: null, error: uploadError.message }

  const { data: { publicUrl } } = service.storage.from('org-branding').getPublicUrl(path)

  // Bust the CDN cache by appending a timestamp
  const url = `${publicUrl}?t=${Date.now()}`

  await service
    .from('org_branding')
    .upsert({ organization_id: org.id, logo_url: url }, { onConflict: 'organization_id' })
  invalidateOrgCache(org.id)

  revalidatePath('/admin/settings/branding')
  revalidatePath('/', 'layout')
  revalidatePath('/login')

  return { url, error: null }
}
