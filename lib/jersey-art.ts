/**
 * The drawn T-shirt: one set of shapes and print positions for the on-screen
 * preview (components/jerseys/jersey-preview.tsx) and the design picture for
 * the supplier (components/jerseys/jersey-design-image.tsx), so the picture
 * that goes out is the one the captain approved. 400 × 440 units a side.
 */
import { readableTextOn } from '@/lib/contrast'
import type { LogoSpot } from '@/lib/jersey'

export const SHIRT_W = 400
export const SHIRT_H = 440

const body = (neck: string) =>
  `M144 32 ${neck} L300 48 C332 60 354 96 376 146 L320 172 L303 142 C301 230 303 320 307 412 Q200 426 93 412 C97 320 99 230 97 142 L80 172 L24 146 C46 96 68 60 100 48 Z`
export const SHIRT = {
  front: body('C158 78 242 78 256 32'),
  back: body('C164 48 236 48 256 32'),
  frontCollar: 'M144 32 C158 78 242 78 256 32 L248 29 C234 66 166 66 152 29 Z',
  backCollar: 'M144 32 C164 48 236 48 256 32 L250 28 C232 39 168 39 150 28 Z',
  seams: 'M97 142 C98 108 104 76 116 44 M303 142 C302 108 296 76 284 44',
  hems: 'M30 137 L87 163 M370 137 L313 163 M94 402 Q200 416 306 402',
  folds: 'M118 250 C140 300 134 350 126 396 M282 250 C260 300 266 350 274 396',
}

/** The preview's lettering, flat and 3D. The printer's own font may differ. */
export const JERSEY_LETTERING = "'Arial Black', 'Helvetica Neue', 'HelveticaNeue-CondensedBlack', Arial, sans-serif"

const HEX = /^#[0-9a-f]{6}$/i
export const safeHex = (c: string | undefined, fallback: string) => (c && HEX.test(c) ? c : fallback)

/** Lines and shading that show on this shirt colour. */
export function shirtInk(hex: string) {
  const dark = readableTextOn(hex) === '#ffffff'
  return { line: dark ? '#ffffff' : '#000000', lineOpacity: dark ? 0.28 : 0.22, outline: dark ? '#00000055' : '#9ca3af' }
}

/** Logo box (centre x, centre y, size). The wearer's left is the viewer's right. */
export const LOGO_BOX: Record<LogoSpot, { cx: number; cy: number; w: number; h: number }> = {
  left_chest: { cx: 252, cy: 132, w: 52, h: 52 },
  centre_chest: { cx: 200, cy: 178, w: 150, h: 130 },
}
/** The front number sits under a centre logo, or takes the middle beside a chest logo. */
export function frontNumber(spot: LogoSpot | null) {
  return spot === 'centre_chest' ? { y: 300, size: 74 } : { y: 238, size: 96 }
}
export const BACK_NAME = { y: 112, maxWidth: 178, maxSize: 34 }
export const BACK_NUMBER = { y: 208, size: 116 }

/** Font size that keeps a name inside the shoulder blades (bold capitals ≈ 0.74 em wide). */
export function nameSize(name: string): number {
  return Math.min(BACK_NAME.maxSize, BACK_NAME.maxWidth / (Math.max(1, [...name].length) * 0.74))
}

/** One blank side as a standalone SVG (for the generated picture). */
export function shirtSvg(side: 'front' | 'back', hex: string): string {
  const ink = shirtInk(hex)
  const stroke = `fill="none" stroke="${ink.line}" stroke-opacity="${ink.lineOpacity}" stroke-width="2"`
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SHIRT_W} ${SHIRT_H}" width="${SHIRT_W * 2}" height="${SHIRT_H * 2}">`
    + `<path d="${SHIRT[side]}" fill="${hex}" stroke="${ink.outline}" stroke-width="2" stroke-linejoin="round"/>`
    + `<path d="${side === 'front' ? SHIRT.frontCollar : SHIRT.backCollar}" fill="${ink.line}" fill-opacity="0.14"/>`
    + `<path d="${SHIRT.seams}" ${stroke}/><path d="${SHIRT.hems}" ${stroke} stroke-dasharray="4 3"/>`
    + `<path d="${SHIRT.folds}" fill="none" stroke="#000000" stroke-opacity="0.05" stroke-width="7" stroke-linecap="round"/></svg>`
}
