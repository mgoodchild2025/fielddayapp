import { readdirSync, readFileSync } from 'fs'
import { join } from 'path'
import { describe, expect, it } from 'vitest'

/** Surfaces that are dark, or sized for paper, a TV or a fixed card. */
const OTHER_SURFACES = /components\/(print|display|scoreboard|marketing|bios|platform)\/|components\/legal\/(unpublish-button|version-content-viewer|legal-editor)|\(platform\)\/super|\/display\/\[screen\]|app\/scoreboard|-image\.tsx/

const files = ['app', 'components']
  .flatMap((root) => (readdirSync(root, { recursive: true }) as string[]).map((f) => join(root, f)))
  .filter((f) => f.endsWith('.tsx') && !OTHER_SURFACES.test(f))

const lines = files.flatMap((f) => readFileSync(f, 'utf8').split('\n').map((text, i) => ({ at: `${f}:${i + 1}`, text })))
const offenders = (bad: RegExp, fine: RegExp) =>
  lines.filter((l) => bad.test(l.text) && !fine.test(l.text)).map((l) => `${l.at} ${l.text.trim().slice(0, 120)}`)

describe('text people can read', () => {
  it('grey text is gray-500 or darker on light surfaces (gray-400 is for icons)', () => {
    expect(offenders(/[^:\w-]text-gray-400(?![\w/])/, /\b[wh]-[\d.]+|size-|InlineIcon|colour: |hover:text-white/)).toEqual([])
  })
  it('nothing is smaller than text-xs outside count bubbles and calendar cells', () => {
    expect(offenders(/text-\[(8|9|10)px\]/, /rounded-full|h-4|h-5|calendar|leading-(none|snug|tight)|opacity-0|sm:text-|place-items-center/)).toEqual([])
  })
})
