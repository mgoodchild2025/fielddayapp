import { isSmallSize, outlineReach, type JerseyLine } from '@/lib/jersey'
import { MAX_TEXT_WIDTH } from '@/lib/jersey-art'
import { JERSEY_FONTS } from '@/lib/jersey-fonts'
import { setText, undrawable, type SetText } from '@/lib/jersey-lettering'
import type { JerseyOrder } from '@/lib/jersey-store'

/**
 * What gets printed on each shirt, at real size in inches. The print shop's PDF
 * and PNG files both come from here, so they can't disagree.
 */
export interface PrintPiece {
  label: 'Back name' | 'Back number' | 'Front number'
  value: string | null
  set: SetText | null
  /** Letters no style can draw: they're missing from the shapes. */
  odd: string[]
}
export interface PrintShirt { line: JerseyLine; isSmall: boolean; pieces: PrintPiece[] }

export function printShirts(order: Pick<JerseyOrder, 'product' | 'lettering' | 'outline'>, lines: JerseyLine[]): PrintShirt[] {
  const { product } = order, print = product.printSizes, font = JERSEY_FONTS[order.lettering]
  if (!product.hasBackName && !product.hasBackNumber && !product.hasFrontNumber) return []
  const smallK = print.smallPercent / 100
  const small = new Set(product.sizes.filter(isSmallSize).map((z) => z.label))
  const reach = outlineReach(print, order.outline)
  // Names are never outlined, even one that's all digits.
  return lines.map((line) => {
    const isSmall = smallK < 1 && !!line.size && small.has(line.size), k = isSmall ? smallK : 1
    const make = (label: PrintPiece['label'], value: string | null, tall: number, edge = reach): PrintPiece =>
      ({ label, value, set: value ? setText(font, value, tall * k, MAX_TEXT_WIDTH * k, edge * k) : null, odd: undrawable(value) })
    return {
      line, isSmall,
      pieces: [
        ...(product.hasBackName ? [make('Back name', line.printName, print.backName, 0)] : []),
        ...(product.hasBackNumber ? [make('Back number', line.number, print.backNumber)] : []),
        ...(product.hasFrontNumber ? [make('Front number', line.number, print.frontNumber)] : []),
      ],
    }
  })
}

/** Room round the letters, as a share of their height: accents rise above the capitals (two deep in Vietnamese) and hang below. */
export const roomFor = (text: string) => (/^[\x20-\x7e]*$/.test(text) ? { up: 0.06, down: 0.3 } : { up: 0.8, down: 0.55 })
