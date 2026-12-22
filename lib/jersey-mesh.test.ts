import fs from 'node:fs'
import { describe, expect, it } from 'vitest'
import { SHIRT } from './jersey-art'

/** public/jersey-shirt.bin is built from the outline: after changing one, run scripts/build-jersey-mesh.mjs. */
describe('the 3D shirt', () => {
  const b = fs.readFileSync('public/jersey-shirt.bin')
  const V = b.readUInt32LE(0), I = b.readUInt32LE(4)
  const at = (i: number) => [0, 1, 2].map((k) => b.readInt16LE(8 + i * 10 + k * 2) / 50)

  it('is a whole file whose triangles all point at real corners', () => {
    expect(b.length).toBe(8 + V * 10 + I * 2)
    expect(I % 3).toBe(0)
    for (let i = 0; i < I; i++) expect(b.readUInt16LE(8 + V * 10 + i * 2)).toBeLessThan(V)
  })
  it('still has the drawing’s corners, front and back', () => {
    const points = Array.from({ length: V }, (_, i) => at(i))
    const corners = [...SHIRT.front.matchAll(/L(\d+) (\d+)/g)].map((m) => [Number(m[1]), Number(m[2])])
    expect(corners.length).toBeGreaterThan(4)
    for (const [x, y] of corners) expect(points.filter((p) => Math.hypot(p[0] - x, p[1] - y) < 0.1).length).toBeGreaterThanOrEqual(2)
  })
})
