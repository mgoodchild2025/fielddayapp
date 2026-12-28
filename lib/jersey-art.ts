/**
 * The drawn T-shirt: one set of shapes and print positions for the on-screen
 * preview (components/jerseys/jersey-preview.tsx) and the design picture for
 * the supplier (components/jerseys/jersey-design-image.tsx), so the picture
 * that goes out is the one the captain approved. 400 × 440 units a side.
 */
import { readableTextOn } from '@/lib/contrast'
import { outlineReach, type LogoSpot, type NumberOutline, type PrintSizes } from '@/lib/jersey'
import { outlinePath } from '@/lib/jersey-outline'
import { setText, type Lettering } from '@/lib/jersey-lettering'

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

/** The device's own bold letters: for "LOGO", and until the outlines load. */
export const JERSEY_LETTERING = "'Arial Black', 'Helvetica Neue', 'HelveticaNeue-CondensedBlack', Arial, sans-serif"

const HEX = /^#[0-9a-f]{6}$/i
export const safeHex = (c: string | undefined, fallback: string) => (c && HEX.test(c) ? c : fallback)

/** Lines and shading that show on this shirt colour. */
export function shirtInk(hex: string) {
  const dark = readableTextOn(hex) === '#ffffff'
  return { line: dark ? '#ffffff' : '#000000', lineOpacity: dark ? 0.28 : 0.22, outline: dark ? '#00000055' : '#9ca3af' }
}

/** The drawing is to scale on a medium adult shirt: 10 units = 1 inch. */
export const PER_INCH = 10
/** Bottom of the neckline at the centre, front and back. */
const NECK = { front: 67, back: 44 }
/** The widest a name or number may be, in inches; longer names shrink evenly. */
export const MAX_TEXT_WIDTH = 12

export interface ArtBox { cx: number; top: number; w: number; h: number }
/** Where everything goes, in drawing units. The wearer's left is the viewer's right. */
export function artLayout(p: { logoSpot: LogoSpot | null; hasLogo: boolean; hasName: boolean; print: PrintSizes }): { logo: ArtBox | null; frontNumber: ArtBox; name: ArtBox; backNumber: ArtBox } {
  const u = PER_INCH, w = MAX_TEXT_WIDTH * u
  const logo = !p.hasLogo || !p.logoSpot ? null
    : p.logoSpot === 'left_chest' ? { cx: 252, top: NECK.front + 3.5 * u, w: p.print.chestLogo * u, h: p.print.chestLogo * u }
      : { cx: 200, top: NECK.front + 3 * u, w: p.print.centreLogo * u, h: p.print.centreLogo * 0.85 * u }
  const name = { cx: 200, top: NECK.back + 3 * u, w, h: p.print.backName * u }
  return {
    logo, name,
    // Below a logo, wherever it is, so a wide number never runs into one on the chest.
    frontNumber: { cx: 200, top: logo ? logo.top + logo.h + 1.5 * u : NECK.front + 4 * u, w, h: p.print.frontNumber * u },
    backNumber: { cx: 200, top: p.hasName ? name.top + name.h + 1.5 * u : NECK.back + 4 * u, w, h: p.print.backNumber * u },
  }
}
/** Inches from the neckline down to a box. */
export const belowNeck = (side: 'front' | 'back', box: ArtBox) => (box.top - NECK[side]) / PER_INCH

/** Text in its box: centred both ways, so a shrunken name stays in the middle. `outlined` is for numbers; its path is drawn first, at the same x and y. */
export function placeText(font: Lettering, text: string, box: ArtBox, outlined?: { kind: NumberOutline; print: PrintSizes }) {
  const kind = outlined?.kind ?? 'none'
  const set = setText(font, text, box.h, box.w, outlined ? outlineReach(outlined.print, kind) * PER_INCH : 0)
  if (!set) return null
  return { ...set, x: box.cx - set.width / 2, y: box.top + (box.h + set.height) / 2 - set.edge, outline: kind === 'none' ? null : outlinePath(set, kind) }
}
/** The same place in the device's own bold letters, while the outlines load or when they can't. */
export const plainSize = (text: string, box: ArtBox) => Math.min(box.h / 0.72, box.w / (Math.max(1, [...text].length) * 0.74))

/** One side with its lettering as a standalone SVG (for the generated picture). */
export function shirtSvg(side: 'front' | 'back', hex: string, print: string, outline: string, texts: (ReturnType<typeof placeText>)[]): string {
  const letters = texts.map((t) => (t ? `${t.outline ? `<path fill="${outline}" transform="translate(${t.x} ${t.y})" d="${t.outline}"/>` : ''}<g fill="${print}" transform="translate(${t.x} ${t.y}) scale(${t.scaleX} ${t.scaleY})">${t.glyphs.map((g) => `<path transform="translate(${g.x} 0)" d="${g.d}"/>`).join('')}</g>` : '')).join('')
  const ink = shirtInk(hex)
  const stroke = `fill="none" stroke="${ink.line}" stroke-opacity="${ink.lineOpacity}" stroke-width="2"`
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SHIRT_W} ${SHIRT_H}" width="${SHIRT_W * 2}" height="${SHIRT_H * 2}">`
    + `<path d="${SHIRT[side]}" fill="${hex}" stroke="${ink.outline}" stroke-width="2" stroke-linejoin="round"/>`
    + `<path d="${side === 'front' ? SHIRT.frontCollar : SHIRT.backCollar}" fill="${ink.line}" fill-opacity="0.14"/>`
    + `<path d="${SHIRT.seams}" ${stroke}/><path d="${SHIRT.hems}" ${stroke} stroke-dasharray="4 3"/>`
    + `<path d="${SHIRT.folds}" fill="none" stroke="#000000" stroke-opacity="0.05" stroke-width="7" stroke-linecap="round"/>${letters}</svg>`
}
