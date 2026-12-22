// Builds public/jersey-shirt.bin: the 3D T-shirt behind the jersey preview.
// It is the flat drawing (lib/jersey-art.ts SHIRT) inflated: the seams that are
// sewn shut stay together, the neck, cuffs and hem stay open, and in between the
// depth comes from solving ∇²u = −1, so a sleeve or a chest comes out rounded.
// Seen straight on it IS the flat drawing, so the artwork needs no mapping.
// Run after changing the outline: node scripts/build-jersey-mesh.mjs
import fs from 'node:fs'

const art = fs.readFileSync(new URL('../lib/jersey-art.ts', import.meta.url), 'utf8')
const body = art.match(/`M144 32 \$\{neck\} ([^`]+)`/)[1]
const NECK = { front: art.match(/front: body\('([^']+)'\)/)[1], back: art.match(/back: body\('([^']+)'\)/)[1] }

/** The outline as points; each edge says whether it's sewn shut. */
function outline(side) {
  const t = `${NECK[side]} ${body}`.match(/[A-Z]|-?[\d.]+/g)
  const pts = [], shut = []
  let cur = [144, 32], cmd = '', i = 0, seg = 0
  // Order: neck, right shoulder + sleeve top, cuff, underarm, side, hem, side, underarm, cuff, sleeve top.
  const open = (n) => n === 0 || n === 3 || n === 6 || n === 9
  const add = (f, len, isShut) => { const n = Math.max(2, Math.round(len / 5)); for (let k = 0; k < n; k++) { pts.push(f(k / n)); shut.push(isShut) } }
  const lerp = (a, b, u) => [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u]
  const num = () => [Number(t[i++]), Number(t[i++])]
  while (i < t.length) {
    if (/[A-Z]/.test(t[i])) cmd = t[i++]
    if (cmd === 'Z') { const a = cur; add((u) => lerp(a, [144, 32], u), Math.hypot(a[0] - 144, a[1] - 32), true); break }
    const a = cur
    if (cmd === 'L') { const b = num(); add((u) => lerp(a, b, u), Math.hypot(b[0] - a[0], b[1] - a[1]), !open(seg)); cur = b }
    if (cmd === 'C') {
      const b = num(), c = num(), d = num()
      add((u) => { const v = 1 - u; return [0, 1].map((k) => v ** 3 * a[k] + 3 * v * v * u * b[k] + 3 * v * u * u * c[k] + u ** 3 * d[k]) },
        Math.hypot(d[0] - a[0], d[1] - a[1]) * 1.15, !open(seg)); cur = d
    }
    if (cmd === 'Q') {
      const b = num(), d = num()
      add((u) => { const v = 1 - u; return [0, 1].map((k) => v * v * a[k] + 2 * v * u * b[k] + u * u * d[k]) }, Math.hypot(d[0] - a[0], d[1] - a[1]), !open(seg)); cur = d
    }
    seg++
  }
  return { pts, shut, segs: seg }
}

const inside = (P, x, y) => { let r = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) if ((P[i][1] > y) !== (P[j][1] > y) && x < ((P[j][0] - P[i][0]) * (y - P[i][1])) / (P[j][1] - P[i][1]) + P[i][0]) r = !r; return r }
const edgeDist = (P, x, y) => { let m = 1e9; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const [ax, ay] = P[j], dx = P[i][0] - ax, dy = P[i][1] - ay; const u = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy))); m = Math.min(m, Math.hypot(x - ax - u * dx, y - ay - u * dy)) } return m }

function triangulate(p) {
  const n = p.length, q = [...p, [-9e3, -9e3], [9e3, -9e3], [0, 1.4e4]]
  const circ = (a, b, c) => { const [ax, ay] = q[a], [bx, by] = q[b], [cx, cy] = q[c], d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by)), A = ax * ax + ay * ay, B = bx * bx + by * by, C = cx * cx + cy * cy; const x = (A * (by - cy) + B * (cy - ay) + C * (ay - by)) / d, y = (A * (cx - bx) + B * (ax - cx) + C * (bx - ax)) / d; return { a, b, c, x, y, r: (ax - x) ** 2 + (ay - y) ** 2 } }
  let T = [circ(n, n + 1, n + 2)]
  for (let i = 0; i < n; i++) {
    const bad = [], keep = []
    for (const t of T) ((q[i][0] - t.x) ** 2 + (q[i][1] - t.y) ** 2 < t.r - 1e-7 ? bad : keep).push(t)
    const E = new Map()
    for (const t of bad) for (const [a, b] of [[t.a, t.b], [t.b, t.c], [t.c, t.a]]) { const k = `${b},${a}`; if (E.has(k)) E.delete(k); else E.set(`${a},${b}`, [a, b]) }
    T = keep; for (const [a, b] of E.values()) T.push(circ(a, b, i))
  }
  return T.filter((t) => t.a < n && t.b < n && t.c < n).map((t) => [t.a, t.b, t.c])
}

function panel(side) {
  const o = outline(side), P = o.pts, N = P.length
  // A vertex between a shut and an open edge is sewn too.
  const fixed = P.map((_, i) => o.shut[i] || o.shut[(i + N - 1) % N])
  const pts = P.map((p, i) => [p[0] + Math.sin(i * 12.9) * 1e-4, p[1] + Math.sin(i * 78.2) * 1e-4])
  // Rows close to the edges, where the cloth turns.
  for (const d of [0.5, 1.8, 4.4]) for (let i = 0; i < N; i++) {
    const a = P[i], b = P[(i + 1) % N], l = Math.hypot(b[0] - a[0], b[1] - a[1]), x = (a[0] + b[0]) / 2 - ((b[1] - a[1]) / l) * d, y = (a[1] + b[1]) / 2 + ((b[0] - a[0]) / l) * d
    if (inside(P, x, y) && edgeDist(P, x, y) > d * 0.9) pts.push([x, y])
  }
  const S = 10
  for (let r = 0; r * S * 0.866 < 440; r++) for (let c = 0; c * S < 400; c++) { const x = c * S + (r % 2) * S / 2 + 0.013 * r, y = r * S * 0.866; if (inside(P, x, y) && edgeDist(P, x, y) > 7.5) pts.push([x, y]) }
  let tri = triangulate(pts).filter(([a, b, c]) => inside(P, (pts[a][0] + pts[b][0] + pts[c][0]) / 3, (pts[a][1] + pts[b][1] + pts[c][1]) / 3))
  tri = tri.map(([a, b, c]) => ((pts[b][0] - pts[a][0]) * (pts[c][1] - pts[a][1]) - (pts[b][1] - pts[a][1]) * (pts[c][0] - pts[a][0]) > 0 ? [a, b, c] : [a, c, b]))
  // Finite elements, solved by conjugate gradient.
  const M = pts.length, K = Array.from({ length: M }, () => new Map()), f = new Float64Array(M)
  for (const t of tri) {
    const [a, b, c] = t.map((i) => pts[i]), A = ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2
    const g = [[b[1] - c[1], c[0] - b[0]], [c[1] - a[1], a[0] - c[0]], [a[1] - b[1], b[0] - a[0]]]
    for (let i = 0; i < 3; i++) { f[t[i]] += A / 3; for (let j = 0; j < 3; j++) K[t[i]].set(t[j], (K[t[i]].get(t[j]) ?? 0) + (g[i][0] * g[j][0] + g[i][1] * g[j][1]) / (4 * A)) }
  }
  const free = (i) => i >= N || !fixed[i]
  const mul = (v) => { const r = new Float64Array(M); for (let i = 0; i < M; i++) if (free(i)) for (const [j, k] of K[i]) if (free(j)) r[i] += k * v[j]; return r }
  const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0)
  const u = new Float64Array(M); let r = f.map((v, i) => (free(i) ? v : 0)), d = r.slice(), rr = dot(r, r)
  for (let k = 0; k < 3000 && rr > 1e-8; k++) { const q = mul(d), al = rr / dot(d, q); for (let i = 0; i < M; i++) { u[i] += al * d[i]; r[i] -= al * q[i] } const n = dot(r, r); d = d.map((v, i) => r[i] + (n / rr) * v); rr = n }
  const step = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t) }
  const pos = pts.map(([x, y], i) => {
    const arm = step(95, 135, Math.abs(x - 200)) // sleeves are rounder than a chest
    let z = Math.sqrt(2 * Math.max(0, u[i])) * (0.6 + 0.35 * arm)
    const drape = step(230, 412, y) * Math.min(1, z / 25)
    z += drape * (3.2 * Math.sin(x / 15 + (side === 'back' ? 1.7 : 0)) + 1.6 * Math.sin(x / 7.3 + 2))
    if (side === 'front') z += 5 * Math.exp(-(((y - 165) / 60) ** 2)) * Math.min(1, z / 40)
    // Sleeves hang a little forward, as arms do.
    return [x, y, (side === 'front' ? z : -z) + arm * 6]
  })
  if (side === 'back') tri = tri.map(([a, b, c]) => [a, c, b])
  return { pos, tri, N, shut: o.shut, fixed }
}

const verts = [], norms = [], sides = [], index = []
const panels = { front: panel('front'), back: panel('back') }
// Normals run on across the sewn seams, so the edge looks round, not creased.
const shared = new Map(), key = (p) => `${Math.round(p[0] * 20)},${Math.round(p[1] * 20)},${Math.round(p[2] * 20)}`
for (const p of Object.values(panels)) {
  p.n = p.pos.map(() => [0, 0, 0])
  for (const [a, b, c] of p.tri) {
    const [A, B, C] = [p.pos[a], p.pos[b], p.pos[c]], U = B.map((v, k) => v - A[k]), V = C.map((v, k) => v - A[k])
    const n = [U[1] * V[2] - U[2] * V[1], U[2] * V[0] - U[0] * V[2], U[0] * V[1] - U[1] * V[0]]
    for (const i of [a, b, c]) for (let k = 0; k < 3; k++) p.n[i][k] += n[k]
  }
  for (let i = 0; i < p.N; i++) if (p.fixed[i]) { const k = key(p.pos[i]), s = shared.get(k) ?? [0, 0, 0]; shared.set(k, s.map((v, j) => v + p.n[i][j])) }
}
for (const [name, p] of Object.entries(panels)) {
  const base = verts.length, side = name === 'front' ? 0 : 1
  p.pos.forEach((v, i) => {
    let n = i < p.N && p.fixed[i] ? shared.get(key(v)) : p.n[i]; const l = Math.hypot(...n) || 1
    n = n.map((x) => x / l); verts.push(v); norms.push(n); sides.push(side); p.n[i] = n
  })
  for (const t of p.tri) index.push(...t.map((i) => i + base))
  // The open edges are folded in, so the cloth has a thickness.
  for (let i = 0; i < p.N; i++) if (!p.shut[i]) {
    const j = (i + 1) % p.N, at = verts.length
    for (const q of [i, j]) for (const depth of [0, 2.4]) { verts.push(p.pos[q].map((x, k) => x - p.n[q][k] * depth)); norms.push(p.n[q]); sides.push(side) }
    index.push(at, at + 1, at + 2, at + 2, at + 1, at + 3)
  }
}
const V = verts.length, I = index.length
const buf = Buffer.alloc(8 + V * 10 + I * 2); buf.writeUInt32LE(V, 0); buf.writeUInt32LE(I, 4)
let at = 8
// Per vertex: position ×50, normal ×127, side.
verts.forEach((v, i) => { for (const x of v) { buf.writeInt16LE(Math.round(x * 50), at); at += 2 } for (const x of norms[i]) buf.writeInt8(Math.round(x * 127), at++); buf.writeUInt8(sides[i], at++) })
for (const i of index) { buf.writeUInt16LE(i, at); at += 2 }
fs.writeFileSync(new URL('../public/jersey-shirt.bin', import.meta.url), buf)
const zs = verts.map((v) => v[2])
console.log({ vertices: V, triangles: I / 3, bytes: buf.length, zMin: Math.min(...zs).toFixed(1), zMax: Math.max(...zs).toFixed(1), segs: outline('front').segs, nan: verts.flat().some(Number.isNaN) })
