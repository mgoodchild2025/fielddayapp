import sharp from 'sharp'
import type { JerseyLine } from '@/lib/jersey'
import { safeHex } from '@/lib/jersey-art'
import { movePath } from '@/lib/jersey-lettering'
import { safeFileName } from '@/lib/jersey-logo'
import { outlinePath } from '@/lib/jersey-outline'
import { printShirts, roomFor, type PrintPiece } from '@/lib/jersey-pieces'
import type { JerseyOrder } from '@/lib/jersey-store'

/**
 * Every name and number as a picture, for shops that print from pictures (film
 * transfers, direct to garment) rather than shapes: see-through background, in
 * the print colours (outline included), trimmed to the ink, and marked 300 dots
 * per inch so it opens at real size. Files are numbered like the PDF's pages.
 */
export const PNG_FOLDER = 'names and numbers'
export const PNG_DPI = 300
/** Pictures drawn at once: a big number takes about 35 MB while it's drawn. */
const AT_ONCE = 3

type Look = Pick<JerseyOrder, 'product' | 'lettering' | 'outline' | 'outlineColour' | 'printColour'>

async function draw(piece: PrintPiece, order: Look): Promise<Uint8Array> {
  const set = piece.set!, px = PNG_DPI
  const hex = (name: string | null) => safeHex(order.product.printColours.find((c) => c.name === name)?.hex, '#000000')
  const room = roomFor(piece.value!), side = (set.edge + 0.05) * px
  const base = (set.height * (1 + room.up) - set.edge) * px
  const w = Math.ceil(set.width * px + side * 2), h = Math.ceil(set.height * (1 + room.up + room.down) * px)
  const edge = order.outline === 'none' ? null : outlinePath(set, order.outline)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">`
    + (edge ? `<path fill="${hex(order.outline === 'second' ? order.outlineColour : order.printColour)}" d="${movePath(edge, px, px, side, base)}"/>` : '')
    + `<g fill="${hex(order.printColour)}">${set.glyphs.map((g) => `<path d="${movePath(g.d, set.scaleX * px, set.scaleY * px, g.x * set.scaleX * px + side, base)}"/>`).join('')}</g></svg>`
  return new Uint8Array(await sharp(Buffer.from(svg), { limitInputPixels: 60_000_000 })
    .trim({ background: { r: 0, g: 0, b: 0, alpha: 0 }, threshold: 1 })
    .withMetadata({ density: PNG_DPI }).png().toBuffer())
}

/** File name in the package → picture. Shirts with the same number share one drawing. */
export async function letteringPngs(order: Look, lines: JerseyLine[]): Promise<Record<string, Uint8Array>> {
  const shirts = printShirts(order, lines)
  const digits = String(shirts.length).length
  const names = new Map<string, string[]>()
  const pieces = new Map<string, PrintPiece>()
  shirts.forEach(({ line, pieces: all }, i) => {
    for (const p of all) {
      if (!p.set) continue
      const key = JSON.stringify([p.value, p.set.height, p.set.width])
      pieces.set(key, p)
      const no = String(i + 1).padStart(digits, '0')
      // A name missing letters mustn't be printed without anyone noticing.
      names.set(key, [...(names.get(key) ?? []), `${PNG_FOLDER}/${no} ${safeFileName(line.label).slice(0, 40).trim()} - ${p.label.toLowerCase()}${p.odd.length ? ' (LETTERS MISSING)' : ''}.png`])
    }
  })
  const files = new Map<string, Uint8Array>()
  const queue = [...pieces]
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const png = await draw(next[1], order)
      for (const name of names.get(next[0])!) files.set(name, png)
    }
  }))
  return Object.fromEntries([...files].sort(([a], [b]) => a.localeCompare(b)))
}
