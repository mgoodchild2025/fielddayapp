/**
 * Rally Point: an announcer saying a name the game has no recording of.
 *   GET ?v=pa|dj|pbp&k=n|t|h&w=<the name as typed> → audio/wav (a few words, ~30 KB; the booth, pbp, says players' names only; h = the PA's drawn-out home-team call)
 * A name said before is a stored file (private bucket `rally-point-voices`, served from here — some networks can't reach
 * *.supabase.co, and the game's CSP needn't change). A new one is rendered once with Kokoro (lib/rally-voice-render.ts)
 * and kept. No sign-in (most players never sign in), so new renders are rate-limited per address and per day, and the
 * name is checked first (lib/rally-voice.ts: letters only, 16 characters, no slurs).
 */
import { NextRequest, NextResponse } from 'next/server'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { createRateLimiter, getClientIp } from '@/lib/rate-limit'
import { voiceRequest } from '@/lib/rally-voice'
import { renderVoice } from '@/lib/rally-voice-render'
import { VOICE_BUCKET } from '@/lib/rally-voice-retention'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'
export const maxDuration = 60

const BUCKET = VOICE_BUCKET // (kept 180 days from recording: lib/rally-voice-retention.ts)
const KEEP = { 'Content-Type': 'audio/wav', 'Cache-Control': 'public, max-age=31536000, immutable' }
const perIp = createRateLimiter({ windowMs: 60 * 60_000, max: 80 }) // new names an address may have rendered an hour (a custom team is ~14: six names + the team, two voices)
const DAY_MAX = 2000 // new renders a day, all players
let day = '', dayCount = 0
const inFlight = new Map<string, Promise<Uint8Array>>()
let bucketReady = false

async function ensureBucket(db: ReturnType<typeof createServiceRoleClient>) {
  if (bucketReady) return
  const { data } = await db.storage.getBucket(BUCKET)
  if (!data) await db.storage.createBucket(BUCKET, { public: false, fileSizeLimit: 512 * 1024, allowedMimeTypes: ['audio/wav'] })
  bucketReady = true
}

export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams
  const r = voiceRequest(q.get('v'), q.get('k'), q.get('w'))
  if (!r) return NextResponse.json({ error: 'Not a name we can say' }, { status: 400 })
  const db = createServiceRoleClient()
  const stored = await db.storage.from(BUCKET).download(r.path)
  if (stored.data) return new NextResponse(await stored.data.arrayBuffer(), { headers: KEEP })

  let job = inFlight.get(r.path)
  if (!job) {
    if (perIp.check(getClientIp(req)).limited) return NextResponse.json({ error: 'Too many new names' }, { status: 429 })
    const today = new Date().toISOString().slice(0, 10)
    if (today !== day) { day = today; dayCount = 0 }
    if (++dayCount > DAY_MAX) return NextResponse.json({ error: 'Try again tomorrow' }, { status: 429 })
    job = (async () => {
      const wav = await renderVoice(r)
      await ensureBucket(db)
      await db.storage.from(BUCKET).upload(r.path, wav, { contentType: 'audio/wav', upsert: true })
      return wav
    })()
    inFlight.set(r.path, job)
    job.finally(() => inFlight.delete(r.path)).catch(() => {})
  }
  try {
    const wav = await job
    return new NextResponse(Buffer.from(wav), { headers: KEEP })
  } catch (e) {
    console.error('rally-point voice render failed', e)
    return NextResponse.json({ error: 'Couldn’t record that name' }, { status: 503, headers: { 'Cache-Control': 'no-store' } })
  }
}
