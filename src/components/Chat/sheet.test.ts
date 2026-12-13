import { describe, expect, it } from 'vitest'
import { SHEET, dragHeight, fieldMax, isCompact, settle, sheetMax, sheetPct, viewportTracker } from './sheet'

describe('the sheet', () => {
  it('leaves the feed its headroom, and never goes below the minimum', () => {
    expect(sheetMax(800)).toBe(700)
    expect(sheetMax(120)).toBe(SHEET.MIN)
  })

  it('follows the finger between the minimum and the ceiling', () => {
    expect(dragHeight(200, 150, 800)).toBe(350)
    expect(dragHeight(200, -500, 800)).toBe(SHEET.MIN)
    expect(dragHeight(200, 900, 800)).toBe(700)
  })

  describe('where a press comes to rest', () => {
    const panelH = 800

    it('lifts a resting sheet to 60% of the container on a tap, and puts a set one back', () => {
      expect(settle({ h: 80, panelH, moved: false, manual: false })).toEqual({ manual: true, h: 480 })
      expect(settle({ h: 480, panelH, moved: false, manual: true })).toEqual({ manual: false, h: 480 })
    })

    it('takes the nearest soft stop at 40, 60 and 85% of the container', () => {
      expect(settle({ h: 330, panelH, moved: true, manual: true })).toEqual({ manual: true, h: 320 })
      expect(settle({ h: 470, panelH, moved: true, manual: true })).toEqual({ manual: true, h: 480 })
      expect(settle({ h: 695, panelH, moved: true, manual: true })).toEqual({ manual: true, h: 680 })
    })

    it('keeps any other height exactly where it was left', () => {
      expect(settle({ h: 400, panelH, moved: true, manual: true })).toEqual({ manual: true, h: 400 })
    })

    it('goes back to resting when released too short to be worth keeping', () => {
      expect(settle({ h: 120, panelH, moved: true, manual: true }).manual).toBe(false)
    })

    it('measures stops against the container it is given, not a window', () => {
      expect(settle({ h: 245, panelH: 400, moved: true, manual: true })).toEqual({ manual: true, h: 240 })
    })
  })

  it('is one line only with nothing to show and nothing going on', () => {
    const rest = { value: '', attachments: false, focus: false, dictating: false, manual: false }
    expect(isCompact(rest)).toBe(true)
    expect(isCompact({ ...rest, value: 'a' })).toBe(false)
    expect(isCompact({ ...rest, attachments: true })).toBe(false)
    expect(isCompact({ ...rest, focus: true })).toBe(false)
    expect(isCompact({ ...rest, dictating: true })).toBe(false)
    expect(isCompact({ ...rest, manual: true })).toBe(false)
  })

  it('grows the field to its line limit, one line being a control tall', () => {
    expect(fieldMax(26, 1)).toBe(44)
    expect(fieldMax(26, 6)).toBe(174)
  })

  it('labels a drag as a share of the container', () => {
    expect(sheetPct(480, 800)).toBe('60%')
    expect(sheetPct(480, 0)).toBe('')
  })

  describe('the keyboard', () => {
    it('is up once the viewport has lost a keyboard’s worth of height at the same width', () => {
      const read = viewportTracker()
      expect(read({ width: 390, height: 844 })).toEqual({ height: 844, top: 0, keyboard: false })
      expect(read({ width: 390, height: 508, offsetTop: 40 })).toEqual({ height: 508, top: 40, keyboard: true })
      expect(read({ width: 390, height: 844 })!.keyboard).toBe(false)
    })

    it('ignores a browser bar sliding away', () => {
      const read = viewportTracker()
      read({ width: 390, height: 844 })
      expect(read({ width: 390, height: 760 })!.keyboard).toBe(false)
    })

    it('starts the measure again when the phone is turned', () => {
      const read = viewportTracker()
      read({ width: 390, height: 844 })
      expect(read({ width: 844, height: 390 })!.keyboard).toBe(false)
    })

    it('says nothing about a pinch-zoomed viewport', () => {
      expect(viewportTracker()({ width: 390, height: 400, scale: 2 })).toBeNull()
    })
  })
})
