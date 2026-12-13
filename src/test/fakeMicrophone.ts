import { vi } from 'vitest'

/**
 * The two browser objects a take needs, for jsdom: `getUserMedia` and an `AudioContext` whose
 * processor the test feeds by hand. `speak(seconds)` is the microphone hearing that much sound.
 */
export function stubMicrophone() {
  const track = { stop: vi.fn(), addEventListener: vi.fn() }
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] }
  const getUserMedia = vi.fn().mockResolvedValue(stream)
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true })

  const node = () => ({ connect() {}, disconnect() {} })
  const contexts: FakeContext[] = []
  class FakeContext {
    sampleRate = 16000
    destination = {}
    closed = false
    processor: { onaudioprocess: ((event: unknown) => void) | null } | null = null
    constructor() {
      contexts.push(this)
    }
    resume() {
      return Promise.resolve()
    }
    close() {
      this.closed = true
      return Promise.resolve()
    }
    createMediaStreamSource() {
      return node()
    }
    createScriptProcessor() {
      this.processor = { ...node(), onaudioprocess: null }
      return this.processor
    }
    createGain() {
      return { ...node(), gain: { value: 1 } }
    }
  }
  vi.stubGlobal('AudioContext', FakeContext)

  return {
    getUserMedia,
    track,
    contexts,
    /** Feeds the newest context `seconds` of sound at `level` (0 to 1), in 1024-sample frames. */
    speak(seconds: number, level = 0.3) {
      const context = contexts.at(-1)
      const frames = Math.round((seconds * 16000) / 1024)
      for (let i = 0; i < frames; i++)
        context?.processor?.onaudioprocess?.({
          inputBuffer: { getChannelData: () => new Float32Array(1024).fill(level) },
        })
    },
    restore() {
      vi.unstubAllGlobals()
      Reflect.deleteProperty(navigator, 'mediaDevices')
    },
  }
}
