import { describe, expect, it } from 'vitest'
import { drawTextLayout, layoutText, renderText, textAnimState, tokenize } from './text'
import { FakeContext } from './testing/fakeCanvas'
import { dcFor, style, textClip, twoClipProject } from './testing/helpers'

const ctx = () => new FakeContext(1080, 1920)

describe('tokenize', () => {
  it('splits paragraphs on newlines and words on whitespace, with optional uppercase', () => {
    expect(tokenize('pov: you  film\n40 takes', true)).toEqual([
      ['POV:', 'YOU', 'FILM'],
      ['40', 'TAKES'],
    ])
  })
})

describe('layoutText', () => {
  // fontSize 0.05 × 1920 = 96px; fake measure = 48px per char.
  const s = style({ fontSize: 0.05, maxWidth: 0.5, lineHeight: 1 })

  it('wraps at maxWidth of the frame and centres the block', () => {
    const l = layoutText(ctx().asContext, [['aaaa', 'bbbb', 'cccc']], s, 1080, 1920)
    // 540px max: "aaaa bbbb" = 4*48 + 48 + 4*48 = 432, adding "cccc" would be 672
    expect(l.lines.map((x) => x.words.map((w) => w.text))).toEqual([['aaaa', 'bbbb'], ['cccc']])
    expect(l.fontPx).toBeCloseTo(96)
    expect(l.lines[0]!.x).toBeCloseTo(-216)
    expect(l.lines[0]!.y).toBeCloseTo(-48)
    expect(l.lines[1]!.y).toBeCloseTo(48)
    expect(l.lines[1]!.words[0]!.index).toBe(2)
  })

  it('keeps an over-long word on its own line', () => {
    const l = layoutText(ctx().asContext, [['a', 'supercalifragilistic', 'b']], s, 1080, 1920)
    expect(l.lines).toHaveLength(3)
  })

  it('aligns lines left and right inside the block', () => {
    const left = layoutText(ctx().asContext, [['aaaa', 'bbbb', 'cc']], { ...s, align: 'left' }, 1080, 1920)
    expect(left.lines[1]!.x).toBeCloseTo(left.lines[0]!.x)
    const right = layoutText(ctx().asContext, [['aaaa', 'bbbb', 'cc']], { ...s, align: 'right' }, 1080, 1920)
    expect(right.lines[1]!.x + right.lines[1]!.width).toBeCloseTo(right.lines[0]!.x + right.lines[0]!.width)
  })
})

describe('drawTextLayout', () => {
  it('draws a box per line behind the text, without shadow', () => {
    const c = ctx()
    const s = style({ backgroundColor: '#ffffff', color: '#000000', shadow: true })
    const l = layoutText(c.asContext, [['one'], ['two']], s, 1080, 1920)
    drawTextLayout(c.asContext, l, s, 1920)
    expect(c.calls('fill').map((o) => o.fillStyle)).toEqual(['#ffffff', '#ffffff'])
    expect(c.calls('fillText').every((o) => o.shadowBlur === 0 && o.fillStyle === '#000000')).toBe(true)
  })

  it('outlines with strokeWidth as a fraction of font size', () => {
    const c = ctx()
    const s = style({ strokeColor: '#000000', strokeWidth: 0.1, fontSize: 0.05 })
    drawTextLayout(c.asContext, layoutText(c.asContext, [['hi']], s, 1080, 1920), s, 1920)
    expect(c.calls('strokeText')[0]!.lineWidth).toBeCloseTo(19.2)
  })

  it('typewriter shows only the first N characters', () => {
    const c = ctx()
    const s = style()
    drawTextLayout(c.asContext, layoutText(c.asContext, [['hello', 'world']], s, 1080, 1920), s, 1920, {
      visibleChars: 7,
    })
    expect(c.calls('fillText').map((o) => o.args[0])).toEqual(['hello', 'wo'])
  })
})

