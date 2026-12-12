import { headers } from 'next/headers'
import { getCurrentOrg } from '@/lib/tenant'
import { createServerClient } from '@/lib/supabase/server'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { isPublicCard } from '@/lib/player-card-share'
import { renderPlayerCard } from '@/lib/player-card-render'

/**
 * The player card as a 1080×1350 PNG (Instagram portrait) — what "Share card"
 * hands to the phone's share sheet. Same consent as the card page: anyone may
 * load it when the player has put their card on screens (and an admin hasn't
 * hidden it); otherwise only signed-in people.
 */
export const runtime = 'nodejs'

export async function GET(_req: Request, { params }: { params: Promise<{ userId: string }> }) {
  const { userId } = await params
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)) return new Response('Not found', { status: 404 })
  const org = await getCurrentOrg(await headers())
  const db = createServiceRoleClient()
  const isPublic = await isPublicCard(db, org.id, userId)
  if (!isPublic) {
    const supabase = await createServerClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return new Response('Sign in first', { status: 401 })
  }
  // A public card may sit in a cache briefly; a private one never does, and
  // a player who switches their card off isn't served from a shared cache.
  const res = await renderPlayerCard(db, org, userId, 'post', isPublic ? 'public, max-age=300' : 'private, no-store')
  return res ?? new Response('Not found', { status: 404 })
}
