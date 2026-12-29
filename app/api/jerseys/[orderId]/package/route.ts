import { zipSync } from 'fflate'
import { toCsvBytes } from '@/lib/export/csv-helpers'
import { countBySize } from '@/lib/jersey'
import { JERSEY_BUCKET, LOGO_EXT, safeFileName, type LogoType } from '@/lib/jersey-logo'
import { loadJerseyOrder, orderAccess } from '@/lib/jersey-store'
import { outlineText, printFile } from '@/lib/jersey-print'
import { letteringPngs } from '@/lib/jersey-png'
import { designPicture } from '@/lib/jersey-picture'

export const runtime = 'nodejs'

/**
 * Everything the supplier needs in one zip: a row per shirt, totals by size,
 * the logo exactly as it was uploaded, a picture of the design, and the print
 * file (spec sheet, then every name and number as shapes at real size), and a
 * folder with the names and numbers as PNGs. Admins only.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ orderId: string }> }) {
  const a = await orderAccess((await params).orderId)
  if ('error' in a || !a.isAdmin) return new Response('Not found', { status: 404 })
  const order = await loadJerseyOrder(a.db, a.org.id, a.row.id)
  if (!order) return new Response('Not found', { status: 404 })
  const { product, lines } = order

  const bucket = a.db.storage.from(JERSEY_BUCKET)
  const read = async (path: string | null) => {
    if (!path) return null
    const { data } = await bucket.download(path)
    return data ? new Uint8Array(await data.arrayBuffer()) : null
  }
  const [original, preview] = await Promise.all([read(a.row.logo_path), read(a.row.logo_preview_path)])
  // Never hand over a package that quietly lost its logo.
  if (a.row.logo_path && !original) return new Response("Couldn't read the logo. Try again.", { status: 502 })

  const numbers = product.hasBackNumber || product.hasFrontNumber
  const inkCode = product.printColours.find((c) => c.name === order.printColour)?.code
  const shirts = lines.map((l) => ({
    Player: l.label,
    ...(product.hasBackName && { 'Name on back': l.printName ?? '' }),
    ...(numbers && { Number: l.number ?? '' }),
    Size: l.size ?? '', 'Shirt colour': order.colour, 'Print colour': order.printColour, ...(inkCode && { Pantone: inkCode }), ...(numbers && { 'Number outline': outlineText(order) }),
  }))
  const sizes = countBySize(product.sizes, lines)

  const design = await designPicture(a.org.name, order, lines, preview)
  const logoName = original ? `logo.${LOGO_EXT[a.row.logo_type as LogoType] ?? 'bin'}` : null

  const zip = zipSync({
    'print file.pdf': await printFile({ orgName: a.org.name, order, lines, design, logoName }),
    'shirts.csv': toCsvBytes(shirts, ['Player', 'Size', 'Shirt colour', 'Print colour']),
    'sizes.csv': toCsvBytes([...sizes.map((s) => ({ Size: s.size, Shirts: s.count })), { Size: 'Total', Shirts: lines.length }]),
    'design.png': design,
    ...(await letteringPngs(order, lines)),
    ...(original && logoName && { [logoName]: original }),
  })
  const fileName = safeFileName(order.isSingle ? `${order.buyerName ?? 'Player'} ${order.teamName} jersey.zip` : `${order.teamName} jerseys.zip`)
  return new Response(zip as unknown as BodyInit, {
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${fileName}"`,
      'Cache-Control': 'private, no-store',
    },
  })
}
