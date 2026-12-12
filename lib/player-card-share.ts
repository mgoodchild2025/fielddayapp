import sharp from 'sharp'
import type { createServiceRoleClient } from '@/lib/supabase/service'
import { isOurStorageUrl } from '@/lib/rally-point'
import { photoCrop } from '@/lib/player-card-image'

type Db = ReturnType<typeof createServiceRoleClient>

/**
 * Who may see a player's card outside the app: the same consent as the card
 * page. `show_on_displays` (the player's own switch) and not hidden by an admin
 * makes it public; otherwise only signed-in people see it.
 */
export async function isPublicCard(db: Db, orgId: string, userId: string): Promise<boolean> {
  const { data } = await db
    .from('player_bios')
    .select('show_on_displays, hidden_by_admin')
    .eq('organization_id', orgId)
    .eq('user_id', userId)
    .maybeSingle()
  return data?.show_on_displays === true && data?.hidden_by_admin !== true
}

/**
 * The player's photo as a JPEG data URL sized for the card image (the image
 * renderer can't read WebP). Only files in our own Supabase storage are
 * fetched; anything else (a Google profile picture, a bad URL) gives null and
 * the card draws the initial instead.
 */
export async function cardPhotoDataUrl(url: string | null, width: number, height: number): Promise<string | null> {
  if (!url || !isOurStorageUrl(url, process.env.NEXT_PUBLIC_SUPABASE_URL)) return null
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(5000), cache: 'no-store' })
    if (!res.ok) throw new Error(`photo ${res.status}`)
    const len = Number(res.headers.get('content-length') ?? 0)
    if (len > 15_000_000) throw new Error('photo too large')
    // Turn it the right way up first, so the crop is measured on what people see.
    const { data, info } = await sharp(Buffer.from(await res.arrayBuffer()), { limitInputPixels: 60_000_000 })
      .rotate()
      .toBuffer({ resolveWithObject: true })
    const jpg = await sharp(data)
      .extract(photoCrop(info.width, info.height, width, height))
      .resize(width, height)
      .jpeg({ quality: 82 })
      .toBuffer()
    return `data:image/jpeg;base64,${jpg.toString('base64')}`
  } catch {
    return null
  }
}
