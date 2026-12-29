import { headers } from 'next/headers'
import { zipSync } from 'fflate'
import { assertOrgAdmin } from '@/lib/auth'
import { toCsvBytes } from '@/lib/export/csv-helpers'
import { canAccess } from '@/lib/features'
import { countBySize } from '@/lib/jersey'
import { JERSEY_BUCKET, LOGO_EXT, safeFileName, type LogoType } from '@/lib/jersey-logo'
import { outlineText, printFile } from '@/lib/jersey-print'
import { letteringPngs } from '@/lib/jersey-png'
import { designPicture } from '@/lib/jersey-picture'
import { loadJerseyOrder, UUID, type JerseyOrder } from '@/lib/jersey-store'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { getCurrentOrg } from '@/lib/tenant'

export const runtime = 'nodejs'
const MAX = 60

/**
 * Several players' own shirts in one file for the supplier: a row per shirt,
 * totals by size, and a folder per design with its picture, logo, print file and PNGs. Admins only.
 */
export async function GET(req: Request) {
  const org = await getCurrentOrg(await headers())
  const auth = await assertOrgAdmin(org, ['org_admin'])
  if (auth.error || !(await canAccess(org.id, 'merchandise_shop'))) return new Response('Not found', { status: 404 })
  const ids = [...new Set((new URL(req.url).searchParams.get('ids') ?? '').split(',').filter(Boolean))]
  if (ids.length === 0 || ids.length > MAX || !ids.every((id) => UUID.test(id))) return new Response(`Pick 1 to ${MAX} shirts.`, { status: 400 })

  const db = createServiceRoleClient()
  const { data: rows } = await db.from('team_jersey_orders').select('id, logo_path, logo_preview_path, logo_type').in('id', ids).eq('organization_id', org.id)
    .eq('is_single', true).in('status', ['submitted', 'ordered', 'ready', 'delivered'])
  const orders = (await Promise.all((rows ?? []).map((r) => loadJerseyOrder(db, org.id, r.id)))).filter((o): o is JerseyOrder => !!o)
  // Never hand over a file that quietly lost someone's shirt.
  if (orders.length !== ids.length) return new Response('Some of those shirts have changed. Reload the page and pick them again.', { status: 409 })
  orders.sort((a, b) => a.teamName.localeCompare(b.teamName) || (a.buyerName ?? '').localeCompare(b.buyerName ?? ''))
  const rowOf = new Map(rows!.map((r) => [r.id, r]))

  // One design = the same shirt, colours, logo and spot.
  const designs = new Map<string, JerseyOrder[]>()
  for (const o of orders) {
    const key = JSON.stringify([o.teamId ?? o.teamName, o.product.id, o.product.name, o.colour, o.printColour, o.lettering, o.outline, o.outlineColour, JSON.stringify(o.product.printSizes), o.logoSpot, rowOf.get(o.id)!.logo_path])
    designs.set(key, [...(designs.get(key) ?? []), o])
  }
  const read = async (path: string | null) => {
    if (!path) return null
    const { data } = await db.storage.from(JERSEY_BUCKET).download(path)
    return data ? new Uint8Array(await data.arrayBuffer()) : null
  }

  const files: Record<string, Uint8Array> = {}
  const shirts: Record<string, string>[] = []
  const totals: Record<string, string | number>[] = []
  let n = 0
  for (const group of designs.values()) {
    const first = group[0], row = rowOf.get(first.id)!
    const folder = `${++n} ${safeFileName(`${first.teamName} ${first.product.name}`)}`
    const [original, preview] = await Promise.all([read(row.logo_path), read(row.logo_preview_path)])
    if (row.logo_path && !original) return new Response("Couldn't read a logo. Try again.", { status: 502 })
    const lines = group.flatMap((o) => o.lines)
    const design = await designPicture(org.name, first, lines, preview)
    const logoName = original ? `logo.${LOGO_EXT[row.logo_type as LogoType] ?? 'bin'}` : null
    files[`${folder}/design.png`] = design
    files[`${folder}/print file.pdf`] = await printFile({ orgName: org.name, order: first, lines, design, logoName })
    for (const [name, png] of Object.entries(await letteringPngs(first, lines))) files[`${folder}/${name}`] = png
    if (original && logoName) files[`${folder}/${logoName}`] = original
    for (const o of group) for (const l of o.lines) {
      shirts.push({
        Design: folder, Team: o.teamName, Player: l.label, Jersey: o.product.name, 'Name on back': o.product.hasBackName ? l.printName ?? '' : '',
        Number: o.product.hasBackNumber || o.product.hasFrontNumber ? l.number ?? '' : '', Size: l.size ?? '', 'Shirt colour': o.colour, 'Print colour': o.printColour, 'Number outline': outlineText(o),
      })
    }
    for (const s of countBySize(first.product.sizes, lines)) totals.push({ Design: folder, 'Shirt colour': first.colour, Size: s.size, Shirts: s.count })
  }
  totals.push({ Design: 'Total', 'Shirt colour': '', Size: '', Shirts: shirts.length })
  files['shirts.csv'] = toCsvBytes(shirts, ['Design', 'Team', 'Player', 'Jersey', 'Name on back', 'Number', 'Size', 'Shirt colour', 'Print colour', 'Number outline'])
  files['sizes.csv'] = toCsvBytes(totals, ['Design', 'Shirt colour', 'Size', 'Shirts'])

  return new Response(zipSync(files) as unknown as BodyInit, {
    headers: { 'Content-Type': 'application/zip', 'Content-Disposition': 'attachment; filename="single jerseys.zip"', 'Cache-Control': 'private, no-store' },
  })
}
