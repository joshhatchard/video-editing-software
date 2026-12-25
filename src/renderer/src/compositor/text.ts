import type { TextAnimation, TextStyle } from '@shared/schema'
import type { DrawContext, TextRenderer } from './types'
import { clamp, easeOutBack, easeOutBounce, easeOutCubic, easeOutQuad, lerp } from './math'

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------

export interface WordBox {
  text: string
  /** Index of the word in the input (captions use it to highlight the spoken word). */
  index: number
  /** Left edge, relative to the block centre. */
  x: number
  width: number
}

export interface TextLine {
  words: WordBox[]
  /** Vertical centre of the line, relative to the block centre. */
  y: number
  /** Left edge of the line and its width (words plus spaces). */
  x: number
  width: number
}

export interface TextLayout {
  lines: TextLine[]
  width: number
  height: number
  fontPx: number
  lineHeightPx: number
}

/** CSS font shorthand for a style at a pixel size, with system fallbacks. */
export const fontString = (style: TextStyle, fontPx: number): string =>
  `${style.fontWeight} ${fontPx.toFixed(2)}px "${style.fontFamily}", system-ui, -apple-system, "Segoe UI", sans-serif`

/** Splits text into paragraphs (on newlines) of words (on whitespace). */
export function tokenize(text: string, uppercase: boolean): string[][] {
  const t = uppercase ? text.toUpperCase() : text
  return t.split(/\r?\n/).map((p) => p.split(/\s+/).filter(Boolean))
}

/**
 * Greedy word wrap to `style.maxWidth` of the frame. Font size is `style.fontSize` × frame height, so a style
 * looks the same at any resolution. A single word wider than the limit gets its own line (it isn't broken).
 * Positions are relative to the block centre; the caller translates to the text's anchor.
 */
export function layoutText(
  ctx: CanvasRenderingContext2D,
  paragraphs: string[][],
  style: TextStyle,
  frameW: number,
  frameH: number,
): TextLayout {
  const fontPx = style.fontSize * frameH
  const lineHeightPx = fontPx * style.lineHeight
  ctx.font = fontString(style, fontPx)
  const maxW = style.maxWidth * frameW
  const space = ctx.measureText(' ').width

  type Raw = { words: { text: string; index: number; width: number }[]; width: number }
  const raw: Raw[] = []
  let index = 0
  for (const para of paragraphs) {
    let line: Raw = { words: [], width: 0 }
    for (const text of para) {
      const width = ctx.measureText(text).width
      const next = line.words.length ? line.width + space + width : width
      if (line.words.length && next > maxW) {
        raw.push(line)
        line = { words: [], width: 0 }
      }
      line.width = line.words.length ? line.width + space + width : width
      line.words.push({ text, index: index++, width })
    }
    raw.push(line)
  }
  while (raw.length > 1 && raw[raw.length - 1]!.words.length === 0) raw.pop()

  const blockW = Math.max(0, ...raw.map((l) => l.width))
  const blockH = raw.length * lineHeightPx
  const lines: TextLine[] = raw.map((l, i) => {
    const x =
      style.align === 'left' ? -blockW / 2 : style.align === 'right' ? blockW / 2 - l.width : -l.width / 2
    let cursor = x
    const words: WordBox[] = l.words.map((w) => {
      const box = { text: w.text, index: w.index, x: cursor, width: w.width }
      cursor += w.width + space
      return box
    })
    return { words, y: -blockH / 2 + (i + 0.5) * lineHeightPx, x, width: l.width }
  })
  return { lines, width: blockW, height: blockH, fontPx, lineHeightPx }
}

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------

export interface DrawTextOptions {
  /** Colour per word index (captions highlight). Defaults to the style colour. */
  colorFor?: (index: number) => string
  /** Scale per word index, about the word's centre. */
  scaleFor?: (index: number) => number
  /** Typewriter: draw only this many characters (spaces between words don't count). */
  visibleChars?: number
  /**
   * Karaoke fill: each word is drawn at `baseAlpha`, then the first `progressFor(index)` (0..1) of it is drawn
   * again in `color` at full opacity, sweeping left to right.
   */
  fill?: { progressFor: (index: number) => number; color: string; baseAlpha: number }
}

function roundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2))
  ctx.beginPath()
  ctx.moveTo(x + rr, y)
  ctx.arcTo(x + w, y, x + w, y + h, rr)
  ctx.arcTo(x + w, y + h, x, y + h, rr)
  ctx.arcTo(x, y + h, x, y, rr)
  ctx.arcTo(x, y, x + w, y, rr)
  ctx.closePath()
}

