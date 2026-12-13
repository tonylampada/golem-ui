/**
 * The composer is a bottom sheet, and this is the part of it a screenshot cannot check: how tall it
 * may be, where a drag comes to rest, when it is one line and when it is two rows, and whether the
 * phone's keyboard is up. Pure functions, after Bridge Commander's `sheet.js`.
 *
 * Every height is measured against the chat container, never the window: on a desktop Chat is a
 * side column, and on a phone the container is what is left above the keyboard.
 */
export const SHEET = {
  /** The shortest a drag can leave it. */
  MIN: 96,
  /** What the feed above always keeps (the sheet's CSS max-height is this number). */
  HEADROOM: 100,
  /** Released shorter than this, it goes back to resting. */
  REST_BELOW: 150,
  /** Soft stops, as fractions of the container. */
  STOPS: [0.4, 0.6, 0.85],
  /** How close to a stop a release has to be to take it. */
  SNAP: 20,
  /** A press that moves less than this is a tap. */
  SLOP: 4,
  /** Where a tap on the grabber lifts it to. */
  TAP: 0.6,
  /** The visible viewport lost this much: the keyboard is up. */
  KEYBOARD: 180,
} as const

/** The tallest the sheet may be in a container this tall. */
export function sheetMax(panelH: number): number {
  return Math.max(SHEET.MIN, Math.round(panelH) - SHEET.HEADROOM)
}

/** The height under the finger: where it started plus how far it was dragged up. */
export function dragHeight(startH: number, dy: number, panelH: number): number {
  return Math.round(Math.max(SHEET.MIN, Math.min(sheetMax(panelH), startH + dy)))
}

export interface Settled {
  /** Whether the person owns the height now. False is the resting sheet, sized by its content. */
  manual: boolean
  h: number
}

/**
 * Where a press on the grabber comes to rest. A tap toggles: resting lifts to 60% of the container,
 * a height the person had set goes back to resting. A drag keeps the height it was left at, unless
 * that is close to a stop (it takes the stop) or too short to be worth keeping (it rests).
 */
export function settle(press: { h: number; panelH: number; moved: boolean; manual: boolean }): Settled {
  const { h, panelH, moved, manual } = press
  if (!moved) return manual ? { manual: false, h } : { manual: true, h: Math.round(panelH * SHEET.TAP) }
  if (h < SHEET.REST_BELOW) return { manual: false, h }
  for (const stop of SHEET.STOPS)
    if (Math.abs(h - panelH * stop) < SHEET.SNAP) return { manual: true, h: Math.round(panelH * stop) }
  return { manual: true, h }
}

/**
 * One line (attach, field, mic, send in a row) only when there is nothing to show and nothing going
 * on. Otherwise the field has a row of its own and the controls sit under it.
 */
export function isCompact(sheet: {
  value: string
  attachments: boolean
  focus: boolean
  dictating: boolean
  manual: boolean
}): boolean {
  return !sheet.value && !sheet.attachments && !sheet.focus && !sheet.dictating && !sheet.manual
}

/** The field's tallest self-grown height: `lines` lines, plus what centres one line in a control-height row. */
export function fieldMax(lineH: number, lines: number, control = 44): number {
  return Math.round(lineH * lines + (control - lineH))
}

export function sheetPct(h: number, panelH: number): string {
  return panelH > 0 ? `${Math.round((h / panelH) * 100)}%` : ''
}

export interface ViewportReading {
  width: number
  height: number
  offsetTop?: number
  scale?: number
}

export interface ViewportFit {
  height: number
  top: number
  /** The keyboard is up: the viewport is much shorter than it has been at this width. */
  keyboard: boolean
}

/**
 * The visible viewport, read over time. `full` is the tallest it has been at this width (the screen
 * with no keyboard), and a turn of the phone starts the measure again. A pinch-zoomed viewport says
 * nothing about the keyboard: null.
 */
export function viewportTracker(): (reading: ViewportReading) => ViewportFit | null {
  let full = 0
  let lastWidth = 0
  return ({ width, height, offsetTop, scale }) => {
    if (Math.abs((scale ?? 1) - 1) > 0.01) return null
    if (width !== lastWidth) {
      lastWidth = width
      full = 0
    }
    full = Math.max(full, height)
    return { height, top: offsetTop ?? 0, keyboard: height < full - SHEET.KEYBOARD }
  }
}