describe('textAnimState', () => {
  it('pop starts small and transparent, overshoots, then rests', () => {
    const start = textAnimState('pop', 'none', 0, 3, 10)
    expect(start.alpha).toBe(0)
    expect(start.scale).toBeCloseTo(0.5)
    expect(textAnimState('pop', 'none', 0.25, 3, 10).scale).toBeGreaterThan(1)
    expect(textAnimState('pop', 'none', 1, 3, 10)).toMatchObject({ alpha: 1, scale: 1, dy: 0 })
  })
  it('slideUp rises into place and fades out by sliding up', () => {
    expect(textAnimState('slideUp', 'none', 0, 3, 10).dy).toBeCloseTo(0.04)
    expect(textAnimState('none', 'slideUp', 3, 3, 10)).toMatchObject({ alpha: 0 })
    expect(textAnimState('none', 'slideUp', 2.9, 3, 10).dy).toBeLessThan(0)
  })
  it('fade in and out', () => {
    expect(textAnimState('fade', 'fade', 1.5, 3, 10).alpha).toBe(1)
    expect(textAnimState('fade', 'fade', 0, 3, 10).alpha).toBe(0)
  })
  it('typewriter reveals characters over time', () => {
    expect(textAnimState('typewriter', 'none', 0, 4, 20).chars).toBe(0)
    expect(textAnimState('typewriter', 'none', 0.35, 4, 20).chars).toBe(10)
    expect(textAnimState('typewriter', 'none', 2, 4, 20).chars).toBe(20)
  })
  it('keeps short clips readable: the animation never takes more than a third of the clip', () => {
    expect(textAnimState('fade', 'none', 0.2, 0.6, 5).alpha).toBe(1)
  })
})

describe('renderText', () => {
  it('places the headline at its transform with its style', () => {
    const { dc, fake } = dcFor(twoClipProject(), 1)
    renderText(
      dc,
      textClip({
        role: 'headline',
        text: 'POV',
        style: style({ backgroundColor: '#ffffff', color: '#000000' }),
        transform: { x: 0.5, y: 0.12, scale: 1, rotation: 0, opacity: 1 },
      }),
      1,
    )
    const t = fake.calls('fillText')[0]!
    expect(t.m[5]).toBeCloseTo(0.12 * 1920)
    expect(t.fillStyle).toBe('#000000')
    expect(fake.depth).toBe(0)
  })
  it('draws nothing for empty text or a fully transparent frame', () => {
    const { dc, fake } = dcFor(twoClipProject(), 0)
    renderText(dc, textClip({ text: '   ' }), 1)
    renderText(dc, textClip({ animationIn: 'fade' }), 0)
    expect(fake.ops).toHaveLength(0)
  })
})

describe('newer animations', () => {
  it('bounce drops in from above and lands', () => {
    expect(textAnimState('bounce', 'none', 0, 3, 10).dy).toBeCloseTo(-0.08)
    expect(textAnimState('bounce', 'none', 1, 3, 10).dy).toBeCloseTo(0)
  })

  it('emojiPop springs in with a tilt that settles', () => {
    const start = textAnimState('emojiPop', 'none', 0, 3, 10)
    expect(start.scale).toBeCloseTo(0.2)
    expect(start.rotate).toBeCloseTo(-0.35)
    expect(
      Math.max(...[0.1, 0.15, 0.2].map((t) => textAnimState('emojiPop', 'none', t, 3, 10).scale)),
    ).toBeGreaterThan(1.1)
    expect(textAnimState('emojiPop', 'none', 1, 3, 10)).toMatchObject({ scale: 1, rotate: 0 })
  })

  it('karaoke sweeps across most of the clip', () => {
    expect(textAnimState('karaoke', 'none', 0, 2, 10).fill).toBe(0)
    expect(textAnimState('karaoke', 'none', 0.85, 2, 10).fill).toBeCloseTo(0.5)
    expect(textAnimState('karaoke', 'none', 1.9, 2, 10).fill).toBe(1)
    expect(textAnimState('pop', 'none', 1, 2, 10).fill).toBeNull()
  })

  it('karaoke text is dim until filled, with the current word part-filled', () => {
    const { dc, fake } = dcFor(twoClipProject(), 0)
    // "aaaa bbbb" over 2 s: at 0.85 s half the characters are done → word 0 full, word 1 at 0.
    renderText(dc, textClip({ text: 'aaaa bbbb', animationIn: 'karaoke', duration: 2 }), 0.85)
    const [a, b] = fake.calls('fillText')
    expect(a!.alpha).toBe(1)
    expect(b!.alpha).toBeCloseTo(0.35)
    const { dc: dc2, fake: f2 } = dcFor(twoClipProject(), 0)
    renderText(dc2, textClip({ text: 'aaaa bbbb', animationIn: 'karaoke', duration: 2 }), 1.06)
    expect(f2.calls('clip')).toHaveLength(1)
    expect(f2.calls('fillText')).toHaveLength(3)
  })
})