/**
 * Draws a laid-out block centred on the current origin. Style notes: `strokeWidth` is a fraction of the font
 * size (0.08 = an outline 8% of the letter height); `backgroundPadding`/`backgroundRadius` are fractions of the
 * frame height; the background is a rounded box behind each line (the white "headline bar" look).
 */
export function drawTextLayout(
  ctx: CanvasRenderingContext2D,
  layout: TextLayout,
  style: TextStyle,
  frameH: number,
  opts: DrawTextOptions = {},
): void {
  const { fontPx, lineHeightPx } = layout
  ctx.save()
  ctx.font = fontString(style, fontPx)
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'

  if (style.backgroundColor) {
    const pad = style.backgroundPadding * frameH
    const radius = style.backgroundRadius * frameH
    ctx.fillStyle = style.backgroundColor
    for (const line of layout.lines) {
      if (!line.words.length) continue
      const h = lineHeightPx + pad * 1.2
      roundedRect(ctx, line.x - pad, line.y - h / 2, line.width + pad * 2, h, radius)
      ctx.fill()
    }
  }

  const stroke = style.strokeColor && style.strokeWidth > 0 ? style.strokeWidth * fontPx * 2 : 0
  const shadow = style.shadow && !style.backgroundColor
  let budget = opts.visibleChars ?? Number.POSITIVE_INFINITY

  for (const line of layout.lines) {
    for (const w of line.words) {
      if (budget <= 0) break
      const text = budget >= w.text.length ? w.text : w.text.slice(0, Math.floor(budget))
      budget -= w.text.length
      const scale = opts.scaleFor?.(w.index) ?? 1
      ctx.save()
      if (scale !== 1) {
        const cx = w.x + w.width / 2
        ctx.translate(cx, line.y)
        ctx.scale(scale, scale)
        ctx.translate(-cx, -line.y)
      }
      const setShadow = (on: boolean) => {
        ctx.shadowColor = on ? 'rgba(0,0,0,0.55)' : 'rgba(0,0,0,0)'
        ctx.shadowBlur = on ? fontPx * 0.12 : 0
        ctx.shadowOffsetX = 0
        ctx.shadowOffsetY = on ? fontPx * 0.04 : 0
      }
      const progress = opts.fill ? clamp(opts.fill.progressFor(w.index)) : 0
      const base = opts.fill && progress >= 1 ? opts.fill.color : (opts.colorFor?.(w.index) ?? style.color)
      if (opts.fill && progress < 1) ctx.globalAlpha *= opts.fill.baseAlpha
      if (stroke) {
        setShadow(shadow)
        ctx.lineJoin = 'round'
        ctx.lineWidth = stroke
        ctx.strokeStyle = style.strokeColor!
        ctx.strokeText(text, w.x, line.y)
        setShadow(false)
      } else setShadow(shadow)
      ctx.fillStyle = base
      ctx.fillText(text, w.x, line.y)
      if (opts.fill && progress > 0 && progress < 1) {
        ctx.globalAlpha /= opts.fill.baseAlpha || 1
        setShadow(false)
        ctx.beginPath()
        ctx.rect(w.x, line.y - lineHeightPx, w.width * progress, lineHeightPx * 2)
        ctx.clip()
        ctx.fillStyle = opts.fill.color
        ctx.fillText(text, w.x, line.y)
      }
      ctx.restore()
    }
  }
  ctx.restore()
}

// ---------------------------------------------------------------------------
// Animation
// ---------------------------------------------------------------------------

export interface TextAnimState {
  alpha: number
  scale: number
  /** Vertical offset as a fraction of frame height (positive = down). */
  dy: number
  /** Characters to show (typewriter), or Infinity for all. */
  chars: number
  /** Extra rotation in radians (emojiPop tilt). */
  rotate: number
  /** Karaoke sweep progress 0..1 across the text, or null when not karaoke. */
  fill: number | null
}

/** Length of an in/out animation for a clip of `duration` seconds. */
export const animDuration = (duration: number): number => Math.min(0.35, duration / 3)
const typewriterDuration = (duration: number, chars: number): number =>
  Math.min(duration * 0.5, Math.max(0.3, chars * 0.035))

/**
 * Animation state at `localTime` seconds into a clip. Pure: depends only on its inputs, so preview and export
 * agree. `pop` overshoots slightly, `slideUp` rises 4% of the frame height, `typewriter` reveals characters.
 */
