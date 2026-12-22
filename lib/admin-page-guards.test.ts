import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Next renders a layout and its page at the same time, so a layout's redirect does not protect the page's data.
 * Every admin page must check who's asking BEFORE it loads anything.
 */
function pages(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? pages(path.join(dir, e.name)) : e.name === 'page.tsx' ? [path.join(dir, e.name)] : [])
}
const LOADS = /\.from\(|\.rpc\(|createServiceRoleClient\(|canAccess\(|searchParams;?\s*\.then/

/** Where the check is, or -1. `loadPrintableStation` (door sign, staff card) makes the check itself. */
function problem(file: string, guard: RegExp): string | null {
  const src = fs.readFileSync(file, 'utf8')
  const body = src.slice(src.indexOf('export default'))
  if (!/await|createServiceRoleClient/.test(body)) return null // a plain redirect or static page
  const at = body.search(guard)
  if (at < 0) return `${file}: no check`
  const before = body.slice(0, at).replace(/\/\/.*$/gm, '')
  // Event overview runs its check beside one lookup that only returns whether the event is the org's.
  if (LOADS.test(before) && !file.endsWith(path.join('events', '[id]', 'page.tsx'))) return `${file}: loads data before its check`
  return null
}

describe('admin pages check who is asking before loading data', () => {
  it('club admin', () => {
    const files = pages('app/(org)/admin')
    expect(files.length).toBeGreaterThan(40)
    expect(files.map((f) => problem(f, /requireOrgMember\(|loadPrintableStation\(/)).filter(Boolean)).toEqual([])
  })
  it('platform console', () => {
    const files = pages('app/(platform)/super')
    expect(files.length).toBeGreaterThan(8)
    expect(files.map((f) => problem(f, /requirePlatformPage\(|platform_role/)).filter(Boolean)).toEqual([])
  })
})
