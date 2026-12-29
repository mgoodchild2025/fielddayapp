/**
 * Team jersey orders: the rules (pure, tested in jersey.test.ts). The server
 * actions, the captain's page and the admin's order page all read them from
 * here, so a warning on one screen is the same warning on another.
 */
import { contrastRatio } from '@/lib/contrast'
import { undrawable, type LetteringId } from '@/lib/jersey-lettering'
import { formatDollars } from '@/lib/money'

/** `code` = the ink's own number (Pantone), for the print shop. */
export interface JerseyColour { name: string; hex: string; code?: string }
/** `small` = gets the smaller print; unset on sizes from before that was asked. */
export interface JerseySize { label: string; extraCents: number; small?: boolean }
export const isSmallSize = (s: Pick<JerseySize, 'label' | 'small'>) => s.small ?? /^(youth|kids?|child)/i.test(s.label)

/** How big things are printed, in inches: heights for lettering, widths for logos. */
/** `outline` = the line round an outlined number; the gap inside it is the same, and a second-colour edge is both together. */
export interface PrintSizes { backNumber: number; frontNumber: number; backName: number; chestLogo: number; centreLogo: number; outline: number; smallPercent: number }
export const USUAL_PRINT: PrintSizes = { backNumber: 8, frontNumber: 6, backName: 2.5, chestLogo: 4, centreLogo: 10, outline: 0.125, smallPercent: 75 }
export const PRINT_LIMITS: Record<keyof PrintSizes, [min: number, max: number]> = {
  backNumber: [4, 12], frontNumber: [2, 10], backName: [1, 4], chestLogo: [2, 5], centreLogo: [5, 14], outline: [0.06, 0.25], smallPercent: [50, 100],
}
/** Saved sizes, with the usual one for anything missing or out of range. */
export function readPrintSizes(raw: unknown): PrintSizes {
  const from = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  return Object.fromEntries((Object.keys(USUAL_PRINT) as (keyof PrintSizes)[]).map((k) => {
    const v = from[k], [min, max] = PRINT_LIMITS[k]
    return [k, typeof v === 'number' && v >= min && v <= max ? v : USUAL_PRINT[k]]
  })) as unknown as PrintSizes
}
export type LogoSpot = 'left_chest' | 'centre_chest'
export const LOGO_SPOTS: readonly LogoSpot[] = ['left_chest', 'centre_chest']
export const LOGO_SPOT_LABEL: Record<LogoSpot, string> = { left_chest: 'Left chest', centre_chest: 'Centre chest' }

export type OutlineKind = 'gap' | 'second'
export type NumberOutline = 'none' | OutlineKind
export const NUMBER_OUTLINES: readonly NumberOutline[] = ['none', 'gap', 'second']
export const OUTLINE_LABEL: Record<NumberOutline, string> = { none: 'No outline', gap: 'Outline with a gap', second: 'Outline in a second colour' }
/** How far an outline reaches past the number, in inches. */
export const outlineReach = (print: PrintSizes, outline: NumberOutline) => (outline === 'none' ? 0 : print.outline * 2)

/** The second colour to use: the one asked for if it works, else the first that isn't the numbers' own. Null when there's only one. */
export function outlineColourFor(p: Pick<JerseyProduct, 'printColours'>, printColour: string, wanted: string | null | undefined): string | null {
  const others = p.printColours.filter((c) => c.name !== printColour)
  return others.find((c) => c.name === wanted)?.name ?? others[0]?.name ?? null
}
/** What a captain can really pick: a second colour needs two print colours. */
export function outlinesOffered(p: Pick<JerseyProduct, 'outlines' | 'printColours' | 'hasFrontNumber' | 'hasBackNumber'>): NumberOutline[] {
  if (!p.hasFrontNumber && !p.hasBackNumber) return ['none']
  const real = p.outlines.filter((o) => o !== 'second' || p.printColours.length > 1)
  return real.length > 0 ? real : ['none']
}
/** The jersey at the price it is with this outline. */
export function withOutline(p: JerseyProduct, outline: NumberOutline): JerseyProduct {
  if (outline !== 'second' || p.outlineExtraCents === 0 || !(p.hasFrontNumber || p.hasBackNumber)) return p
  return { ...p, priceCents: p.priceCents + p.outlineExtraCents, singlePriceCents: p.singlePriceCents === null ? null : p.singlePriceCents + p.outlineExtraCents }
}

