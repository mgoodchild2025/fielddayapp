'use server'

import { headers } from 'next/headers'
import { z } from 'zod'
import { getCurrentOrg } from '@/lib/tenant'
import { createServerClient } from '@/lib/supabase/server'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { MILESTONE_ID_RE } from '@/lib/milestones'

const ids = z.array(z.string().regex(MILESTONE_ID_RE)).min(1).max(60)

/**
 * Remember that the signed-in player has been congratulated on these
 * milestones on this site, so signing out and in (or another device) doesn't
 * celebrate them again. Only ever the caller's own record; ids are the fixed
 * "kind:threshold" shape. Never throws.
 */
export async function recordMilestonesSeen(input: string[]): Promise<{ error: string | null }> {
  const parsed = ids.safeParse(input)
  if (!parsed.success) return { error: 'Invalid milestones' }
  try {
    const org = await getCurrentOrg(await headers())
    if (!org) return { error: 'Not found' }
    const { data: { user } } = await (await createServerClient()).auth.getUser()
    if (!user) return { error: 'Not signed in' }
    const rows = [...new Set(parsed.data)].map((milestone_id) => ({ organization_id: org.id, user_id: user.id, milestone_id }))
    const { error } = await createServiceRoleClient()
      .from('player_milestones_seen')
      .upsert(rows, { onConflict: 'organization_id,user_id,milestone_id', ignoreDuplicates: true })
    return { error: error ? 'Could not save' : null }
  } catch {
    return { error: 'Could not save' }
  }
}
