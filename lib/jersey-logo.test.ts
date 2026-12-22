import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { processLogo, safeFileName } from './jersey-logo'

const image = (alpha: number) => sharp({ create: { width: 300, height: 200, channels: 4, background: { r: 200, g: 0, b: 0, alpha } } })

describe('processLogo', () => {
  it('reads a transparent PNG and makes a preview', async () => {
    const r = await processLogo(await image(0.5).png().toBuffer())
    expect(r).toMatchObject({ type: 'png', width: 300, height: 200, hasBackground: false })
    expect(r!.preview!.length).toBeGreaterThan(0)
  })
  it('notices a solid background', async () => {
    expect(await processLogo(await image(1).jpeg().toBuffer())).toMatchObject({ type: 'jpeg', hasBackground: true })
  })
  it('draws an SVG large enough to look sharp', async () => {
    const r = await processLogo(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><circle cx="10" cy="10" r="8" fill="red"/></svg>'))
    expect(r).toMatchObject({ type: 'svg', hasBackground: false })
    expect((await sharp(r!.preview!).metadata()).width).toBe(1000)
  })
  it('keeps a PDF without a preview', async () => {
    expect(await processLogo(Buffer.from('%PDF-1.7 …'))).toEqual({ type: 'pdf', width: null, height: null, hasBackground: null, preview: null })
  })
  it('refuses anything else', async () => {
    expect(await processLogo(Buffer.from('<html><script>alert(1)</script></html>'))).toBeNull()
    expect(await processLogo(await image(1).gif().toBuffer())).toBeNull()
  })
})

describe('safeFileName', () => {
  it('drops anything that could leave the header or folder', () => {
    expect(safeFileName('../../a"b\r\n.png')).not.toMatch(/["\r\n/]|\.\./)
    expect(safeFileName('🏐')).toBe('file')
  })
})