export function textAnimState(
  animIn: TextAnimation,
  animOut: TextAnimation,
  localTime: number,
  duration: number,
  totalChars: number,
): TextAnimState {
  const s: TextAnimState = {
    alpha: 1,
    scale: 1,
    dy: 0,
    chars: Number.POSITIVE_INFINITY,
    rotate: 0,
    fill: null,
  }
  const d = animDuration(duration)
  const apply = (anim: TextAnimation, t: number, out: boolean) => {
    switch (anim) {
      case 'none':
        return
      case 'pop':
        s.scale *= out ? lerp(0.6, 1, easeOutCubic(t)) : lerp(0.5, 1, easeOutBack(t))
        s.alpha *= clamp(t * (out ? 1 : 3))
        return
      case 'fade':
        s.alpha *= easeOutQuad(t)
        return
      case 'slideUp':
        s.dy += (out ? -1 : 1) * (1 - easeOutCubic(t)) * 0.04
        s.alpha *= easeOutQuad(t)
        return
      case 'bounce':
        if (out) {
          s.dy -= (1 - easeOutCubic(t)) * 0.05
          s.alpha *= t
        } else {
          s.dy -= (1 - easeOutBounce(t)) * 0.08
          s.alpha *= clamp(t * 4)
        }
        return
      case 'karaoke':
        // The sweep runs across most of the clip; going out it just fades.
        if (out) s.alpha *= easeOutQuad(t)
        else s.fill = clamp(localTime / Math.max(duration * 0.85, 1e-3))
        return
      case 'emojiPop':
        s.scale *= out ? lerp(0.2, 1, easeOutCubic(t)) : lerp(0.2, 1, easeOutBack(t, 3.2))
        s.rotate += (out ? 1 - t : -(1 - easeOutCubic(t))) * 0.35
        s.alpha *= clamp(t * 4)
        return
      case 'typewriter': {
        const td = typewriterDuration(duration, totalChars)
        const tt = clamp((out ? duration - localTime : localTime) / td)
        s.chars = Math.min(s.chars, Math.floor(tt * totalChars + 1e-6))
        return
      }
    }
  }
  apply(animIn, clamp(localTime / d), false)
  apply(animOut, clamp((duration - localTime) / d), true)
  return s
}

/** Paints a text clip (including the headline, which is a text clip with role 'headline'). */
export const renderText: TextRenderer = (dc, clip, localTime) => {
  const paragraphs = tokenize(clip.text, clip.style.uppercase)
  const totalChars = paragraphs.reduce((n, p) => n + p.reduce((m, w) => m + w.length, 0), 0)
  if (!totalChars) return
  const anim = textAnimState(clip.animationIn, clip.animationOut, localTime, clip.duration, totalChars)
  if (anim.alpha <= 0 || anim.chars <= 0) return
  drawTextBlock(
    dc,
    paragraphs,
    clip.style,
    clip.transform,
    anim,
    karaokeSweep(paragraphs, anim.fill, clip.style.color),
  )
}

/** Karaoke on a text clip: the text sits at 35% opacity and fills to full, character by character. */
function karaokeSweep(paragraphs: string[][], fill: number | null, color: string): DrawTextOptions {
  if (fill === null) return {}
  const words = paragraphs.flat()
  const total = words.reduce((n, w) => n + w.length, 0)
  const before: number[] = []
  let acc = 0
  for (const w of words) {
    before.push(acc)
    acc += w.length
  }
  const done = fill * total
  return {
    fill: {
      color,
      baseAlpha: 0.35,
      progressFor: (i) => clamp((done - (before[i] ?? 0)) / Math.max(words[i]?.length ?? 1, 1)),
    },
  }
}

/** Lay out and draw a text block at a transform with an animation state applied. Shared by text clips and captions. */
export function drawTextBlock(
  dc: DrawContext,
  paragraphs: string[][],
  style: TextStyle,
  tf: { x: number; y: number; scale: number; rotation: number; opacity: number },
  anim: TextAnimState,
  opts: Omit<DrawTextOptions, 'visibleChars'> = {},
): void {
  const { ctx, width, height } = dc
  const layout = layoutText(ctx, paragraphs, style, width, height)
  ctx.save()
  ctx.globalAlpha *= tf.opacity * clamp(anim.alpha)
  ctx.translate(tf.x * width, (tf.y + anim.dy) * height)
  const rot = (tf.rotation * Math.PI) / 180 + anim.rotate
  if (rot) ctx.rotate(rot)
  const k = tf.scale * anim.scale
  if (k !== 1) ctx.scale(k, k)
  drawTextLayout(ctx, layout, style, height, { ...opts, visibleChars: anim.chars })
  ctx.restore()
}
