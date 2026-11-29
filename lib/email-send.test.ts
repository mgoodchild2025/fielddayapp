import { describe, expect, it } from 'vitest'
import { retryDelayMs, sendEmailsBatched } from './email-send'

const mail = (n: number) => Array.from({ length: n }, (_, i) => ({ to: `p${i}@x.com`, subject: 'Hi', html: '<p>Hi</p>' }))
const resp = (status: number, retryAfter?: string) =>
  new Response(status === 200 ? '{"data":[]}' : '{"message":"Too many requests"}', { status, headers: retryAfter ? { 'retry-after': retryAfter } : {} })

function harness(statuses: number[], retryAfter?: string) {
  const calls: { body: { to: string }[] }[] = []
  const sleeps: number[] = []
  let n = 0
  return {
    calls, sleeps,
    deps: {
      apiKey: 'k',
      sleep: async (ms: number) => { sleeps.push(ms) },
      fetch: (async (_url: string, init: RequestInit) => {
        calls.push({ body: JSON.parse(init.body as string) })
        return resp(statuses[n++] ?? 200, retryAfter)
      }) as unknown as typeof fetch,
    },
  }
}

describe('sendEmailsBatched', () => {
  it('sends 250 emails as 3 requests of separate emails, pausing between', async () => {
    const h = harness([])
    const r = await sendEmailsBatched(mail(250), { from: 'Org <a@b.c>' }, h.deps)
    expect(r).toEqual({ sent: 250, failed: [] })
    expect(h.calls.map((c) => c.body.length)).toEqual([100, 100, 50])
    expect(h.calls[0].body[0].to).toBe('p0@x.com') // one recipient per email
    expect(h.sleeps).toEqual([250, 250])
  })

  it('waits and retries when told to slow down', async () => {
    const h = harness([429, 429, 200], '2')
    const r = await sendEmailsBatched(mail(3), { from: 'a@b.c' }, h.deps)
    expect(r.sent).toBe(3)
    expect(h.calls).toHaveLength(3)
    expect(h.sleeps).toEqual([2000, 2000])
  })

  it('reports who failed after giving up, and does not retry a bad request', async () => {
    const h = harness([422])
    const r = await sendEmailsBatched(mail(2), { from: 'a@b.c' }, h.deps)
    expect(r.sent).toBe(0)
    expect(r.failed.map((f) => f.to)).toEqual(['p0@x.com', 'p1@x.com'])
    expect(h.calls).toHaveLength(1)
  })

  it('claims nothing sent when email is not configured', async () => {
    const h = harness([])
    const r = await sendEmailsBatched(mail(2), { from: 'a@b.c' }, { ...h.deps, apiKey: undefined })
    expect(r.sent).toBe(0)
    expect(h.calls).toHaveLength(0)
  })

  it('backs off without Retry-After', () => {
    expect([1, 2, 3, 5].map((a) => retryDelayMs(null, a))).toEqual([1000, 2000, 4000, 8000])
    expect(retryDelayMs('0.2', 1)).toBe(500)
  })
})
