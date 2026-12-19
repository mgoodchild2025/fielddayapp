import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { isOrgOnlyPath, ORG_OPTIONAL_PATHS } from './org-only-paths'

/** Top-level URL segments of every page under app/(org), through route groups. */
function orgSegments(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (!statSync(full).isDirectory()) continue
    if (name.startsWith('(')) out.push(...orgSegments(full))
    else if (!name.startsWith('_') && !name.startsWith('[')) out.push(`/${name}`)
  }
  return out
}

describe('org-only paths', () => {
  it('every page under app/(org) needs a club or is known to work without one', () => {
    const missing = orgSegments(join(process.cwd(), 'app/(org)'))
      .filter((p) => !isOrgOnlyPath(p) && !(ORG_OPTIONAL_PATHS as readonly string[]).includes(p))
    expect(missing).toEqual([])
  })
  it('matches exact paths, children, and prefix-only entries', () => {
    expect(isOrgOnlyPath('/reaccept')).toBe(true)
    expect(isOrgOnlyPath('/admin/events/x')).toBe(true)
    expect(isOrgOnlyPath('/administer')).toBe(false)
    expect(isOrgOnlyPath('/register')).toBe(false)
    expect(isOrgOnlyPath('/register/fall-league')).toBe(true)
    expect(isOrgOnlyPath('/login')).toBe(false)
  })
})