export interface JerseyProduct {
  id: string
  name: string
  description: string | null
  sizeChartUrl: string | null
  priceCents: number
  colours: JerseyColour[]
  printColours: JerseyColour[]
  sizes: JerseySize[]
  logoSpots: LogoSpot[]
  hasFrontNumber: boolean
  hasBackName: boolean
  hasBackNumber: boolean
  minQuantity: number
  /** A shirt a player orders on their own; null = not offered. */
  singlePriceCents: number | null
  orderDeadline: string | null
  leagueIds: string[] | null
  isActive: boolean
  /** How to pay without a card; null = card only where the club takes cards. */
  payInstructions: string | null
  /** The styles a captain can pick from; never empty. */
  lettering: LetteringId[]
  printSizes: PrintSizes
  /** For the print shop, on the spec sheet. */
  printNotes: string | null
  /** Outlines a captain can pick for the numbers; never empty. */
  outlines: NumberOutline[]
  /** Added to a shirt whose outline is a second colour. */
  outlineExtraCents: number
}

export type JerseyStatus = 'collecting' | 'open' | 'checkout' | 'submitted' | 'ordered' | 'ready' | 'delivered' | 'cancelled'
export const JERSEY_STATUSES: readonly JerseyStatus[] = ['collecting', 'open', 'checkout', 'submitted', 'ordered', 'ready', 'delivered', 'cancelled']
export const JERSEY_STATUS_LABEL: Record<JerseyStatus, string> = {
  collecting: 'Collecting details',
  open: 'Open to players',
  checkout: 'Paying by card',
  submitted: 'Submitted',
  ordered: 'Sent to supplier',
  ready: 'Ready for pickup',
  delivered: 'Handed out',
  cancelled: 'Cancelled',
}

export interface JerseyLine {
  id: string
  userId: string | null
  label: string
  printName: string | null
  number: string | null
  size: string | null
  confirmed: boolean
}

export interface JerseyLogo {
  fileName: string | null
  type: string | null
  width: number | null
  height: number | null
  hasBackground: boolean | null
  /** A PDF is kept for the printer but can't be drawn. */
  canPreview: boolean
}

export const MAX_PRINT_NAME = 14
export const MAX_LINES = 60

