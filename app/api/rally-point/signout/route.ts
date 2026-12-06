/** POST — signs the browser out of Fieldday (the Rally Point menu's "Sign out"). JSON-only so another site can't. */
import { NextRequest, NextResponse } from 'next/server'
import { createServerClient } from '@/lib/supabase/server'

export async function POST(req: NextRequest) {
  if (!req.headers.get('content-type')?.includes('application/json')) return NextResponse.json({ error: 'Bad request' }, { status: 415 })
  const supabase = await createServerClient()
  await supabase.auth.signOut({ scope: 'local' }) // this device only: the default ('global') signed the account out on every phone and computer
  return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'private, no-store' } })
}
