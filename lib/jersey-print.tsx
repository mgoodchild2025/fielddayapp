import { Document, Image, Page, Path, renderToBuffer, StyleSheet, Svg, Text, View } from '@react-pdf/renderer'
import { countBySize, isSmallSize, LOGO_SPOT_LABEL, outlineReach, type JerseyLine } from '@/lib/jersey'
import { artLayout, belowNeck, MAX_TEXT_WIDTH } from '@/lib/jersey-art'
import { JERSEY_FONTS } from '@/lib/jersey-fonts'
import { letteringName, movePath, setText, undrawable, type SetText } from '@/lib/jersey-lettering'
import { outlinePath } from '@/lib/jersey-outline'
import type { JerseyOrder } from '@/lib/jersey-store'

/**
 * The print shop's file: a spec sheet, then a page per shirt with its name and
 * number as black SHAPES at real size. No font travels with it, so any shop
 * that prints or cuts from artwork can use it. The grey text is only notes.
 */
const PT = 72
const PAD = 0.75 * PT

/** The PDF's built-in letters are Western European only; notes lose other accents, the artwork never does. */
export const plain = (s: string) => [...s.normalize('NFC')].map((c) => (c.charCodeAt(0) < 256 || '–—‘’“”•'.includes(c) ? c : c.normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\x20-\xff]/g, '?'))).join('')
const inch = (n: number) => `${Math.round(n * 1000) % 10 === 5 && n < 1 ? Math.round(n * 1000) / 1000 : Math.round(n * 100) / 100} in`
/** Nearest quarter inch, for where things go. */
const about = (n: number) => `${Math.round(n * 4) / 4} in`

const s = StyleSheet.create({
  sheet: { padding: 36, fontFamily: 'Helvetica', fontSize: 9.5, color: '#111827' },
  picture: { width: 540, height: 364.5 },
  h: { fontFamily: 'Helvetica-Bold', fontSize: 11, marginTop: 9, marginBottom: 3 },
  row: { flexDirection: 'row', borderBottomWidth: 0.5, borderBottomColor: '#d1d5db', paddingVertical: 2.5 },
  note: { fontFamily: 'Helvetica', color: '#6b7280', fontSize: 14 },
  odd: { fontFamily: 'Helvetica-Bold', color: '#c81e1e', fontSize: 14, marginTop: 4 },
})

function Row({ cells, bold }: { cells: string[]; bold?: boolean }) {
  return (
    <View style={s.row}>
      {cells.map((c, i) => <Text key={i} style={{ width: i === 0 ? '22%' : i === cells.length - 1 ? '42%' : '18%', paddingRight: 6, fontFamily: bold ? 'Helvetica-Bold' : 'Helvetica' }}>{plain(c)}</Text>)}
    </View>
  )
}

/** Room round the letters, as a share of their height: accents rise above the capitals (two deep in Vietnamese) and hang below. */
const roomFor = (text: string) => (/^[\x20-\x7e]*$/.test(text) ? { up: 0.06, down: 0.3 } : { up: 0.8, down: 0.55 })

/** For the spreadsheets. */
export const outlineText = (o: Pick<JerseyOrder, 'outline' | 'outlineColour' | 'printColour'>) =>
  o.outline === 'none' ? 'None' : o.outline === 'gap' ? `${o.printColour}, with a gap` : o.outlineColour ?? ''

/** `part`: a two-colour number is printed as two sheets in the same places, one a colour. */
function Shapes({ set, text, outline, part }: { set: SetText; text: string; outline: string | null; part: 'all' | 'letters' | 'outline' }) {
  const room = roomFor(text), up = set.height * room.up, down = set.height * room.down
  // A slanted outline's corners reach a little past its width.
  const side = set.edge * PT
  const w = set.width * PT + side * 2, h = (set.height + up + down) * PT
  const line = (set.height - set.edge + up) * PT
  return (
    <Svg width={w} height={h} viewBox={`${-side} 0 ${w} ${h}`} style={{ marginLeft: -side }}>
      {outline && part !== 'letters' && <Path d={movePath(outline, PT, PT, 0, line)} fill="#000000" />}
      {part !== 'outline' && set.glyphs.map((g, i) => <Path key={i} d={movePath(g.d, set.scaleX * PT, set.scaleY * PT, g.x * set.scaleX * PT, line)} fill="#000000" />)}
    </Svg>
  )
}

