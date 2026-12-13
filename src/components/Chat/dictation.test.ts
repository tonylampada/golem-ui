import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { stubMicrophone } from '../../test/fakeMicrophone'
import {
  clock,
  createDictation,
  encodeWav16k,
  insertAt,
  joinText,
  micResting,
  nextMicState,
  quietest,
  seam,
  type DictationOptions,
  type MicState,
} from './dictation'

describe('the take as a state machine', () => {
  it('starts from any resting state and from nowhere else', () => {
    for (const state of ['idle', 'sent', 'edit', 'discarded'] as MicState[]) {
      expect(micResting(state)).toBe(true)
      expect(nextMicState(state, 'tap')).toBe('opening')
    }
    for (const state of ['opening', 'recording', 'finalizing', 'failed'] as MicState[])
      expect(nextMicState(state, 'tap')).toBe(state)
  })

  it('opens into recording, or back to idle when the microphone is refused', () => {
    expect(nextMicState('opening', 'ready')).toBe('recording')
    expect(nextMicState('opening', 'refused')).toBe('idle')
    expect(nextMicState('recording', 'refused')).toBe('recording')
  })

  it('ends a take by send or by edit, and rests where the intent says', () => {
    expect(nextMicState('recording', 'send')).toBe('finalizing')
    expect(nextMicState('recording', 'edit')).toBe('finalizing')
    expect(nextMicState('finalizing', 'final', 'send')).toBe('sent')
    expect(nextMicState('finalizing', 'final', 'edit')).toBe('edit')
    expect(nextMicState('finalizing', 'empty')).toBe('discarded')
  })

  it('keeps a failed final askable again', () => {
    expect(nextMicState('finalizing', 'error')).toBe('failed')
    expect(nextMicState('failed', 'send')).toBe('finalizing')
    expect(nextMicState('failed', 'edit')).toBe('finalizing')
  })

  it('discards from anywhere a take is open, and ignores a late answer after it', () => {
    for (const state of ['opening', 'recording', 'finalizing', 'failed'] as MicState[])
      expect(nextMicState(state, 'discard')).toBe('discarded')
    expect(nextMicState('idle', 'discard')).toBe('idle')
    expect(nextMicState('discarded', 'final')).toBe('discarded')
  })
})

describe('putting a piece in at the caret', () => {
  it('goes in mid-text with a space either side', () => {
    expect(insertAt('the wheel is ready', 9, 9, 'on the Kona')).toEqual({
      value: 'the wheel on the Kona is ready',
      caret: 21,
    })
  })

  it('adds no space at the start, after whitespace, or before closing punctuation', () => {
    expect(insertAt('', 0, 0, 'hello')).toEqual({ value: 'hello', caret: 5 })
    expect(insertAt('ready.', 0, 0, 'It is')).toEqual({ value: 'It is ready.', caret: 5 })
    expect(insertAt('call her ', 9, 9, 'today')).toEqual({ value: 'call her today', caret: 14 })
    expect(insertAt('the wheel.', 9, 9, 'is trued')).toEqual({ value: 'the wheel is trued.', caret: 18 })
  })

  it('replaces a selection', () => {
    expect(insertAt('ready on Friday morning', 9, 15, 'Thursday').value).toBe('ready on Thursday morning')
  })

  it('goes to the end when there is no caret to read', () => {
    expect(insertAt('first', null, null, 'second')).toEqual({ value: 'first second', caret: 12 })
  })

  it('leaves the caret right after the piece, so the next take lands after it', () => {
    const first = insertAt('a: z', 2, 2, 'one')
    const second = insertAt(first.value, first.caret, first.caret, 'two')
    expect(second.value).toBe('a: one two z')
  })

  it('names the text either side and the spaces it would add', () => {
    expect(seam('ab cd', 2, 2)).toEqual({ before: 'ab', after: ' cd', lead: ' ', trail: '' })
  })
})

describe('the small parts', () => {
  it('joins one segment’s words to the next with one space', () => {
    expect(joinText('', 'a')).toBe('a')
    expect(joinText('a', '')).toBe('a')
    expect(joinText('a', 'b')).toBe('a b')
    expect(joinText('a ', 'b')).toBe('a b')
  })

  it('reads a take’s length as m:ss', () => {
    expect(clock(0)).toBe('0:00')
    expect(clock(65_400)).toBe('1:05')
  })

  it('cuts a segment at its quietest frame', () => {
    expect(quietest([-20, -30, -60, -25], 0, 4)).toBe(2)
    expect(quietest([-60, -30, -40, -25], 1, 4)).toBe(2)
  })

  it('encodes a complete 16 kHz mono WAV from any slice', () => {
    const wav = new DataView(encodeWav16k([new Float32Array(48000).fill(0.5)], 48000))
    expect(wav.byteLength).toBe(44 + 16000 * 2)
    expect(String.fromCharCode(wav.getUint8(0), wav.getUint8(1), wav.getUint8(2), wav.getUint8(3))).toBe('RIFF')
    expect(wav.getUint32(24, true)).toBe(16000)
    expect(wav.getInt16(44, true)).toBe(Math.floor(0.5 * 0x7fff))
  })
})

