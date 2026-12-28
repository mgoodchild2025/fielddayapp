/** The few parts of clipper-lib (polygon offsetting, Boost licence) that lib/jersey-outline.ts uses. */
declare module 'clipper-lib' {
  export interface IntPoint { X: number; Y: number }
  export type Paths = IntPoint[][]
  export const JoinType: { jtMiter: number }
  export const EndType: { etClosedPolygon: number }
  export const PolyFillType: { pftNonZero: number }
  export const ClipType: { ctDifference: number; ctIntersection: number }
  export const PolyType: { ptSubject: number; ptClip: number }
  export class ClipperOffset {
    constructor(miterLimit?: number, arcTolerance?: number)
    AddPaths(paths: Paths, join: number, end: number): void
    Execute(solution: Paths, delta: number): void
  }
  export class Clipper {
    AddPaths(paths: Paths, type: number, closed: boolean): boolean
    Execute(clip: number, solution: Paths, subjectFill: number, clipFill: number): boolean
    static SimplifyPolygons(paths: Paths, fill: number): Paths
    static CleanPolygons(paths: Paths, distance: number): Paths
    static Orientation(path: IntPoint[]): boolean
  }
}
