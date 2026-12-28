/** One side's artwork painted on a canvas for the 3D shirt: the same shapes and places as the flat drawing. Browser only. */
import { artLayout, JERSEY_LETTERING, placeText, plainSize, safeHex, SHIRT, SHIRT_H, SHIRT_W, shirtInk } from '@/lib/jersey-art'
import type { ArtBox } from '@/lib/jersey-art'
import type { Lettering } from '@/lib/jersey-lettering'
import type { JerseyLook } from '@/components/jerseys/jersey-preview'

const SCALE = 3

export function paintSide(side: 'front' | 'back', look: JerseyLook, name: string | null, number: string | null, logo: HTMLImageElement | null, font: Lettering | null): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = SHIRT_W * SCALE
  canvas.height = SHIRT_H * SCALE
  const c = canvas.getContext('2d')!
  c.scale(SCALE, SCALE)
  const shirt = safeHex(look.shirtHex, '#e5e7eb'), print = safeHex(look.printHex, '#111111'), ink = shirtInk(shirt)
  // Past the outline too, so no edge picks up another colour.
  c.fillStyle = shirt
  c.fillRect(0, 0, SHIRT_W, SHIRT_H)

  const collar = new Path2D(side === 'front' ? SHIRT.frontCollar : SHIRT.backCollar)
  c.strokeStyle = ink.line
  // The ribbed neckband, on the cloth just below the opening.
  c.globalAlpha = 0.16
  c.lineWidth = 13
  c.stroke(collar)
  c.globalAlpha = ink.lineOpacity
  c.lineWidth = 1.6
  c.stroke(new Path2D(SHIRT.seams))
  c.setLineDash([4, 3])
  c.stroke(new Path2D(SHIRT.hems))
  c.setLineDash([])
  c.globalAlpha = 1

  c.fillStyle = print
  c.textAlign = 'center'
  const text = (s: string, x: number, y: number, size: number) => {
    c.font = `900 ${size}px ${JERSEY_LETTERING}`
    // Capitals and digits centred on y, as the flat drawing's are.
    const m = c.measureText('H')
    c.fillText(s, x, y + m.actualBoundingBoxAscent / 2)
  }
  const letters = (s: string, box: ArtBox, isNumber = false) => {
    if (!font) return text(s, box.cx, box.top + box.h / 2, plainSize(s, box))
    const t = placeText(font, s, box, isNumber ? { kind: look.outline, print: look.print } : undefined)
    if (!t) return
    c.save()
    c.translate(t.x, t.y)
    if (t.outline) {
      c.fillStyle = look.outline === 'second' ? safeHex(look.outlineHex, print) : print
      c.fill(new Path2D(t.outline))
      c.fillStyle = print
    }
    c.scale(t.scaleX, t.scaleY)
    for (const g of t.glyphs) {
      c.translate(g.x, 0)
      c.fill(new Path2D(g.d))
      c.translate(-g.x, 0)
    }
    c.restore()
  }
  const at = artLayout({ logoSpot: look.logoSpot, hasLogo: !!(look.logoUrl || look.logoUndrawn), hasName: look.backName, print: look.print })
  if (side === 'front') {
    const box = at.logo
    if (box && logo) {
      // An SVG without its own size reports 0.
      const iw = logo.naturalWidth || 1, ih = logo.naturalHeight || 1, k = Math.min(box.w / iw, box.h / ih)
      c.drawImage(logo, box.cx - (iw * k) / 2, box.top + (box.h - ih * k) / 2, iw * k, ih * k)
    } else if (box && look.logoUndrawn) {
      c.strokeStyle = print
      c.lineWidth = 2
      c.setLineDash([6, 5])
      c.strokeRect(box.cx - box.w / 2, box.top, box.w, box.h)
      text('LOGO', box.cx, box.top + box.h / 2, box.w / 5)
    }
    if (look.frontNumber && number) letters(number, at.frontNumber, true)
  } else {
    if (look.backName && name) letters(name, at.name)
    if (look.backNumber && number) letters(number, at.backNumber, true)
  }
  return canvas
}