/** "Smith-O’Brien " → "SMITH-O'BRIEN". Letters, spaces, - ' . only; null when nothing is left. */
export function cleanPrintName(raw: string | null | undefined): string | null {
  const s = (raw ?? '')
    .replace(/[’‘`]/g, "'")
    .replace(/[^\p{L}\p{M}0-9 .'-]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase()
    .slice(0, MAX_PRINT_NAME)
    .trim()
  return s || null
}

/** The name on the back, to start with: the surname (all of it: "Van Dyk"), else the only name. */
export function defaultPrintName(fullName: string | null | undefined): string | null {
  const parts = (fullName ?? '').trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return null
  return cleanPrintName(parts.length === 1 ? parts[0] : parts.slice(1).join(' '))
}

/** "7", "07" and "00" are different shirts, so the text is kept as typed. Null when it isn't 0–99. */
export function cleanNumber(raw: string | null | undefined): string | null {
  const s = (raw ?? '').trim().replace(/^#/, '')
  return /^\d{1,2}$/.test(s) ? s : null
}

/**
 * A profile's S/M/L in this jersey's sizes: the same label, else nothing.
 * "M" is never guessed to mean "Men's M" — a wrong shirt is worse than a tap.
 */
export function matchSize(profileSize: string | null | undefined, sizes: JerseySize[]): string | null {
  const norm = (s: string) => {
    const t = s.trim().toUpperCase().replace(/\s+/g, '')
    return t === '2XL' ? 'XXL' : t === '3XL' ? 'XXXL' : t
  }
  if (!profileSize) return null
  return sizes.find((s) => norm(s.label) === norm(profileSize))?.label ?? null
}

/** Offered to this event? */
export function offeredTo(p: Pick<JerseyProduct, 'leagueIds' | 'isActive'>, leagueId: string | null): boolean {
  if (!p.isActive) return false
  return !p.leagueIds || (!!leagueId && p.leagueIds.includes(leagueId))
}

/** `today` and the deadline are calendar days (YYYY-MM-DD) in the club's timezone; the deadline day still counts. */
export function pastDeadline(deadline: string | null, today: string): boolean {
  return !!deadline && today > deadline
}

/** The calendar day it is now in a timezone, as YYYY-MM-DD. */
export function dayInTimezone(timeZone: string, now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
}

export function linePriceCents(p: Pick<JerseyProduct, 'priceCents' | 'sizes'>, size: string | null): number {
  return p.priceCents + (p.sizes.find((s) => s.label === size)?.extraCents ?? 0)
}

export function orderTotalCents(p: Pick<JerseyProduct, 'priceCents' | 'sizes'>, lines: Pick<JerseyLine, 'size'>[]): number {
  return lines.reduce((sum, l) => sum + linePriceCents(p, l.size), 0)
}

/** Shirts per size, in the jersey's own size order; sizes it no longer offers last. */
export function countBySize(sizes: JerseySize[], lines: Pick<JerseyLine, 'size'>[]): { size: string; count: number }[] {
  const counts = new Map<string, number>()
  for (const l of lines) counts.set(l.size ?? 'No size', (counts.get(l.size ?? 'No size') ?? 0) + 1)
  const order = sizes.map((s) => s.label)
  return [...counts.entries()]
    .map(([size, count]) => ({ size, count }))
    .sort((a, b) => {
      const ia = order.indexOf(a.size), ib = order.indexOf(b.size)
      return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib) || a.size.localeCompare(b.size)
    })
}

/** What a sharp print needs. */
const MIN_DPI = 150

/** What's wrong with the logo for printing, worded for the captain; empty = fine. */
export function logoWarnings(logo: JerseyLogo | null, spot: LogoSpot | null, print: PrintSizes = USUAL_PRINT): string[] {
  if (!logo || !spot) return []
  const out: string[] = []
  const vector = logo.type === 'svg' || logo.type === 'pdf'
  const side = Math.max(logo.width ?? 0, logo.height ?? 0)
  const need = Math.ceil((spot === 'left_chest' ? print.chestLogo : print.centreLogo) * MIN_DPI)
  if (!vector && side > 0 && side < need) {
    out.push(`The logo is ${logo.width}×${logo.height} pixels, so it may print blurry. Upload one at least ${need} pixels wide, or an SVG or PDF.`)
  }
  if (logo.hasBackground) {
    out.push('The logo has a solid background, so it may print as a box. A PNG with a transparent background looks better.')
  }
  if (logo.type === 'pdf') {
    out.push("We can't draw a PDF, so the logo isn't in the preview. The printer still gets your file.")
  }
  return out
}

export interface JerseyCheck {
  /** Stop the order from going in. */
  problems: string[]
  /** Worth a look; the captain decides. */
  warnings: string[]
}

const list = (names: string[]) => (names.length > 3 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.join(names.length === 2 ? ' and ' : ', '))

export function checkOrder({ product, lines, logo, logoSpot, colour, printColour, lettering, outline, outlineColour, waiveMinimum = false, paidTotalCents = null }: {
  product: Pick<JerseyProduct, 'sizes' | 'colours' | 'printColours' | 'minQuantity' | 'hasBackName' | 'hasBackNumber' | 'hasFrontNumber' | 'priceCents' | 'lettering' | 'printSizes' | 'outlines'>
  lines: JerseyLine[]
  logo: JerseyLogo | null
  logoSpot: LogoSpot | null
  colour: string
  printColour: string
  lettering: LetteringId
  outline: NumberOutline
  outlineColour: string | null
  /** An admin may send a small order in; for them the minimum is only a warning. */
  waiveMinimum?: boolean
  /** A paid order reopened for a fix: the shirts (before tax) must still come to what was paid for. */
  paidTotalCents?: number | null
}): JerseyCheck {
  const problems: string[] = []
  const warnings: string[] = []
  if (lines.length === 0) problems.push('Add at least one shirt.')
  else if (lines.length < product.minQuantity) (waiveMinimum ? warnings : problems).push(`This jersey needs at least ${product.minQuantity} shirts. You have ${lines.length}.`)

  const offered = new Set(product.sizes.map((s) => s.label))
  const noSize = lines.filter((l) => !l.size || !offered.has(l.size))
  if (noSize.length > 0) problems.push(`Pick a size for ${list(noSize.map((l) => l.label))}.`)
  const total = orderTotalCents(product, lines)
  if (paidTotalCents !== null && total !== paidTotalCents) {
    problems.push(`This order is already paid, so the shirts must still come to ${formatDollars(paidTotalCents)}. They now come to ${formatDollars(total)}. Ask your organizer about a different total.`)
  }
  if (!product.colours.some((c) => c.name === colour)) problems.push('Pick a shirt colour.')
  if (!product.printColours.some((c) => c.name === printColour)) problems.push('Pick a print colour.')
  if ((product.hasBackName || product.hasBackNumber || product.hasFrontNumber) && !product.lettering.includes(lettering)) problems.push('Pick a lettering style.')

  if (product.hasBackNumber || product.hasFrontNumber) {
    if (!outlinesOffered(product).includes(outline)) problems.push('Pick an outline for the numbers.')
    else if (outline === 'second' && (!outlineColour || outlineColour === printColour || !product.printColours.some((c) => c.name === outlineColour))) problems.push('Pick a second colour for the outline.')
    const noNumber = lines.filter((l) => !l.number)
    if (noNumber.length > 0) warnings.push(`No number for ${list(noNumber.map((l) => l.label))}.`)
    const by = new Map<string, string[]>()
    for (const l of lines) if (l.number) by.set(l.number, [...(by.get(l.number) ?? []), l.label])
    for (const [n, who] of by) if (who.length > 1) warnings.push(`${list(who)} have the same number (${n}).`)
  }
  if (product.hasBackName) {
    const noName = lines.filter((l) => !l.printName)
    if (noName.length > 0) warnings.push(`No name on the back for ${list(noName.map((l) => l.label))}.`)
    for (const l of lines) {
      const odd = undrawable(l.printName)
      if (odd.length > 0) warnings.push(`We can’t draw ${odd.join(' ')} in the name for ${l.label}, so the printer has to add it by hand.`)
    }
  }
  const waiting = lines.filter((l) => l.userId && !l.confirmed)
  if (waiting.length > 0) warnings.push(`${list(waiting.map((l) => l.label))} ${waiting.length === 1 ? "hasn't" : "haven't"} confirmed yet.`)

  if (!logo || !logoSpot) warnings.push('No logo on the shirt.')
  warnings.push(...logoWarnings(logo, logoSpot, product.printSizes))

  const shirt = product.colours.find((c) => c.name === colour)
  const print = product.printColours.find((c) => c.name === printColour)
  const ratio = shirt && print ? contrastRatio(shirt.hex, print.hex) : null
  if (ratio !== null && ratio < 2.5) warnings.push(`${print!.name} print is hard to read on a ${shirt!.name} shirt.`)
  return { problems, warnings }
}

export interface JerseyQuote {
  productName: string
  priceCents: number
  sizes: JerseySize[]
  colours: JerseyColour[]
  printColours: JerseyColour[]
  hasFrontNumber: boolean
  hasBackName: boolean
  hasBackNumber: boolean
  /** Missing on orders from before there was a choice. */
  lettering?: LetteringId[]
  printSizes?: PrintSizes
  printNotes?: string | null
  outlines?: NumberOutline[]
  quantity: number
  totalCents: number
}

export function makeQuote(p: JerseyProduct, lines: Pick<JerseyLine, 'size'>[]): JerseyQuote {
  return {
    productName: p.name, priceCents: p.priceCents, sizes: p.sizes, colours: p.colours, printColours: p.printColours,
    hasFrontNumber: p.hasFrontNumber, hasBackName: p.hasBackName, hasBackNumber: p.hasBackNumber,
    lettering: p.lettering, printSizes: p.printSizes, printNotes: p.printNotes, outlines: p.outlines,
    quantity: lines.length, totalCents: orderTotalCents(p, lines),
  }
}

/** The jersey as it was when the order went in — later edits to the setup don't touch it. */
export function withQuote(p: JerseyProduct, q: JerseyQuote | null): JerseyProduct {
  if (!q) return p
  return {
    ...p, name: q.productName, priceCents: q.priceCents, sizes: q.sizes, colours: q.colours, printColours: q.printColours,
    hasFrontNumber: q.hasFrontNumber, hasBackName: q.hasBackName, hasBackNumber: q.hasBackNumber,
    lettering: q.lettering ?? p.lettering, printNotes: q.printNotes === undefined ? p.printNotes : q.printNotes,
    outlines: q.outlines ?? p.outlines, printSizes: readPrintSizes(q.printSizes ?? p.printSizes),
  }
}

/** The terms of a shirt ordered alone: its own price, no minimum, no team deadline. */
export function asSingle(p: JerseyProduct): JerseyProduct {
  return { ...p, priceCents: p.singlePriceCents ?? p.priceCents, minQuantity: 1, orderDeadline: null }
}

/** Once the team's design is set, a player may order one shirt in it. */
export function singlesOpen(p: Pick<JerseyProduct, 'singlePriceCents' | 'leagueIds' | 'isActive'>, teamOrderStatus: JerseyStatus, leagueId: string | null): boolean {
  return p.singlePriceCents !== null && offeredTo(p, leagueId) && ['open', 'submitted', 'ordered', 'ready', 'delivered'].includes(teamOrderStatus)
}

/** Whose order it is, for lists and alerts. */
export function orderName(r: { is_single: boolean; buyer_name: string | null; team_name: string }): string {
  return r.is_single ? `${r.buyer_name ?? 'A player'} (${r.team_name})` : r.team_name
}

/** Where an admin may move an order next (reopening = back to collecting). */
export function nextStatuses(status: JerseyStatus): JerseyStatus[] {
  switch (status) {
    case 'collecting': return ['cancelled']
    case 'open': return ['collecting', 'cancelled']
    case 'checkout': return ['collecting', 'cancelled']
    case 'submitted': return ['ordered', 'collecting', 'cancelled']
    case 'ordered': return ['ready', 'submitted']
    case 'ready': return ['delivered', 'ordered']
    case 'delivered': return ['ready']
    case 'cancelled': return []
  }
}

const nameWords = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean)

/** "Sam", "Sam L.", "Lee" or "sam lee" could all be Sam Lee; "Samir" couldn't. */
function couldBe(typed: string, name: string): boolean {
  const t = nameWords(typed), n = nameWords(name)
  if (t.length === 0 || n.length === 0) return false
  if (t.length === 1) return t[0] === n[0] || t[0] === n[n.length - 1]
  return t[0] === n[0] && t.length <= n.length && t.slice(1).every((w, i) => n[i + 1].startsWith(w) || (i === t.length - 2 && n[n.length - 1].startsWith(w)))
}

/**
 * Shirts the captain typed in by hand that look like someone who has joined the
 * team since: userId → line id. Only a guess to offer, so a name that fits two
 * shirts, or a shirt that fits two people, gives none.
 */
export function guessTypedShirts(lines: Pick<JerseyLine, 'id' | 'userId' | 'label'>[], people: { userId: string; name: string }[]): Map<string, string> {
  const typed = lines.filter((l) => !l.userId)
  const out = new Map<string, string>()
  for (const p of people) {
    const fits = typed.filter((l) => couldBe(l.label, p.name))
    if (fits.length === 1 && people.filter((o) => couldBe(fits[0].label, o.name)).length === 1) out.set(p.userId, fits[0].id)
  }
  return out
}
