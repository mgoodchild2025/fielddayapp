import type { createServiceRoleClient } from '@/lib/supabase/service'

/**
 * Rally Point's recorded names (bucket `rally-point-voices`, app/api/rally-point/voice): a clip is kept for
 * VOICE_KEEP_DAYS from when it was recorded, then deleted by the nightly data-retention job. A name that's still in
 * use is simply recorded again the next time it comes up (about a second; the device's voice says it that once), so
 * names people stopped using don't pile up for ever.
 */
export const VOICE_KEEP_DAYS = 180
export const VOICE_BUCKET = 'rally-point-voices'
const FOLDERS = ['pa', 'dj', 'pbp']

type Listed = { name: string; created_at?: string | null; id?: string | null }
/** The files in one folder listing that were recorded before the cutoff (folders and undated entries are left alone). */
export function staleVoiceFiles(folder: string, files: Listed[], cutoffMs: number): string[] {
  return files.filter((f) => f.id && f.created_at && Date.parse(f.created_at) < cutoffMs).map((f) => `${folder}/${f.name}`)
}

export async function purgeOldVoices(db: ReturnType<typeof createServiceRoleClient>, now = Date.now()): Promise<string> {
  const cutoff = now - VOICE_KEEP_DAYS * 24 * 60 * 60 * 1000
  let removed = 0
  for (const folder of FOLDERS) {
    for (let page = 0; page < 50; page++) { // 1000 a page; stale files come out, so the listing restarts from the top
      const { data, error } = await db.storage.from(VOICE_BUCKET).list(folder, { limit: 1000, sortBy: { column: 'created_at', order: 'asc' } })
      if (error || !data?.length) break
      const stale = staleVoiceFiles(folder, data, cutoff)
      if (!stale.length) break
      const { error: rmErr } = await db.storage.from(VOICE_BUCKET).remove(stale)
      if (rmErr) break
      removed += stale.length
      if (stale.length < data.length) break // (sorted oldest first: the rest are newer)
    }
  }
  return `rally-point voices: ${removed} recorded names older than ${VOICE_KEEP_DAYS} days removed`
}
