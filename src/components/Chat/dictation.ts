import { canRecord, type Transcriber } from '../shared/MicButton'

/**
 * The microphone in the composer, after Bridge Commander's `mic.js`. A take is a piece of text put
 * where the caret was: tap the mic, the words arrive live in the same field, and the take ends one
 * of three ways: send, stop-and-edit, or discard.
 *
 * ## Live text is a preview; the final text is one transcription of everything
 *
 * While the person speaks, every `partialMs` the current *segment* goes to `transcribe` and its
 * answer replaces the live text. Requests never overlap: the next is scheduled when the last one
 * answers, so a slow service paces itself. A segment that passes `segmentMs` is frozen (its text
 * kept, the next one starting at the quietest frame near its end), so a five-minute take uploads
 * fifteen seconds at a time. The seams that makes are in the preview only: when the take ends, the
 * whole recording is transcribed once more, and that answer alone lands in the field.
 *
 * ## Why raw samples and not a MediaRecorder
 *
 * "The audio so far" has to be a valid file every time it is asked about. A recorder's chunks are
 * not (only the first carries the container header), while a slice of raw samples encodes to a
 * complete 16 kHz mono WAV at any cut. The same samples draw the waveform.
 *
 * ## One take
 *
 *   idle ─tap→ opening ─ready→ recording ─send|edit→ finalizing ─final→ sent | edit
 *                 │                │                     │  └─error→ failed ─send|edit→ finalizing
 *                 └─refused→ idle  └──────── discard ────┴──────────────→ discarded
 *
 * `sent`, `edit` and `discarded` are where a take comes to rest; the next tap starts from any of
 * them exactly as from `idle`. A failed final keeps the recording, so asking again costs nothing.
 */
export type MicState =
  | 'idle'
  | 'opening'
  | 'recording'
  | 'finalizing'
  | 'failed'
  | 'sent'
  | 'edit'
  | 'discarded'

export type MicEvent =
  | 'tap'
  | 'ready'
  | 'refused'
  | 'send'
  | 'edit'
  | 'final'
  | 'empty'
  | 'error'
  | 'discard'

/** What the person asked for when they ended the take. */
export type Intent = 'send' | 'edit'

const RESTING = new Set<MicState>(['idle', 'sent', 'edit', 'discarded'])
export const micResting = (state: MicState): boolean => RESTING.has(state)

/**
 * The next state, or the same one when the event means nothing here. The controller acts only on a
 * change, so a double tap or a late answer is a no-op by construction.
 */
export function nextMicState(state: MicState, event: MicEvent, intent: Intent = 'edit'): MicState {
  switch (event) {
    case 'tap':
      return RESTING.has(state) ? 'opening' : state
    case 'ready':
      return state === 'opening' ? 'recording' : state
    case 'refused':
      return state === 'opening' ? 'idle' : state
    case 'send':
    case 'edit':
      return state === 'recording' || state === 'failed' ? 'finalizing' : state
    case 'final':
      return state === 'finalizing' ? (intent === 'send' ? 'sent' : 'edit') : state
    case 'empty':
      return state === 'finalizing' ? 'discarded' : state
    case 'error':
      return state === 'finalizing' ? 'failed' : state
    case 'discard':
      return RESTING.has(state) ? state : 'discarded'
  }
}

export interface Seam {
  before: string
  after: string
  /** A space before the piece, unless it starts the text or follows whitespace. */
  lead: string
  /** A space after it, unless it ends the text or is followed by whitespace or closing punctuation. */
  trail: string
}

/** The composer's text around the caret (or selection) a take goes into. */
export function seam(value: string, start?: number | null, end?: number | null): Seam {
  const a = Math.max(0, Math.min(value.length, start ?? value.length))
  const b = Math.max(a, Math.min(value.length, end ?? a))
  const before = value.slice(0, a)
  const after = value.slice(b)
  return {
    before,
    after,
    lead: before && !/\s$/.test(before) ? ' ' : '',
    trail: after && !/^[\s.,;:!?)\]]/.test(after) ? ' ' : '',
  }
}

/** The piece put in at [start, end): the new value, and the caret right after the piece. */
export function insertAt(
  value: string,
  start: number | null | undefined,
  end: number | null | undefined,
  text: string,
): { value: string; caret: number } {
  const s = seam(value, start, end)
  const head = s.before + s.lead + text
  return { value: head + s.trail + s.after, caret: head.length }
}

