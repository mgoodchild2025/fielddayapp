import { ImageResponse } from 'next/og'
import { headers } from 'next/headers'
import { getCurrentOrg } from '@/lib/tenant'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { isPublicCard } from '@/lib/player-card-share'
import { renderPlayerCard, CARD_SIZES } from '@/lib/player-card-render'
import { ogFonts } from '@/lib/og-fonts'

/**
 * What a pasted card link unfurls to (Messages, Facebook, Slack…): the card,
 * landscape. Link previews are fetched signed out, so only a public card
 * (the player's own "show my card" switch) is drawn; any other card gets a
 * plain "Player card" panel that names nobody.
 */
export const runtime = 'nodejs'
export const alt = 'Player card'
export const size = CARD_SIZES.preview
export const contentType = 'image/png'

export default async function OgImage({ params }: { params: Promise<{ userId: string }> }) {
  const { userId } = await params
  const org = await getCurrentOrg(await headers())
  const db = createServiceRoleClient()
  if (/^[0-9a-f-]{36}$/i.test(userId) && await isPublicCard(db, org.id, userId)) {
    const res = await renderPlayerCard(db, org, userId, 'preview', 'public, max-age=300')
    if (res) return res
  }
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', background: '#0b1220', color: 'white', fontFamily: 'Inter, sans-serif' }}>
        <div style={{ display: 'flex', fontSize: 30, letterSpacing: 6, textTransform: 'uppercase', color: 'rgba(255,255,255,0.6)' }}>{org.name}</div>
        <div style={{ display: 'flex', marginTop: 16, fontSize: 84, fontWeight: 900 }}>Player card</div>
      </div>
    ),
    { ...size, fonts: await ogFonts(), headers: { 'Cache-Control': 'public, max-age=300' } },
  )
}
