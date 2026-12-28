import type { JerseyLook } from '@/components/jerseys/jersey-preview'
import type { JerseyOrder } from '@/lib/jersey-store'

/** How an order's shirts are drawn. */
export function lookOf(o: Pick<JerseyOrder, 'id' | 'product' | 'colour' | 'printColour' | 'lettering' | 'logoSpot' | 'logo' | 'logoVersion'>): JerseyLook {
  return {
    shirtHex: o.product.colours.find((c) => c.name === o.colour)?.hex ?? '#e5e7eb',
    printHex: o.product.printColours.find((c) => c.name === o.printColour)?.hex ?? '#111111',
    logoSpot: o.logoSpot,
    logoUrl: o.logo?.canPreview ? `/api/jerseys/${o.id}/logo?v=${o.logoVersion}` : null,
    logoUndrawn: !!o.logo && !o.logo.canPreview,
    frontNumber: o.product.hasFrontNumber,
    backName: o.product.hasBackName,
    backNumber: o.product.hasBackNumber,
    lettering: o.lettering,
    print: o.product.printSizes,
  }
}
