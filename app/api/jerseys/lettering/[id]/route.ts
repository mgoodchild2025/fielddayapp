import { JERSEY_FONTS } from '@/lib/jersey-fonts'
import { isLettering } from '@/lib/jersey-lettering'

/** One lettering style's outlines for the previews. The same for everyone, so no sign-in. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!isLettering(id)) return new Response('Not found', { status: 404 })
  return Response.json(JERSEY_FONTS[id], { headers: { 'Cache-Control': 'public, max-age=604800, stale-while-revalidate=2592000' } })
}
