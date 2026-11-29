'use server'

import { headers } from 'next/headers'
import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import { getCurrentOrg } from '@/lib/tenant'
import { assertOrgAdmin } from '@/lib/auth'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { recordAuditLog, getAuditActor, AUDIT_ACTIONS } from '@/lib/audit'

/**
 * Turn "Plays free" on or off for a person in this org (org admins only —
 * waiving money is an org-admin decision, like recording payments). Applies
 * to their own registrations from now on; nothing already paid changes.
 */
export async function setFreePlay(input: { userId: string; on: boolean; note?: string }): Promise<{ error: string | null }> {
  const parsed = z.object({
    userId: z.string().uuid(),
    on: z.boolean(),
    note: z.string().trim().max(200).optional(),
  }).safeParse(input)
  if (!parsed.success) return { error: 'Invalid input' }

  const headersList = await headers()
  const org = await getCurrentOrg(headersList)
  const auth = await assertOrgAdmin(org, ['org_admin'])
  if (auth.error) return { error: auth.error }

  const db = createServiceRoleClient()
  // Only someone this org knows: a member or a past registrant.
  const [{ data: member }, { data: reg }] = await Promise.all([
    db.from('org_members').select('id').eq('organization_id', org.id).eq('user_id', parsed.data.userId).limit(1),
    db.from('registrations').select('id').eq('organization_id', org.id).eq('user_id', parsed.data.userId).limit(1),
  ])
  if ((!member || member.length === 0) && (!reg || reg.length === 0)) return { error: 'Player not found' }

  const table = db.from('org_free_players' as never)
  const { error } = parsed.data.on
    ? await table.upsert({
        organization_id: org.id, user_id: parsed.data.userId,
        note: parsed.data.note || null, created_by: auth.userId,
      } as never, { onConflict: 'organization_id,user_id' })
    : await table.delete().eq('organization_id', org.id).eq('user_id', parsed.data.userId)
  if (error) return { error: error.message }

  const actor = await getAuditActor()
  await recordAuditLog({
    orgId: org.id,
    actorUserId: actor.actorUserId,
    actorLabel: actor.actorLabel,
    action: parsed.data.on ? AUDIT_ACTIONS.PLAYER_FREE_PLAY_ON : AUDIT_ACTIONS.PLAYER_FREE_PLAY_OFF,
    targetType: 'user',
    targetId: parsed.data.userId,
    metadata: parsed.data.note ? { note: parsed.data.note } : {},
  })

  revalidatePath(`/admin/players/${parsed.data.userId}`)
  revalidatePath('/admin/players')
  return { error: null }
}
