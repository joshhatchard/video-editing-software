/**
 * A recording stand-in for CanvasRenderingContext2D, for unit tests (Node has no canvas). It tracks the state
 * the compositor uses (alpha, filter, composite op, fill style, font, 2D transform, save/restore) and logs each
 * draw call with a snapshot of that state, so tests can assert where and how things were drawn.
 * `measureText` is approximate: each character is 0.5 × the font's pixel size wide.
 */
type Matrix = [number, number, number, number, number, number]

interface State {
  globalAlpha: number
  filter: string
  globalCompositeOperation: string
  fillStyle: unknown
  strokeStyle: string
  font: string
  lineWidth: number
  shadowColor: string
  shadowBlur: number
  shadowOffsetX: number
  shadowOffsetY: number
  textAlign: string
  textBaseline: string
  lineJoin: string
  m: Matrix
}

export interface DrawOp {
  op: string
  args: unknown[]
  alpha: number
  filter: string
  composite: string
  fillStyle: unknown
  strokeStyle: string
  font: string
  lineWidth: number
  shadowBlur: number
  /** Current transform [a, b, c, d, e, f]. */
  m: Matrix
}

const ID: Matrix = [1, 0, 0, 1, 0, 0]
const mul = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
]

export class FakeContext {
  ops: DrawOp[] = []
  private s: State = {
    globalAlpha: 1,
    filter: 'none',
    globalCompositeOperation: 'source-over',
    fillStyle: '#000000',
    strokeStyle: '#000000',
    font: '10px sans-serif',
    lineWidth: 1,
    shadowColor: 'rgba(0,0,0,0)',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    textAlign: 'start',
    textBaseline: 'alphabetic',
    lineJoin: 'miter',
    m: [...ID],
  }
  private stack: State[] = []
  readonly canvas: { width: number; height: number; label: string }

  constructor(width = 1080, height = 1920, label = 'main') {
    this.canvas = { width, height, label }
  }

  /** Typed as the real thing so it can be passed straight to drawFrame. */
  get asContext(): CanvasRenderingContext2D {
    return this as unknown as CanvasRenderingContext2D
  }

  private log(op: string, args: unknown[]) {
    const s = this.s
    this.ops.push({
      op,
      args,
      alpha: s.globalAlpha,
      filter: s.filter,
      composite: s.globalCompositeOperation,
      fillStyle: s.fillStyle,
      strokeStyle: s.strokeStyle,
      font: s.font,
      lineWidth: s.lineWidth,
      shadowBlur: s.shadowBlur,
      m: [...s.m],
    })
  }

  /** Draw calls of one kind. */
  calls(op: string): DrawOp[] {
    return this.ops.filter((o) => o.op === op)
  }

  get depth(): number {
    return this.stack.length
  }

  // --- state -------------------------------------------------------------
  save() {
    this.stack.push({ ...this.s, m: [...this.s.m] })
  }
  restore() {
    const s = this.stack.pop()
    if (s) this.s = s
  }
  translate(x: number, y: number) {
    this.s.m = mul(this.s.m, [1, 0, 0, 1, x, y])
  }
  scale(x: number, y: number) {
    this.s.m = mul(this.s.m, [x, 0, 0, y, 0, 0])
  }
  rotate(a: number) {
    const c = Math.cos(a)
    const s = Math.sin(a)
    this.s.m = mul(this.s.m, [c, s, -s, c, 0, 0])
  }
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number) {
    this.s.m = [a, b, c, d, e, f]
  }
  getTransform() {
    const [a, b, c, d, e, f] = this.s.m
    return { a, b, c, d, e, f }
  }

  // --- drawing -----------------------------------------------------------
  drawImage(...args: unknown[]) {
    this.log('drawImage', args)
  }
  fillRect(...args: number[]) {
    this.log('fillRect', args)
  }
  clearRect(...args: number[]) {
    this.log('clearRect', args)
  }
  fillText(...args: unknown[]) {
    this.log('fillText', args)
  }
  strokeText(...args: unknown[]) {
    this.log('strokeText', args)
  }
  beginPath() {}
  closePath() {}
  moveTo() {}
  lineTo() {}
  arcTo() {}
  arc() {}
  rect(...args: number[]) {
    this.log('rect', args)
  }
  clip() {
    this.log('clip', [])
  }
  createLinearGradient(...args: number[]) {
    const stops: [number, string][] = []
    return { kind: 'linear', args, stops, addColorStop: (o: number, c: string) => stops.push([o, c]) }
  }
  createRadialGradient(...args: number[]) {
    const stops: [number, string][] = []
    return { kind: 'radial', args, stops, addColorStop: (o: number, c: string) => stops.push([o, c]) }
  }
  fill() {
    this.log('fill', [])
  }
  stroke() {
    this.log('stroke', [])
  }
  measureText(text: string) {
    const px = Number(/([\d.]+)px/.exec(this.s.font)?.[1] ?? 10)
    return { width: text.length * px * 0.5 }
  }
}

// Expose canvas state properties as accessors backed by the current state.
for (const key of [
  'globalAlpha',
  'filter',
  'globalCompositeOperation',
  'fillStyle',
  'strokeStyle',
  'font',
  'lineWidth',
  'shadowColor',
  'shadowBlur',
  'shadowOffsetX',
  'shadowOffsetY',
  'textAlign',
  'textBaseline',
  'lineJoin',
] as const) {
  Object.defineProperty(FakeContext.prototype, key, {
    get(this: { s: State }) {
      return this.s[key]
    },
    set(this: { s: State }, v: never) {
      ;(this.s as unknown as Record<string, unknown>)[key] = v
    },
  })
}

/** A drawable with a known size, as a decoded frame would be. */
export const fakeImage = (width = 1080, height = 1920, label = 'frame'): CanvasImageSource =>
  ({ width, height, label }) as unknown as CanvasImageSource

/** Applies a transform to a point (to check where something lands on the frame). */
export const apply = (m: Matrix, x: number, y: number): [number, number] => [
  m[0] * x + m[2] * y + m[4],
  m[1] * x + m[3] * y + m[5],
]