export async function printFile({ orgName, order, lines, design, logoName }: {
  orgName: string
  order: JerseyOrder
  lines: JerseyLine[]
  /** The design picture (PNG). */
  design: Uint8Array
  /** The logo's file name in the package; null = no logo. */
  logoName: string | null
}): Promise<Uint8Array> {
  const { product } = order
  const print = product.printSizes
  const font = JERSEY_FONTS[order.lettering], style = letteringName(order.lettering)
  const at = artLayout({ logoSpot: order.logoSpot, hasLogo: !!logoName, hasName: product.hasBackName, print })
  const smallK = print.smallPercent / 100
  const small = new Set(product.sizes.filter(isSmallSize).map((z) => z.label))
  const anySmall = smallK < 1 && lines.some((l) => l.size && small.has(l.size))
  const nameInk = (name: string) => {
    const code = product.printColours.find((c) => c.name === name)?.code
    return [name, code && `Pantone ${code.replace(/^pantone\s*/i, '')}`].filter(Boolean).join(', ')
  }
  const inkName = nameInk(order.printColour)
  const numbers = product.hasBackNumber || product.hasFrontNumber
  const outline = numbers ? order.outline : 'none'
  const second = outline === 'second' && order.outlineColour ? nameInk(order.outlineColour) : null
  const reach = outlineReach(print, outline)
  const text = product.hasBackName || product.hasBackNumber || product.hasFrontNumber

  // A very wide style may not reach the height asked for: say what's really in the file.
  const tall = (asked: number) => setText(font, '00', asked, MAX_TEXT_WIDTH, reach)?.height ?? asked

  const parts: [string, number, string, string][] = []
  const where = (side: 'front' | 'back', top: number, more = 'centred') => `${more}, top edge about ${about(top)} below the ${side} neckline`
  if (at.logo && order.logoSpot) parts.push([`Logo (${LOGO_SPOT_LABEL[order.logoSpot].toLowerCase()})`, order.logoSpot === 'left_chest' ? print.chestLogo : print.centreLogo, 'wide', where('front', belowNeck('front', at.logo), order.logoSpot === 'left_chest' ? "On the wearer's left" : 'Centred')])
  if (product.hasFrontNumber) parts.push(['Front number', tall(print.frontNumber), 'tall', where('front', belowNeck('front', at.frontNumber), 'Centred')])
  if (product.hasBackName) parts.push(['Back name', print.backName, 'tall', where('back', belowNeck('back', at.name), 'Centred')])
  if (product.hasBackNumber) parts.push(['Back number', tall(print.backNumber), 'tall', where('back', belowNeck('back', at.backNumber), 'Centred')])

  const art = !text ? [] : lines.map((l, at) => {
    const isSmall = smallK < 1 && !!l.size && small.has(l.size), k = isSmall ? smallK : 1
    const make = (label: string, value: string | null, tall: number) => ({ label, value, set: value ? setText(font, value, tall * k, MAX_TEXT_WIDTH * k, reach * k) : null, odd: undrawable(value) })
    const pieces = [
      ...(product.hasBackName ? [make('Back name', l.printName, print.backName)] : []),
      ...(product.hasBackNumber ? [make('Back number', l.number, print.backNumber)] : []),
      ...(product.hasFrontNumber ? [make('Front number', l.number, print.frontNumber)] : []),
    ]
    const width = Math.max(8.5, ...pieces.map((p) => (p.set?.width ?? 0) + 1.5))
    // Each piece: its shapes with room for accents, plus a line of notes.
    const height = Math.max(6, 1.9 + pieces.reduce((sum, p) => sum + (p.set && p.value ? p.set.height * (1 + roomFor(p.value).up + roomFor(p.value).down) : 0) + 0.9, 0))
    return { l, at, isSmall, pieces, size: [width * PT, height * PT] as [number, number] }
  })
  const sheets = art.flatMap((a) => {
    const parts: ('all' | 'letters' | 'outline')[] = second && a.pieces.some((p) => p.set?.edge) ? ['letters', 'outline'] : ['all']
    return parts.map((part) => ({ ...a, part }))
  })

  return new Uint8Array(await renderToBuffer(
    <Document title={plain(`${order.teamName} jerseys`)} author={plain(orgName)}>
      <Page size="LETTER" style={s.sheet}>
        {/* eslint-disable-next-line jsx-a11y/alt-text -- a PDF image has no alt */}
        <Image src={{ data: Buffer.from(design), format: 'png' }} style={s.picture} />
        <Text style={s.h}>Print sizes and places</Text>
        <Row bold cells={['', 'Size', anySmall ? 'Smaller sizes' : '', 'Where']} />
        {parts.map(([what, n, way, place]) => <Row key={what} cells={[what, `${inch(n)} ${way}`, anySmall ? `${inch(n * smallK)} ${way}` : '', place]} />)}
        {anySmall && <Text style={{ marginTop: 3 }}>{plain(`Smaller print goes on: ${[...small].filter((z) => lines.some((l) => l.size === z)).join(', ')}. Bring the distances in to match.`)}</Text>}
        <Text style={s.h}>Colours and artwork</Text>
        <Text>{plain(`Shirt: ${product.name}, ${order.colour}.${text ? ` Names and numbers: ${inkName}.${second ? ` Number outline: ${second}.` : ''}` : ''} The colours in the picture are only a guide.`)}</Text>
        {text && <Text style={{ marginTop: 2 }}>{plain(`Lettering: ${style.label}. The next pages have every name and number as black shapes at real size${second ? '' : ', one shirt to a page'}. ${second ? 'Each shirt has two pages, one for each colour, laid out in the same places. The outline is a solid shape that goes under the number.' : 'Print them in the colour above.'} No font is needed; the shapes are drawn from ${style.font}. A long name is narrowed, then made smaller, to fit ${MAX_TEXT_WIDTH} in. Grey text is notes, not artwork.`)}</Text>}
        {outline !== 'none' && <Text style={{ marginTop: 2 }}>{plain(outline === 'gap' ? `Number outline: a line ${inch(print.outline)} thick, the same colour as the number, with a ${inch(print.outline)} gap where the shirt shows. It’s part of the shapes.` : `Number outline: reaches ${inch(reach)} past the number all round.`)} Number sizes include the outline.</Text>}
        <Text style={{ marginTop: 2 }}>{logoName ? plain(`Logo: use ${logoName}, sent with this file, in its own colours.`) : 'No logo.'}</Text>
        <Text style={s.h}>{`Shirts: ${lines.length}`}</Text>
        <Text>{plain(countBySize(product.sizes, lines).map((z) => `${z.size} × ${z.count}`).join('   '))}</Text>
        {product.printNotes && <><Text style={s.h}>{plain(`Note from ${orgName}`)}</Text><Text>{plain(product.printNotes)}</Text></>}
        <Text style={{ marginTop: 9, fontFamily: 'Helvetica-Bold' }}>Please send a proof before you print.</Text>
      </Page>
      {sheets.map(({ l, at: i, isSmall, pieces, size, part }) => (
        <Page key={`${l.id}-${part}`} size={size} style={{ padding: PAD, paddingTop: 0.5 * PT }} wrap={false}>
          <Text style={{ ...s.note, fontFamily: 'Helvetica-Bold', fontSize: 18 }}>{plain(`${i + 1} of ${art.length} · ${l.label} · ${l.size ?? 'No size'}${isSmall ? ' (smaller print)' : ''}`)}</Text>
          <Text style={{ ...s.note, marginTop: 2 }}>{plain(`${order.teamName} · ${order.colour} shirt · print in ${part === 'outline' ? `${second} (number outline, goes under)` : inkName} · real size`)}</Text>
          {pieces.map((p) => (
            <View key={p.label} style={{ marginTop: 0.2 * PT }}>
              <Text style={s.note}>{plain(part === 'outline' && p.set && !p.set.edge ? `${p.label}: on the page before` : p.set ? `${p.label}: ${inch(p.set.height)} tall, ${inch(p.set.width)} wide` : `${p.label}: none`)}</Text>
              {p.odd.length > 0 && <Text style={s.odd}>Some letters in this name could not be drawn. Ask before you print it.</Text>}
              {p.set && p.value && <Shapes set={p.set} text={p.value} part={part} outline={outline === 'none' ? null : outlinePath(p.set, outline)} />}
            </View>
          ))}
        </Page>
      ))}
    </Document>,
  ))
}
