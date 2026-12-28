/** Server only (about 360 KB of outlines): browsers fetch one style at a time from /api/jerseys/lettering/<id>. */
import angular from './angular.json'
import chunky from './chunky.json'
import slab from './slab.json'
import slanted from './slanted.json'
import stencil from './stencil.json'
import tall from './tall.json'
import varsity from './varsity.json'
import type { Lettering, LetteringId } from '@/lib/jersey-lettering'

export const JERSEY_FONTS = { varsity, tall, slab, angular, slanted, chunky, stencil } as unknown as Record<LetteringId, Lettering>
