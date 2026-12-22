import { orderAccess } from '@/lib/jersey-store'
import { JERSEY_BUCKET } from '@/lib/jersey-logo'

/** The order's logo as a PNG, for the previews: the team and admins only. */
export async function GET(_req: Request, { params }: { params: Promise<{ orderId: string }> }) {
  const a = await orderAccess((await params).orderId)
  if ('error' in a || !a.row.logo_preview_path) return new Response('Not found', { status: 404 })
  const { data } = await a.db.storage.from(JERSEY_BUCKET).download(a.row.logo_preview_path)
  if (!data) return new Response('Not found', { status: 404 })
  return new Response(await data.arrayBuffer(), {
    headers: { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' },
  })
}
