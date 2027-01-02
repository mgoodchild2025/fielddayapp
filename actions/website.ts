'use server'

import { z } from 'zod'
import { revalidatePath } from 'next/cache'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { headers } from 'next/headers'
import { getCurrentOrg } from '@/lib/tenant'
import { requireOrgMember } from '@/lib/auth'
import { invalidateOrgCache } from '@/lib/org-cache'
import { prepareImage, UNREADABLE_IMAGE } from '@/lib/image-utils'

const sectionItemSchema = z.object({ key: z.string(), visible: z.boolean() })

const websiteSettingsSchema = z.object({
  site_theme: z.enum(['community', 'club', 'pro']),
  hero_headline: z.string().max(120).optional(),
  hero_subheadline: z.string().max(200).optional(),
  hero_intro: z.string().max(200).optional(),
  hero_cta_label: z.string().max(40).optional(),
  hero_cta_href: z.string().max(200).optional(),
  about_title: z.string().max(80).optional(),
  about_body: z.string().max(2000).optional(),
  sections: z.array(sectionItemSchema).optional(),
})

export async function saveWebsiteSettings(input: z.infer<typeof websiteSettingsSchema>) {
  const parsed = websiteSettingsSchema.safeParse(input)
  if (!parsed.success) return { error: 'Invalid input' }

  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  await requireOrgMember(org, ['org_admin'])

  const db = createServiceRoleClient()

  // Update site_theme on org_branding (upsert in case row doesn't exist yet)
  // Also stamp website_configured_at on first save — used by the onboarding checklist
  const { error: brandingErr } = await db
    .from('org_branding')
    .upsert(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      { organization_id: org.id, site_theme: parsed.data.site_theme, website_configured_at: new Date().toISOString() } as any,
      { onConflict: 'organization_id' }
    )
  invalidateOrgCache(org.id)
  if (brandingErr) return { error: brandingErr.message }

  const now = new Date().toISOString()

  // Upsert hero + about + section_layout in parallel

  const upsert = (key: string, content: import('@/types/database').Json) =>
    db.from('org_site_content').upsert(
      { organization_id: org.id, section_key: key, content, updated_at: now },
      { onConflict: 'organization_id,section_key' }
    )

  const upserts = [
    upsert('hero', {
      headline:    parsed.data.hero_headline    ?? '',
      subheadline: parsed.data.hero_subheadline ?? '',
      intro:       parsed.data.hero_intro       ?? '',
      cta_label:   parsed.data.hero_cta_label   ?? '',
      cta_href:    parsed.data.hero_cta_href     ?? '',
    }),
    upsert('about', {
      title: parsed.data.about_title ?? '',
      body:  parsed.data.about_body  ?? '',
    }),
    ...(parsed.data.sections
      ? [upsert('section_layout', { sections: parsed.data.sections })]
      : []),
  ]

  const results = await Promise.all(upserts)
  const firstErr = results.find(r => r.error)
  if (firstErr?.error) return { error: firstErr.error.message }

  revalidatePath('/')
  revalidatePath('/admin/settings/website')
  return { error: null }
}

const HERO_TYPES = ['image/jpeg', 'image/png', 'image/webp']

/** Delete a replaced banner photo, only ever from this org's own hero folder. */
async function deleteHeroFile(db: ReturnType<typeof createServiceRoleClient>, orgId: string, url: string | null | undefined) {
  const prefix = `/org-branding/${orgId}/hero/`
  const at = url?.indexOf(prefix) ?? -1
  if (!url || at === -1) return
  const name = url.slice(at + prefix.length).split('?')[0]
  if (/^[\w.-]+$/.test(name)) await db.storage.from('org-branding').remove([`${orgId}/hero/${name}`])
}

/** The photo behind the home page banner. Kept in its own folder: a logo upload clears the org's root one. */
export async function uploadHeroPhoto(formData: FormData): Promise<{ url?: string; error: string | null }> {
  const org = await getCurrentOrg(await headers())
  await requireOrgMember(org, ['org_admin'])

  const file = formData.get('photo')
  if (!(file instanceof File) || file.size === 0) return { error: 'No photo was sent.' }
  if (file.size > 10 * 1024 * 1024) return { error: 'That photo is over 10 MB. Please pick a smaller one.' }
  if (!HERO_TYPES.includes(file.type)) return { error: 'Please use a JPEG, PNG or WebP photo.' }

  const image = await prepareImage(await file.arrayBuffer(), file.type, { maxWidth: 2000, maxHeight: 1600, quality: 80 })
  if (!image) return { error: UNREADABLE_IMAGE }

  const db = createServiceRoleClient()
  const { data: before } = await db.from('org_branding').select('hero_image_url').eq('organization_id', org.id).maybeSingle()
  const path = `${org.id}/hero/${Date.now()}.${image.ext}`
  const { error: uploadError } = await db.storage.from('org-branding').upload(path, image.uploadBytes, { contentType: image.uploadType })
  if (uploadError) return { error: uploadError.message }
  const url = db.storage.from('org-branding').getPublicUrl(path).data.publicUrl

  const { error } = await db.from('org_branding').upsert({ organization_id: org.id, hero_image_url: url }, { onConflict: 'organization_id' })
  if (error) {
    await db.storage.from('org-branding').remove([path])
    return { error: error.message }
  }
  invalidateOrgCache(org.id)
  await deleteHeroFile(db, org.id, before?.hero_image_url)
  revalidatePath('/', 'layout')
  return { url, error: null }
}

/** Takes the photo off, unless a newer one has replaced it since (the delete waits for Undo). */
export async function removeHeroPhoto(url: string): Promise<{ error: string | null }> {
  const org = await getCurrentOrg(await headers())
  await requireOrgMember(org, ['org_admin'])
  const db = createServiceRoleClient()
  const { data, error } = await db.from('org_branding').update({ hero_image_url: null })
    .eq('organization_id', org.id).eq('hero_image_url', String(url)).select('organization_id')
  if (error) return { error: error.message }
  if (!data?.length) return { error: null }
  invalidateOrgCache(org.id)
  await deleteHeroFile(db, org.id, String(url))
  revalidatePath('/', 'layout')
  return { error: null }
}
