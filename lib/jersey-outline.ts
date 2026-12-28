import { Clipper, ClipperOffset, ClipType, EndType, JoinType, PolyFillType, PolyType, type IntPoint, type Paths } from 'clipper-lib'
import type { OutlineKind } from '@/lib/jersey'
import type { SetText } from '@/lib/jersey-lettering'

/**
 * The outline round a number, as a SHAPE (tested), so the previews and the print
 * shop's file show the same one. Two kinds:
 * - 'gap': a thin line round the outside with the shirt showing between (one print
 *   colour). It skips the holes in a 6 or an 8, and notches too narrow to follow,
 *   so the line is the same thickness everywhere and nothing is too fine to cut.
 * - 'second': a solid shape a little bigger than the number, in another colour,
 *   which goes UNDER it. Holes stay open unless they'd be slivers.
 */
const FINE = 20000 // whole-number steps across the number's height

/** An outline's straight pieces: curves become chords too short to see (under 1/2000 of the height). */
function flatten(set: SetText, k: number): Paths {
  const out: Paths = []
  for (const g of set.glyphs) {
    const px = (x: number) => (g.x + x) * set.scaleX * k, py = (y: number) => y * set.scaleY * k
    let path: IntPoint[] = [], x = 0, y = 0
    const to = (nx: number, ny: number) => { x = nx; y = ny; path.push({ X: Math.round(px(x)), Y: Math.round(py(y)) }) }
    const curve = (pts: number[]) => {
      const all = [x, y, ...pts], n = all.length / 2 - 1
      const reach = Math.hypot(px(all[2 * n]) - px(all[0]), py(all[2 * n + 1]) - py(all[1]))
      const steps = Math.min(40, Math.max(6, Math.ceil(Math.sqrt(reach) / 4)))
      for (let i = 1; i <= steps; i++) {
        const t = i / steps, u = 1 - t
        const w = n === 2 ? [u * u, 2 * u * t, t * t] : [u ** 3, 3 * u * u * t, 3 * u * t * t, t ** 3]
        const at = (axis: number) => w.reduce((sum, f, j) => sum + f * all[2 * j + axis], 0)
        path.push({ X: Math.round(px(at(0))), Y: Math.round(py(at(1))) })
      }
      x = all[2 * n]; y = all[2 * n + 1]
    }
    for (const [, cmd, args] of g.d.matchAll(/([MLHVQCZ])([^MLHVQCZ]*)/g)) {
      const v = (args.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number)
      if (cmd === 'Z') { if (path.length > 2) out.push(path); path = [] }
      else if (cmd === 'H') v.forEach((n) => to(n, y))
      else if (cmd === 'V') v.forEach((n) => to(x, n))
      else if (cmd === 'Q') for (let i = 0; i < v.length; i += 4) curve(v.slice(i, i + 4))
      else if (cmd === 'C') for (let i = 0; i < v.length; i += 6) curve(v.slice(i, i + 6))
      else for (let i = 0; i < v.length; i += 2) to(v[i], v[i + 1])
    }
  }
  return Clipper.SimplifyPolygons(out, PolyFillType.pftNonZero)
}

function offset(paths: Paths, by: number): Paths {
  const o = new ClipperOffset(3, FINE / 4000)
  o.AddPaths(paths, JoinType.jtMiter, EndType.etClosedPolygon)
  const out: Paths = []
  o.Execute(out, by)
  return out
}
const filled = (paths: Paths) => paths.filter((p) => Clipper.Orientation(p)) // outer edges only: holes closed up

const made = new Map<string, string>()

/** The outline's path, in the same units and place as the text: x from its left edge, y from its baseline. Null when it has none. */
export function outlinePath(set: SetText, kind: OutlineKind): string | null {
  if (set.edge <= 0) return null
  const key = [kind, set.edge, set.height, set.scaleX, set.scaleY, ...set.glyphs.flatMap((g) => [g.x, g.d])].join()
  const before = made.get(key)
  if (before !== undefined) return before
  const k = FINE / set.height, edge = set.edge * k, line = edge / 2
  const ink = flatten(set, k)
  let shape: Paths
  if (kind === 'gap') {
    // Go out the whole way, then back in by the line: the line can't be thinner anywhere.
    const outer = filled(offset(filled(ink), edge))
    shape = []
    const c = new Clipper()
    c.AddPaths(outer, PolyType.ptSubject, true)
    c.AddPaths(offset(outer, -line), PolyType.ptClip, true)
    c.Execute(ClipType.ctDifference, shape, PolyFillType.pftNonZero, PolyFillType.pftNonZero)
  } else {
    shape = offset(offset(ink, edge + line / 2), -line / 2)
  }
  const n = (v: number) => String(Math.round((v / k) * 10000) / 10000)
  const d = Clipper.CleanPolygons(shape, FINE / 8000).filter((p) => p.length > 2)
    .map((p) => `M${p.map((q) => `${n(q.X)} ${n(q.Y)}`).join('L')}Z`).join('')
  if (made.size > 200) made.clear()
  made.set(key, d)
  return d
}
