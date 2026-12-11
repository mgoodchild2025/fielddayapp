/**
 * The game's POST bodies (app/api/rally-point/*): JSON only, from our own pages, and small.
 * - The media type must be exactly application/json (a `text/plain;application/json` body is a "simple" request a
 *   browser sends cross-site without asking first, and `includes('application/json')` let it through).
 * - A browser that says the request came from another site (Sec-Fetch-Site: cross-site) is refused. Our own pages say
 *   same-origin or same-site; tools that send no Sec-Fetch-Site header aren't browsers carrying someone's cookies.
 * - The body is read up to a cap before it is parsed, so nobody can make us parse megabytes.
 */
export const isJsonType = (ct: string | null) => !!ct && ct.split(';')[0].trim().toLowerCase() === 'application/json'
export const isCrossSite = (site: string | null) => site === 'cross-site'

export type JsonBody = { ok: true; body: unknown } | { ok: false; status: number }

export async function readJson(req: Request, maxBytes = 16_000): Promise<JsonBody> {
  if (!isJsonType(req.headers.get('content-type'))) return { ok: false, status: 415 }
  if (isCrossSite(req.headers.get('sec-fetch-site'))) return { ok: false, status: 403 }
  const len = Number(req.headers.get('content-length'))
  if (Number.isFinite(len) && len > maxBytes) return { ok: false, status: 413 }
  const reader = req.body?.getReader()
  if (!reader) return { ok: false, status: 400 }
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > maxBytes) { reader.cancel().catch(() => {}); return { ok: false, status: 413 } }
    chunks.push(value)
  }
  const bytes = new Uint8Array(size)
  let o = 0
  for (const c of chunks) { bytes.set(c, o); o += c.byteLength }
  try { return { ok: true, body: JSON.parse(new TextDecoder().decode(bytes)) } } catch { return { ok: false, status: 400 } }
}
