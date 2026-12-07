/**
 * Rally Point: a Fieldday team's logo as a 256px square PNG on a transparent background, served from our own site.
 *   GET /api/rally-point/logo/<teamId> → image/png, or 404 (a club's id works too: its own logo, for the club kit)
 * The game paints it on jerseys, the scorebug and championship banners; a WebGL texture has to come from the page's own
 * origin, and logos may be WebP/SVG of any shape. Only files in our own Supabase storage are fetched (`isOurStorageUrl`),
 * never an arbitrary address. Team logos are already public files, so no sign-in is needed.
 */
import { NextResponse } from 'next/server'
import sharp from 'sharp'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { cached } from '@/lib/org-cache'
import { isUuid, isOurStorageUrl } from '@/lib/rally-point'

export const dynamic = 'force-dynamic'
const notFound = () => new NextResponse(null, { status: 404, headers: { 'Cache-Control': 'public, max-age=300' } })

export async function GET(_req: Request, { params }: { params: Promise<{ teamId: string }> }) {
  const { teamId } = await params
  if (!isUuid(teamId)) return notFound()
  const db = createServiceRoleClient()
  const { data: team } = await db.from('teams').select('logo_url').eq('id', teamId).maybeSingle()
  const url = team ? team.logo_url : (await db.from('org_branding').select('logo_url').eq('organization_id', teamId).maybeSingle()).data?.logo_url
  if (!url || !isOurStorageUrl(url, process.env.NEXT_PUBLIC_SUPABASE_URL)) return notFound()
  try {
    const png = await cached(`rp-logo:${url}`, 6 * 60 * 60 * 1000, async () => {
      const res = await fetch(url, { signal: AbortSignal.timeout(5000), cache: 'no-store' })
      if (!res.ok) throw new Error(`logo ${res.status}`)
      return sharp(Buffer.from(await res.arrayBuffer()), { limitInputPixels: 40_000_000 })
        .resize(256, 256, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
        .png()
        .toBuffer()
    })
    return new NextResponse(new Uint8Array(png), {
      headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=3600, stale-while-revalidate=86400' },
    })
  } catch {
    return notFound()
  }
}
