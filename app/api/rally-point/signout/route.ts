/** POST — signs the browser out of Fieldday (the Rally Point menu's "Sign out"). JSON-only so another site can't. */
import { NextRequest, NextResponse } from 'next/server'
import { readJson } from '@/lib/rally-request'
import { createServerClient } from '@/lib/supabase/server'

export async function POST(req: NextRequest) {
  const parsed = await readJson(req, 1_000)
  if (!parsed.ok) return NextResponse.json({ error: 'Bad request' }, { status: parsed.status })
  const supabase = await createServerClient()
  await supabase.auth.signOut({ scope: 'local' }) // this device only: the default ('global') signed the account out on every phone and computer
  return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'private, no-store' } })
}
