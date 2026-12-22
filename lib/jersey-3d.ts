/**
 * The 3D shirt, drawn with WebGL directly: one mesh and two pictures don't need
 * three.js, which the build would ship to everyone who opens the page. The mesh
 * (public/jersey-shirt.bin, scripts/build-jersey-mesh.mjs) is the flat drawing
 * inflated, so a side's artwork goes on by its own x and y. Browser only.
 */
import { SHIRT_H, SHIRT_W } from '@/lib/jersey-art'

const VERT = `#version 300 es
in vec3 aPos; in vec4 aN;
uniform mat4 uMvp; uniform mat3 uRot;
out vec3 vN; out vec3 vP; out vec2 vUv; flat out float vBack;
void main() {
  vec3 n = aN.xyz / 127.0, p = aPos / 50.0;
  vP = p; vN = uRot * vec3(n.x, -n.y, n.z);
  vUv = vec2(p.x / ${SHIRT_W}.0, p.y / ${SHIRT_H}.0); vBack = aN.w;
  gl_Position = uMvp * vec4(p.x - 200.0, 222.0 - p.y, p.z, 1.0);
}`
const FRAG = `#version 300 es
precision highp float;
in vec3 vN; in vec3 vP; in vec2 vUv; flat in float vBack;
uniform sampler2D uFront, uBack; uniform vec3 uCloth; uniform mat3 uRot;
out vec4 o;
float h2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h2(i), h2(i + vec2(1, 0)), f.x), mix(h2(i + vec2(0, 1)), h2(i + vec2(1, 1)), f.x), f.y); }
// How high the cloth stands: creases running down from the underarms, soft rumples, drape at the hem.
float folds(vec2 p) {
  p.x += vBack * 53.0; float ax = abs(p.x - 200.0 - vBack * 53.0);
  float arm = exp(-pow((ax - 88.0) / 34.0, 2.0)) * exp(-pow((p.y - 165.0) / 48.0, 2.0));
  float h = arm * 2.6 * sin((ax * 0.55 + p.y) * 0.21 + 2.0 * noise(p * 0.02));
  h += 3.2 * noise(vec2(p.x * 0.022, p.y * 0.011) + 3.0) + 1.3 * noise(vec2(p.x * 0.06, p.y * 0.022));
  h += smoothstep(260.0, 410.0, p.y) * 2.2 * noise(vec2(p.x * 0.05 + 9.0, p.y * 0.006));
  return h;
}
void main() {
  vec3 n = normalize(vN);
  bool inside = !gl_FrontFacing;
  vec2 p = vP.xy;
  float e = 1.5, c = folds(p);
  vec3 bump = uRot * vec3(folds(p + vec2(e, 0)) - c, -(folds(p + vec2(0, e)) - c), 0.0) / e;
  if (inside) n = -n; else n = normalize(n - bump * 1.15);
  // The back was drawn as seen from behind.
  vec3 col = vBack > 0.5 ? texture(uBack, vec2(1.0 - vUv.x, vUv.y)).rgb : texture(uFront, vUv).rgb;
  if (inside) col = uCloth;
  col = pow(col, vec3(2.2));
  float key = max(0.0, (dot(n, normalize(vec3(-0.45, 0.65, 0.8))) + 0.25) / 1.25);
  float fill = max(0.0, dot(n, normalize(vec3(0.8, 0.1, 0.55))));
  float sky = 0.5 + 0.5 * n.y;
  vec3 light = vec3(1.0, 0.98, 0.95) * key * 0.76 + vec3(0.86, 0.92, 1.0) * (fill * 0.2 + mix(0.13, 0.3, sky));
  // Cloth catches light at its edges; it's what separates a black shirt from a hole.
  float rim = pow(1.0 - max(0.0, n.z), 3.0) * (0.35 + 0.65 * sky);
  float weave = 1.0 + 0.035 * (noise(p * 2.6) - 0.5);
  vec3 lit = col * light * weave + rim * vec3(0.055);
  if (inside) lit *= 0.42;
  o = vec4(pow(lit, vec3(1.0 / 2.2)), 1.0);
}`

export interface ShirtView {
  /** New artwork: each side painted on a canvas, 400 × 440 units. */
  setArt(front: TexImageSource, back: TexImageSource, clothHex: string): void
  /** Turn (radians, 0 = the front) and tilt, then draw. */
  draw(yaw: number, tilt: number): void
  destroy(): void
}

