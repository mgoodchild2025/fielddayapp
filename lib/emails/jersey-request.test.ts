import { describe, expect, it } from 'vitest'
import { buildJerseyRequestEmail, type JerseyRequest } from './jersey-request'

const base = { orgName: 'KABOOM', teamName: 'Net Results', url: 'https://kaboom.example/teams/t/jerseys' }
const check = (shirt: Partial<{ printName: string; number: string; size: string }>, o = {}): JerseyRequest =>
  ({ ...base, ask: { kind: 'check', from: 'Sam', shirt: { printName: null, number: null, size: null, ...shirt }, hasName: true, hasNumber: true, ...o } })

describe('jersey emails', () => {
  it('shows what’s filled in and what isn’t, and links to the jersey page', () => {
    const { subject, html } = buildJerseyRequestEmail(check({ printName: 'NGUYỄN', number: '07' }))
    expect(subject).toBe('Check your Net Results jersey')
    for (const s of ['Sam is ordering', 'NGUYỄN', '07', 'Not filled in', 'Check my shirt', `href="${base.url}"`]) expect(html).toContain(s)
  })
  it('leaves out what the shirt doesn’t have', () => {
    const { html } = buildJerseyRequestEmail(check({ size: 'M' }, { hasName: false, hasNumber: false }))
    expect(html).not.toContain('>Number<'); expect(html).not.toContain('>Name<'); expect(html).not.toContain('Not filled in')
  })
  it('gives the price when everyone pays for their own', () => {
    const { subject, html } = buildJerseyRequestEmail({ ...base, ask: { kind: 'order', price: '$42' } })
    expect(subject).toBe('Order your Net Results jersey')
    expect(html).toContain('It’s $42.'); expect(html).toContain('Order my shirt')
  })
  it('treats typed text as text', () => {
    const { html } = buildJerseyRequestEmail({ ...check({ printName: '<b>X</b>' }), teamName: '<a href="x">T</a>', orgName: '<i>O</i>' })
    for (const s of ['<b>X', '<a href="x">', '<i>O']) expect(html).not.toContain(s)
  })
})
