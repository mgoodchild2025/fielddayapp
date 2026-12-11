import { describe, it, expect } from 'vitest'
import { isJsonType, readJson } from './rally-request'

const req = (body: string, headers: Record<string, string> = { 'content-type': 'application/json' }) =>
  new Request('https://fielddayapp.ca/api/rally-point/x', { method: 'POST', body, headers })

describe('readJson', () => {
  it('takes only application/json', () => {
    expect(isJsonType('application/json')).toBe(true)
    expect(isJsonType('application/json; charset=utf-8')).toBe(true)
    expect(isJsonType('text/plain;application/json')).toBe(false) // a "simple" cross-site request slipped past includes()
    expect(isJsonType(null)).toBe(false)
  })
  it('parses a small body from our own pages', async () => {
    expect(await readJson(req('{"a":1}'))).toEqual({ ok: true, body: { a: 1 } })
    expect(await readJson(req('{"a":1}', { 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' }))).toEqual({ ok: true, body: { a: 1 } })
  })
  it('refuses another site, the wrong type, too much, and junk', async () => {
    expect(await readJson(req('{}', { 'content-type': 'application/json', 'sec-fetch-site': 'cross-site' }))).toEqual({ ok: false, status: 403 })
    expect(await readJson(req('{}', { 'content-type': 'text/plain' }))).toEqual({ ok: false, status: 415 })
    expect(await readJson(req(JSON.stringify({ x: 'y'.repeat(5000) })), 1000)).toEqual({ ok: false, status: 413 })
    expect(await readJson(req('{nope'))).toEqual({ ok: false, status: 400 })
  })
})
