import { ImageResponse } from 'next/og'
import type { createServiceRoleClient } from '@/lib/supabase/service'
import { getPlayerCardData } from '@/lib/player-card'
import { cardImageModel } from '@/lib/player-card-image'
import { cardPhotoDataUrl } from '@/lib/player-card-share'
import { PlayerCardImage, POST_PHOTO } from '@/components/bios/player-card-image'
import { readableTextOn } from '@/lib/contrast'
import { ogFonts } from '@/lib/og-fonts'

type Db = ReturnType<typeof createServiceRoleClient>

const HEX = /^#[0-9a-f]{6}$/i
export const CARD_SIZES = {
  post: { width: 1080, height: 1350 },
  preview: { width: 1200, height: 630 },
} as const

/**
 * Draws one player's card as a PNG. The caller has already decided the viewer
 * may see it (lib/player-card-share#isPublicCard, or a signed-in viewer).
 * Returns null when there's no such player.
 */
export async function renderPlayerCard(db: Db, org: { id: string; name: string }, userId: string, variant: 'post' | 'preview', cacheControl: string) {
  const [card, { data: branding }] = await Promise.all([
    getPlayerCardData(db, org.id, userId),
    db.from('org_branding').select('primary_color').eq('organization_id', org.id).maybeSingle(),
  ])
  if (!card) return null
  const size = CARD_SIZES[variant]
  const photo = await cardPhotoDataUrl(card.bio.photoUrl, variant === 'post' ? POST_PHOTO.width : 450, variant === 'post' ? POST_PHOTO.height : 630)
  const accent = branding?.primary_color && HEX.test(branding.primary_color) ? branding.primary_color : '#2563eb'
  return new ImageResponse(
    <PlayerCardImage m={cardImageModel(card)} photo={photo} orgName={org.name} accent={accent} onAccent={readableTextOn(accent)} variant={variant} />,
    { ...size, fonts: await ogFonts(), headers: { 'Cache-Control': cacheControl } },
  )
}