/** One segment's words after another's, space-separated. */
export function joinText(had: string, text: string): string {
  if (!had || !text) return had + text
  return /\s$/.test(had) ? had + text : `${had} ${text}`
}

export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** Index of the quietest level in [from, to): where a segment is cut. */
export function quietest(levels: number[], from: number, to: number): number {
  let at = Math.max(0, from)
  for (let i = at + 1; i < to; i++) if (levels[i]! < levels[at]!) at = i
  return at
}

export function rmsDb(samples: Float32Array): number {
  let sum = 0
  for (let i = 0; i < samples.length; i++) sum += samples[i]! * samples[i]!
  const rms = Math.sqrt(sum / Math.max(1, samples.length))
  return rms > 0 ? 20 * Math.log10(rms) : -100
}

/** Mono float frames at `rate` → a complete 16 kHz 16-bit WAV, box-filter decimated. */
export function encodeWav16k(chunks: Float32Array[], rate: number): ArrayBuffer {
  const total = chunks.reduce((n, chunk) => n + chunk.length, 0)
  const ratio = rate / 16000
  const n = Math.max(0, Math.floor(total / ratio))
  const buffer = new ArrayBuffer(44 + n * 2)
  const view = new DataView(buffer)
  const ascii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i))
  }
  ascii(0, 'RIFF')
  view.setUint32(4, 36 + n * 2, true)
  ascii(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, 16000, true)
  view.setUint32(28, 32000, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  ascii(36, 'data')
  view.setUint32(40, n * 2, true)
  let chunk = 0
  let at = 0
  const next = () => {
    while (chunk < chunks.length && at >= chunks[chunk]!.length) {
      chunk++
      at = 0
    }
    return chunk < chunks.length ? chunks[chunk]![at++]! : 0
  }
  let consumed = 0
  for (let k = 0; k < n; k++) {
    const until = (k + 1) * ratio
    let sum = 0
    let count = 0
    while (consumed < until) {
      sum += next()
      count++
      consumed++
    }
    const x = Math.max(-1, Math.min(1, count ? sum / count : 0))
    view.setInt16(44 + k * 2, x < 0 ? x * 0x8000 : x * 0x7fff, true)
  }
  return buffer
}

type AudioContextCtor = typeof AudioContext

function audioContext(): AudioContextCtor | undefined {
  const scope = globalThis as { AudioContext?: AudioContextCtor; webkitAudioContext?: AudioContextCtor }
  return scope.AudioContext ?? scope.webkitAudioContext
}

/** A microphone and something to read its samples with: without both there is no mic at all. */
export function canDictate(): boolean {
  return canRecord() && audioContext() !== undefined
}

export const DICTATION = {
  /** The pause between one live answer and the next question. */
  PARTIAL_MS: 1500,
  /** A segment this long is frozen and a new one begins. */
  SEGMENT_MS: 15000,
  /** How far back from the end the quietest frame is looked for. */
  SEAM_MS: 1200,
  /** ScriptProcessor grain: about 21ms at 48k. */
  FRAME: 1024,
  /** Waveform bars on each side of the mic. */
  BARS: 24,
  METER_MS: 80,
} as const

export interface DictationOptions {
  transcribe: Transcriber
  onState: (state: MicState) => void
  /** The recording began: the caret that counts is the one the field has now. */
  onReady: () => void
  /** The preview so far. */
  onLive: (text: string) => void
  /** Levels 0–1, newest last, and how long the take has run. */
  onMeter: (bars: number[], elapsedMs: number) => void
  /** The whole take, transcribed once. Never empty. */
  onFinal: (text: string, intent: Intent) => void
  /** The take ended and the service heard nothing in it. */
  onEmpty: (intent: Intent) => void
  /** No microphone: refused, absent, or the recorder would not start. */
  onRefused: (error: unknown) => void
  /** The final transcription rejected. The recording is kept; `finish` asks again. */
  onFailed: (error: unknown) => void
  partialMs?: number
  segmentMs?: number
}

