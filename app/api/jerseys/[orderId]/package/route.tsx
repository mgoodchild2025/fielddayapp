import { ImageResponse } from 'next/og'
import { zipSync } from 'fflate'
import { DESIGN_H, DESIGN_W, JerseyDesignImage } from '@/components/jerseys/jersey-design-image'
import { toCsvBytes } from '@/lib/export/csv-helpers'
import { countBySize, LOGO_SPOT_LABEL } from '@/lib/jersey'
import { safeHex } from '@/lib/jersey-art'
import { JERSEY_BUCKET, LOGO_EXT, safeFileName, type LogoType } from '@/lib/jersey-logo'
import { loadJerseyOrder, orderAccess } from '@/lib/jersey-store'
import { ogFonts } from '@/lib/og-fonts'

export const runtime = 'nodejs'

/**
 * Everything the supplier needs in one zip: a row per shirt, totals by size,
 * the logo exactly as it was uploaded, and a picture of the design. Admins only.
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
  const shirts = lines.map((l) => ({
    Player: l.label,
    ...(product.hasBackName && { 'Name on back': l.printName ?? '' }),
    ...(numbers && { Number: l.number ?? '' }),
    Size: l.size ?? '', 'Shirt colour': order.colour, 'Print colour': order.printColour,
  }))
  const sizes = countBySize(product.sizes, lines)

  // A real shirt from the order, the longest name: if that fits, they all do.
  const sample = [...lines].sort((x, y) => (y.printName?.length ?? 0) - (x.printName?.length ?? 0) || (y.number?.length ?? 0) - (x.number?.length ?? 0))[0]
  const picture = new ImageResponse(
    <JerseyDesignImage
      title={`${order.teamName} · ${product.name}`}
      subtitle={[a.org.name, order.eventName, `${lines.length} ${lines.length === 1 ? 'shirt' : 'shirts'}`].filter(Boolean).join(' · ')}
      facts={[
        `Shirt: ${order.colour}`, `Print: ${order.printColour}`,
        order.logo && order.logoSpot ? `Logo: ${LOGO_SPOT_LABEL[order.logoSpot].toLowerCase()}` : 'No logo',
        'Lettering is for position only',
      ]}
      shirtHex={safeHex(product.colours.find((c) => c.name === order.colour)?.hex, '#e5e7eb')}
      printHex={safeHex(product.printColours.find((c) => c.name === order.printColour)?.hex, '#111111')}
      logoSpot={order.logoSpot}
      logoSrc={preview ? `data:image/png;base64,${Buffer.from(preview).toString('base64')}` : null}
      logoUndrawn={!!order.logo && !preview}
      frontNumber={product.hasFrontNumber}
      name={product.hasBackName ? sample?.printName ?? null : null}
      number={numbers ? sample?.number ?? null : null}
      backNumber={product.hasBackNumber}
    />,
    { width: DESIGN_W, height: DESIGN_H, fonts: await ogFonts() },
  )

  const zip = zipSync({
    'shirts.csv': toCsvBytes(shirts, ['Player', 'Size', 'Shirt colour', 'Print colour']),
    'sizes.csv': toCsvBytes([...sizes.map((s) => ({ Size: s.size, Shirts: s.count })), { Size: 'Total', Shirts: lines.length }]),
    'design.png': new Uint8Array(await picture.arrayBuffer()),
    ...(original && { [`logo.${LOGO_EXT[a.row.logo_type as LogoType] ?? 'bin'}`]: original }),
  })
  const fileName = safeFileName(`${order.teamName} jerseys.zip`)
  return new Response(zip as unknown as BodyInit, {
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${fileName}"`,
      'Cache-Control': 'private, no-store',
    },
  })
}