let meshBytes: Promise<ArrayBuffer> | null = null
/** One download per visit; a failed one can be tried again. */
function loadMesh(): Promise<ArrayBuffer> {
  meshBytes ??= fetch('/jersey-shirt.bin').then((r) => {
    if (!r.ok) throw new Error(`shirt ${r.status}`)
    return r.arrayBuffer()
  }).catch((e) => { meshBytes = null; throw e })
  return meshBytes
}

export async function createShirtView(canvas: HTMLCanvasElement): Promise<ShirtView> {
  const buf = await loadMesh()
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: true, premultipliedAlpha: true })
  if (!gl) throw new Error('no WebGL')
  const [V, I] = new Uint32Array(buf, 0, 2)

  const prog = gl.createProgram()!
  for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]] as const) {
    const s = gl.createShader(type)!
    gl.shaderSource(s, src)
    gl.compileShader(s)
    gl.attachShader(prog, s)
  }
  gl.linkProgram(prog)
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) ?? 'shader')
  gl.useProgram(prog)
  gl.bindVertexArray(gl.createVertexArray())
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, new Uint8Array(buf, 8, V * 10), gl.STATIC_DRAW)
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint8Array(buf, 8 + V * 10, I * 2), gl.STATIC_DRAW)
  // Per vertex: position ×50 (3 shorts), then normal ×127 and which side (4 bytes).
  const pos = gl.getAttribLocation(prog, 'aPos'), norm = gl.getAttribLocation(prog, 'aN')
  gl.enableVertexAttribArray(pos)
  gl.enableVertexAttribArray(norm)
  gl.vertexAttribPointer(norm, 4, gl.BYTE, false, 10, 6)
  gl.vertexAttribPointer(pos, 3, gl.SHORT, false, 10, 0)
  const at = (name: string) => gl.getUniformLocation(prog, name)
  const uMvp = at('uMvp'), uRot = at('uRot'), uCloth = at('uCloth')
  gl.uniform1i(at('uFront'), 0)
  gl.uniform1i(at('uBack'), 1)
  const aniso = gl.getExtension('EXT_texture_filter_anisotropic')
  const textures = [0, 1].map((unit) => {
    const t = gl.createTexture()
    gl.activeTexture(gl.TEXTURE0 + unit)
    gl.bindTexture(gl.TEXTURE_2D, t)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8)
    return t
  })
  // The drawing's y runs down the page, which turns the triangles round.
  gl.frontFace(gl.CW)
  gl.enable(gl.DEPTH_TEST)
  gl.clearColor(0, 0, 0, 0)

  return {
    setArt(front, back, clothHex) {
      ;[front, back].forEach((src, unit) => {
        gl.activeTexture(gl.TEXTURE0 + unit)
        gl.bindTexture(gl.TEXTURE_2D, textures[unit])
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src)
        gl.generateMipmap(gl.TEXTURE_2D)
      })
      const c = parseInt(clothHex.slice(1), 16)
      gl.uniform3f(uCloth, (c >> 16) / 255, ((c >> 8) & 255) / 255, (c & 255) / 255)
    },
    draw(yaw, tilt) {
      const ratio = Math.min(2, window.devicePixelRatio || 1)
      const w = Math.round(canvas.clientWidth * ratio), h = Math.round(canvas.clientHeight * ratio)
      if (!w || !h) return
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h }
      gl.viewport(0, 0, w, h)
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
      const cy = Math.cos(yaw), sy = Math.sin(yaw), cx = Math.cos(tilt), sx = Math.sin(tilt)
      // Tilt after turn, by columns.
      const r = [cy, sx * sy, -cx * sy, 0, cx, sx, sy, -sx * cy, cx * cy]
      gl.uniformMatrix3fv(uRot, false, r)
      // Far enough back that straight on it reads like the flat drawing.
      const far = 1500, f = far / 218, aspect = w / h, near = 900, end = 2100
      const a = (end + near) / (near - end), b = (2 * end * near) / (near - end)
      const m = new Float32Array(16)
      for (let col = 0; col < 3; col++) {
        const [x, y, z] = [r[col * 3], r[col * 3 + 1], r[col * 3 + 2]]
        m[col * 4] = (x * f) / aspect; m[col * 4 + 1] = y * f; m[col * 4 + 2] = z * a; m[col * 4 + 3] = -z
      }
      m[14] = -far * a + b
      m[15] = far
      gl.uniformMatrix4fv(uMvp, false, m)
      gl.drawElements(gl.TRIANGLES, I, gl.UNSIGNED_SHORT, 0)
    },
    // Browsers allow only a handful of live contexts: hand this one back.
    destroy() { gl.getExtension('WEBGL_lose_context')?.loseContext() },
  }
}