export interface Dictation {
  /** Call inside the tap: an audio context only wakes for a gesture. */
  begin: () => Promise<void>
  finish: (intent: Intent) => Promise<void>
  discard: () => void
  /** Lets go of the microphone without telling anyone: the composer is unmounting. */
  dispose: () => void
  state: () => MicState
}

interface Take {
  ctx: AudioContext | null
  stream: MediaStream | null
  src: MediaStreamAudioSourceNode | null
  proc: ScriptProcessorNode | null
  sink: GainNode | null
  frames: Float32Array[]
  levels: number[]
  rate: number
  frameMs: number
  started: number
  ended: number
  intent: Intent
  /** The frame the current segment starts at, and the frame count last asked about. */
  cut: number
  asked: number
  frozen: string
  live: string
  partialTimer: ReturnType<typeof setTimeout> | null
  meterTimer: ReturnType<typeof setInterval> | null
  req: AbortController | null
  metered: number
  bars: number[]
}

const wav = (frames: Float32Array[], rate: number) =>
  new Blob([encodeWav16k(frames, rate)], { type: 'audio/wav' })

/**
 * One composer's microphone. Only the take that is current when an answer arrives may reach the
 * handlers: `drop()` clears `take`, and every continuation checks it first.
 */
export function createDictation(options: DictationOptions): Dictation {
  const partialMs = options.partialMs ?? DICTATION.PARTIAL_MS
  const segmentMs = options.segmentMs ?? DICTATION.SEGMENT_MS
  let state: MicState = 'idle'
  let take: Take | null = null
  let disposed = false

  /** One door for every change of state. False means the event meant nothing. */
  function go(event: MicEvent, intent?: Intent): boolean {
    const next = nextMicState(state, event, intent ?? take?.intent)
    if (next === state) return false
    state = next
    if (!disposed) options.onState(state)
    return true
  }

  /**
   * Stop listening, keep what was heard. The browser's microphone indicator must not outlive the
   * utterance, so the tracks and the context go at the end of the take, not when the answer lands.
   */
  function release(t: Take) {
    if (t.partialTimer) clearTimeout(t.partialTimer)
    if (t.meterTimer) clearInterval(t.meterTimer)
    t.partialTimer = t.meterTimer = null
    t.req?.abort()
    t.req = null
    if (t.proc) t.proc.onaudioprocess = null
    for (const node of [t.proc, t.src, t.sink]) {
      try {
        node?.disconnect()
      } catch {
        // already gone
      }
    }
    t.stream?.getTracks().forEach((track) => track.stop())
    t.stream = null
    void t.ctx?.close().catch(() => {})
    t.ctx = null
    if (!t.ended) t.ended = Date.now()
  }

  function drop() {
    const t = take
    take = null
    if (t) release(t)
  }

  function refuse(error: unknown) {
    drop()
    if (go('refused')) options.onRefused(error)
  }

  /** The clock and the waveform: one bar per tick, the loudest frame since the last one. */
  function meter(t: Take) {
    if (t !== take) return
    if (state === 'recording') {
      let peak = -100
      for (let i = t.metered; i < t.levels.length; i++) if (t.levels[i]! > peak) peak = t.levels[i]!
      t.metered = t.levels.length
      t.bars.push(Math.max(0.08, Math.min(1, (peak + 62) / 45)))
      if (t.bars.length > DICTATION.BARS) t.bars.shift()
    }
    options.onMeter([...t.bars], (t.ended || Date.now()) - t.started)
  }

  /** The live text: the segment since the last cut, asked of the service again. */
  async function partial(t: Take) {
    t.partialTimer = null
    if (t !== take || state !== 'recording') return
    const end = t.frames.length
    const again = () => {
      if (t === take && state === 'recording') t.partialTimer = setTimeout(() => void partial(t), partialMs)
    }
    if (end === t.asked || end === t.cut) return again()
    // Past the limit, this request is the segment's last: cut where the voice was quietest in the
    // final stretch, so the seam is least likely to fall inside a word.
    const freeze = (end - t.cut) * t.frameMs >= segmentMs
    const stop = freeze
      ? quietest(t.levels, Math.max(t.cut + 1, end - Math.ceil(DICTATION.SEAM_MS / t.frameMs)), end) + 1
      : end
    t.asked = end
    let text: string | null = null
    const req = (t.req = new AbortController())
    try {
      text = await options.transcribe(wav(t.frames.slice(t.cut, stop), t.rate), { signal: req.signal })
    } catch {
      // A preview that failed is a preview that did not update.
    }
    if (t.req === req) t.req = null
    if (t !== take || state !== 'recording') return
    if (text !== null) {
      // Audio that stops mid-sentence often comes back closed with "...": noise in a growing text.
      t.live = joinText(t.frozen, text.trim().replace(/\s*(?:\.{3}|…)$/, ''))
      if (freeze) {
        t.frozen = t.live
        t.cut = stop
      }
      options.onLive(t.live)
    }
    again()
  }

  async function begin() {
    if (!go('tap')) return
    const Ctx = audioContext()
    if (!canRecord() || !Ctx) {
      if (go('refused')) options.onRefused(new Error('No microphone in this browser.'))
      return
    }
    const t: Take = {
      ctx: null,
      stream: null,
      src: null,
      proc: null,
      sink: null,
      frames: [],
      levels: [],
      rate: 48000,
      frameMs: 21,
      started: 0,
      ended: 0,
      intent: 'edit',
      cut: 0,
      asked: 0,
      frozen: '',
      live: '',
      partialTimer: null,
      meterTimer: null,
      req: null,
      metered: 0,
      bars: [],
    }
    take = t
    // Made and resumed inside the tap, before the first await: iOS starts a context suspended, and
    // only a gesture may wake it.
    try {
      t.ctx = new Ctx()
      void t.ctx.resume?.().catch(() => {})
    } catch (error) {
      return refuse(error)
    }
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
      })
    } catch (error) {
      if (t === take) refuse(error)
      return
    }
    // Discarded while the permission prompt was up: the stream is nobody's.
    if (t !== take || !t.ctx) {
      stream.getTracks().forEach((track) => track.stop())
      return
    }
    try {
      t.stream = stream
      t.rate = t.ctx.sampleRate || 48000
      t.frameMs = (DICTATION.FRAME / t.rate) * 1000
      t.src = t.ctx.createMediaStreamSource(stream)
      // ScriptProcessor, not a worklet: deprecated, and the one that runs on every Safari.
      t.proc = t.ctx.createScriptProcessor(DICTATION.FRAME, 1, 1)
      t.sink = t.ctx.createGain()
      t.sink.gain.value = 0
      t.proc.onaudioprocess = (event) => {
        if (t !== take || state !== 'recording') return
        const frame = new Float32Array(event.inputBuffer.getChannelData(0))
        t.frames.push(frame)
        t.levels.push(rmsDb(frame))
      }
      t.src.connect(t.proc)
      t.proc.connect(t.sink)
      // A processor nobody listens to is never run.
      t.sink.connect(t.ctx.destination)
    } catch (error) {
      return refuse(error)
    }
    // Earbuds taken out, the input unplugged: what was heard is kept, as if stop had been pressed.
    stream.getAudioTracks?.()[0]?.addEventListener?.('ended', () => {
      if (t === take) void finish('edit')
    })
    t.started = Date.now()
    options.onReady()
    go('ready')
    meter(t)
    t.meterTimer = setInterval(() => meter(t), DICTATION.METER_MS)
    t.partialTimer = setTimeout(() => void partial(t), partialMs)
  }

  /** Send or stop-and-edit. The microphone closes now, and the whole recording is transcribed once. */
  async function finish(intent: Intent) {
    const t = take
    if (!t || !go(intent)) return
    t.intent = intent
    release(t)
    meter(t)
    let text: string
    const req = (t.req = new AbortController())
    try {
      // Ended before the first frame arrived: there is nothing to ask about.
      text = t.frames.length
        ? (await options.transcribe(wav(t.frames, t.rate), { signal: req.signal })).trim()
        : ''
    } catch (error) {
      if (t !== take) return
      t.req = null
      if (go('error')) options.onFailed(error)
      return
    }
    // Discarded while the service was thinking.
    if (t !== take) return
    take = null
    if (!text) {
      if (go('empty')) options.onEmpty(intent)
      return
    }
    if (go('final', intent)) options.onFinal(text, intent)
  }

  function discard() {
    if (!go('discard')) return
    drop()
  }

  return {
    begin,
    finish,
    discard,
    dispose() {
      disposed = true
      drop()
    },
    state: () => state,
  }
}