describe('a take', () => {
  let mic: ReturnType<typeof stubMicrophone>

  beforeEach(() => {
    vi.useFakeTimers()
    mic = stubMicrophone()
  })
  afterEach(() => {
    vi.useRealTimers()
    mic.restore()
  })

  /** Answers with how many seconds of audio it was handed, so a test can see which slice was sent. */
  const heard = (audio: Blob) => `${((audio.size - 44) / 32000).toFixed(1)}s`

  function take(overrides: Partial<DictationOptions> = {}) {
    const calls = {
      states: [] as MicState[],
      live: [] as string[],
      final: [] as [string, string][],
      empty: 0,
      refused: 0,
      failed: [] as unknown[],
    }
    const dictation = createDictation({
      transcribe: async (audio) => heard(audio),
      onState: (state) => calls.states.push(state),
      onReady: () => {},
      onLive: (text) => calls.live.push(text),
      onMeter: () => {},
      onFinal: (text, intent) => calls.final.push([text, intent]),
      onEmpty: () => calls.empty++,
      onRefused: () => calls.refused++,
      onFailed: (error) => calls.failed.push(error),
      partialMs: 1000,
      ...overrides,
    })
    return { dictation, calls }
  }

  it('asks the transcriber per live chunk, then once for the whole recording', async () => {
    const transcribe = vi.fn(async (audio: Blob) => heard(audio))
    const { dictation, calls } = take({ transcribe })
    await dictation.begin()
    expect(dictation.state()).toBe('recording')

    mic.speak(1.024)
    await vi.advanceTimersByTimeAsync(1000)
    mic.speak(1.024)
    await vi.advanceTimersByTimeAsync(1000)
    expect(calls.live).toEqual(['1.0s', '2.0s'])

    mic.speak(1.024)
    await dictation.finish('edit')
    expect(calls.final).toEqual([['3.1s', 'edit']])
    expect(transcribe).toHaveBeenCalledTimes(3)
    expect(transcribe.mock.calls[0]![0].type).toBe('audio/wav')
    expect(dictation.state()).toBe('edit')
  })

  it('freezes a long segment, so a later chunk carries only the new audio', async () => {
    const { dictation, calls } = take({ segmentMs: 2000 })
    await dictation.begin()
    // The cut goes to the quietest frame of the final stretch: here the last one, a pause.
    mic.speak(1.984)
    mic.speak(0.064, 0.001)
    await vi.advanceTimersByTimeAsync(1000)
    mic.speak(1.024)
    await vi.advanceTimersByTimeAsync(1000)
    // The first answer covered the whole first segment; the second only what came after the cut.
    expect(calls.live[0]).toBe('2.0s')
    expect(calls.live[1]).toBe('2.0s 1.0s')
    await dictation.finish('send')
    expect(calls.final).toEqual([['3.1s', 'send']])
  })

  it('lets go of the microphone when the take ends, not when the answer lands', async () => {
    let answer: (text: string) => void = () => {}
    const { dictation, calls } = take({ transcribe: () => new Promise((resolve) => (answer = resolve)) })
    await dictation.begin()
    mic.speak(1)
    const done = dictation.finish('edit')
    expect(mic.track.stop).toHaveBeenCalled()
    expect(mic.contexts[0]!.closed).toBe(true)
    expect(dictation.state()).toBe('finalizing')
    answer('trued')
    await done
    expect(calls.final).toEqual([['trued', 'edit']])
  })

  it('drops a late answer after a discard', async () => {
    let answer: (text: string) => void = () => {}
    const { dictation, calls } = take({ transcribe: () => new Promise((resolve) => (answer = resolve)) })
    await dictation.begin()
    mic.speak(1)
    const done = dictation.finish('send')
    dictation.discard()
    answer('too late')
    await done
    expect(calls.final).toEqual([])
    expect(dictation.state()).toBe('discarded')
  })

  it('keeps the recording when the final fails, and asks again', async () => {
    const transcribe = vi
      .fn<(audio: Blob) => Promise<string>>()
      .mockRejectedValueOnce(new Error('Speech service is down.'))
      .mockResolvedValueOnce('back on the bike')
    const { dictation, calls } = take({ transcribe })
    await dictation.begin()
    mic.speak(1)
    await dictation.finish('edit')
    expect(dictation.state()).toBe('failed')
    expect((calls.failed[0] as Error).message).toBe('Speech service is down.')

    await dictation.finish('send')
    expect(calls.final).toEqual([['back on the bike', 'send']])
    expect(transcribe.mock.calls[1]![0].size).toBe(transcribe.mock.calls[0]![0].size)
  })

  it('says nothing was heard for an empty answer, and for a take with no audio', async () => {
    const transcribe = vi.fn(async () => '  ')
    const { dictation, calls } = take({ transcribe })
    await dictation.begin()
    mic.speak(1)
    await dictation.finish('edit')
    expect(calls.empty).toBe(1)

    await dictation.begin()
    await dictation.finish('edit')
    expect(calls.empty).toBe(2)
    expect(transcribe).toHaveBeenCalledTimes(1)
  })

  it('goes back to idle when the microphone is refused', async () => {
    mic.getUserMedia.mockRejectedValueOnce(new Error('Permission denied'))
    const { dictation, calls } = take()
    await dictation.begin()
    expect(calls.refused).toBe(1)
    expect(dictation.state()).toBe('idle')
    expect(mic.contexts[0]!.closed).toBe(true)
  })

  it('ignores a second tap while a take is open', async () => {
    const { dictation } = take()
    await dictation.begin()
    await dictation.begin()
    expect(mic.getUserMedia).toHaveBeenCalledTimes(1)
  })
})
