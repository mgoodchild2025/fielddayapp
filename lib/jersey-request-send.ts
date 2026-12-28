import { sendEmailsBatched } from '@/lib/email-send'
import { buildJerseyRequestEmail, type JerseyRequest } from '@/lib/emails/jersey-request'
import type { Db } from '@/lib/jersey-store'
import { getOrgBrandingCached } from '@/lib/org-cache'
import { EMAIL_HEADERS, FROM_EMAIL } from '@/lib/resend'

/**
 * Email the players a jersey alert just went to. Runs after the response and
 * never throws: the alert is already there. Anyone who turned reminder emails
 * off is left out. The caller has checked who may ask, and `userIds` are the team's.
 */
export async function sendJerseyRequests(db: Db, o: {
  org: { id: string; name: string }
  origin: string
  teamId: string
  teamName: string
  people: { userId: string; ask: JerseyRequest['ask'] }[]
}): Promise<void> {
  try {
    if (o.people.length === 0) return
    const [{ data: profiles, error }, branding] = await Promise.all([
      db.from('profiles').select('id, email, email_reminders_enabled').in('id', o.people.map((p) => p.userId)),
      getOrgBrandingCached(o.org.id),
    ])
    if (error) throw new Error(error.message)
    const emailOf = new Map((profiles ?? []).filter((p) => p.email_reminders_enabled !== false).map((p) => [p.id, p.email]))
    await sendEmailsBatched(o.people.flatMap(({ userId, ask }) => {
      const to = emailOf.get(userId)
      return to ? [{ to, ...buildJerseyRequestEmail({
        orgName: o.org.name, teamName: o.teamName, url: `${o.origin}/teams/${o.teamId}/jerseys`, ask,
        brand: { primary: branding?.primary_color, secondary: branding?.secondary_color, logoUrl: branding?.logo_url },
      }) }] : []
    }), { from: FROM_EMAIL, headers: EMAIL_HEADERS })
  } catch (e) {
    console.error('[jersey emails]', e instanceof Error ? e.message : e)
  }
}
