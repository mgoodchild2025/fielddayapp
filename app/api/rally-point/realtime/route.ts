import { NextResponse } from 'next/server'

// Rally Point (the standalone game at /rally-point) plays friends online over Supabase Realtime broadcast. The page is a
// static file with no build step, so it asks here for the project's URL and publishable key — the same public values the
// app already ships to every browser (NEXT_PUBLIC_*). Nothing else is exposed.
export const dynamic = 'force-dynamic'

export function GET() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !key) return NextResponse.json({ error: 'unavailable' }, { status: 503 })
  return NextResponse.json({ url, key }, { headers: { 'Cache-Control': 'public, max-age=300' } })
}
