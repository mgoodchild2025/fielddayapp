import { ImageResponse } from 'next/og'
import { DESIGN_H, DESIGN_W, JerseyDesignImage } from '@/components/jerseys/jersey-design-image'
import { LOGO_SPOT_LABEL, OUTLINE_LABEL, type JerseyLine } from '@/lib/jersey'
import { JERSEY_FONTS } from '@/lib/jersey-fonts'
import { letteringName } from '@/lib/jersey-lettering'
import { safeHex } from '@/lib/jersey-art'
import type { JerseyOrder } from '@/lib/jersey-store'
import { ogFonts } from '@/lib/og-fonts'

/** The supplier's picture of a design, drawn with a real shirt from the order. */
export async function designPicture(orgName: string, order: JerseyOrder, lines: JerseyLine[], preview: Uint8Array | null): Promise<Uint8Array> {
  const { product } = order
  const numbers = product.hasBackNumber || product.hasFrontNumber
  // The longest name: if that fits, they all do.
  const sample = [...lines].sort((x, y) => (y.printName?.length ?? 0) - (x.printName?.length ?? 0) || (y.number?.length ?? 0) - (x.number?.length ?? 0))[0]
  const picture = new ImageResponse(
    <JerseyDesignImage
      title={`${order.teamName} · ${product.name}`}
      subtitle={[orgName, order.eventName, `${lines.length} ${lines.length === 1 ? 'shirt' : 'shirts'}`].filter(Boolean).join(' · ')}
      facts={[
        `Shirt: ${order.colour}`, `Print: ${order.printColour}`,
        order.logo && order.logoSpot ? `Logo: ${LOGO_SPOT_LABEL[order.logoSpot].toLowerCase()}` : 'No logo',
        ...(product.hasBackName || numbers ? [`Lettering: ${letteringName(order.lettering).label}`] : []),
        ...(numbers && order.outline !== 'none' ? [order.outline === 'second' ? `Outline: ${order.outlineColour}` : OUTLINE_LABEL.gap] : []),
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
      backName={product.hasBackName}
      font={JERSEY_FONTS[order.lettering]}
      print={product.printSizes}
      outline={order.outline}
      outlineHex={safeHex(product.printColours.find((c) => c.name === order.outlineColour)?.hex, '#111111')}
    />,
    { width: DESIGN_W, height: DESIGN_H, fonts: await ogFonts() },
  )

  return new Uint8Array(await picture.arrayBuffer())
}
