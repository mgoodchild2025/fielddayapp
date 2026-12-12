import sharp from 'sharp'
import type { createServiceRoleClient } from '@/lib/supabase/service'
import { isOurStorageUrl } from '@/lib/rally-point'
import { photoCrop, photoFit } from '@/lib/player-card-image'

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
    const jpg = await fitPhoto(Buffer.from(await res.arrayBuffer()), width, height)
    return `data:image/jpeg;base64,${jpg.toString('base64')}`
  } catch {
    return null
  }
}

/**
 * Fits a photo to the card's photo box as a JPEG. When the shapes are close it
 * fills the box (a light trim, a little above centre). When filling would cut
 * much of it — a tall phone photo in the wide box — the WHOLE photo is shown,
 * centred over a blurred, darkened copy of itself, so nobody's head is cut off
 * whatever the photo.
 */
export async function fitPhoto(input: Buffer, width: number, height: number): Promise<Buffer> {
  // Turn it the right way up first, so the shape is measured on what people see.
  const { data, info } = await sharp(input, { limitInputPixels: 60_000_000 })
    .rotate()
    .toBuffer({ resolveWithObject: true })
  if (photoFit(info.width, info.height, width, height) === 'cover') {
    return sharp(data).extract(photoCrop(info.width, info.height, width, height)).resize(width, height).jpeg({ quality: 82 }).toBuffer()
  }
  const [back, front] = await Promise.all([
    sharp(data).resize(width, height, { fit: 'cover' }).blur(28).modulate({ brightness: 0.55 }).toBuffer(),
    sharp(data).resize(width, height, { fit: 'inside' }).toBuffer(),
  ])
  return sharp(back).composite([{ input: front, gravity: 'centre' }]).jpeg({ quality: 82 }).toBuffer()
}
