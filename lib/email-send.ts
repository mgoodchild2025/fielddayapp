/**
 * Sending many emails without tripping Resend's rate limit (10 requests per
 * second): Resend's batch endpoint takes up to 100 SEPARATE emails per
 * request — each with its own To, so recipients never see one another —
 * requests go one at a time with a pause between them, and a 429 ("Too many
 * requests") waits (Retry-After, else a growing backoff) and tries again.
 * Every bulk sender uses this: announcements and promotions
 * (lib/announcement-delivery.ts), team messages, `sendEmailBatch`.
 *
 * Returns who failed so callers can report or record it. Tested with an
 * injected fetch/sleep in email-send.test.ts.
 */

export interface OutgoingEmail {
  to: string
  subject: string
  html: string
  from?: string
  replyTo?: string
  headers?: Record<string, string>
}

export interface SendResult {
  sent: number
  failed: { to: string; error: string }[]
}

export const BATCH_SIZE = 100
/** Pause between requests: ~4 per second, well under Resend's 10. */
const GAP_MS = 250
const MAX_ATTEMPTS = 5

interface Deps {
  fetch: typeof fetch
  sleep: (ms: number) => Promise<void>
  apiKey: string | undefined
}

const defaultDeps = (): Deps => ({
  fetch: (...args) => fetch(...args),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  apiKey: process.env.RESEND_API_KEY,
})

/** How long to wait before retrying a refused request. */
export function retryDelayMs(retryAfter: string | null, attempt: number): number {
  const secs = retryAfter ? Number(retryAfter) : NaN
  if (Number.isFinite(secs) && secs >= 0) return Math.min(30_000, Math.max(500, secs * 1000))
  return Math.min(8_000, 1000 * 2 ** (attempt - 1))
}

export async function sendEmailsBatched(
  emails: OutgoingEmail[],
  defaults: { from: string; replyTo?: string; headers?: Record<string, string> },
  deps: Deps = defaultDeps(),
): Promise<SendResult> {
  const result: SendResult = { sent: 0, failed: [] }
  const list = emails.filter((e) => !!e.to?.trim())
  if (list.length === 0) return result
  if (!deps.apiKey) {
    // Not configured (local dev): nothing is sent, nothing is claimed sent.
    return { sent: 0, failed: list.map((e) => ({ to: e.to, error: 'Email is not configured' })) }
  }

  for (let i = 0; i < list.length; i += BATCH_SIZE) {
    const chunk = list.slice(i, i + BATCH_SIZE)
    const body = JSON.stringify(chunk.map((e) => ({
      from: e.from ?? defaults.from,
      to: e.to,
      subject: e.subject,
      html: e.html,
      ...((e.replyTo ?? defaults.replyTo) ? { reply_to: e.replyTo ?? defaults.replyTo } : {}),
      ...((e.headers ?? defaults.headers) ? { headers: e.headers ?? defaults.headers } : {}),
    })))

    let error: string | null = 'Not sent'
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      try {
        const res = await deps.fetch('https://api.resend.com/emails/batch', {
          method: 'POST',
          headers: { Authorization: `Bearer ${deps.apiKey}`, 'Content-Type': 'application/json' },
          body,
        })
        if (res.ok) { error = null; break }
        const text = await res.text().catch(() => '')
        error = `${res.status} ${text.slice(0, 200)}`.trim()
        // Only "slow down" and server hiccups are worth another try.
        if (res.status !== 429 && res.status < 500) break
        if (attempt < MAX_ATTEMPTS) await deps.sleep(retryDelayMs(res.headers.get('retry-after'), attempt))
      } catch (err) {
        error = err instanceof Error ? err.message : 'Network error'
        if (attempt < MAX_ATTEMPTS) await deps.sleep(retryDelayMs(null, attempt))
      }
    }
    if (error === null) result.sent += chunk.length
    else for (const e of chunk) result.failed.push({ to: e.to, error })

    if (i + BATCH_SIZE < list.length) await deps.sleep(GAP_MS)
  }
  if (result.failed.length > 0) {
    console.error(`[sendEmailsBatched] ${result.failed.length} of ${list.length} emails failed:`, result.failed[0]?.error)
  }
  return result
}
