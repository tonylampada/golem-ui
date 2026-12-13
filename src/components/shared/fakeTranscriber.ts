import type { Transcriber } from './MicButton'

export interface FakeTranscriberOptions {
  /** How many words of the script one second of audio is worth. */
  wordsPerSecond?: number
  /** How long each answer takes, so a spinner is seen. */
  delayMs?: number
}

/**
 * A transcriber with no speech service behind it, for stories, demos and tests. It hears nothing:
 * it answers with the opening of `script`, as many words as the audio is long, so a live take
 * visibly fills in while the person speaks and the final text is the same words the preview showed.
 * The length is read off the blob's size as 16 kHz mono 16-bit WAV, which is what `Chat` sends.
 */
export function fakeTranscriber(script: string, options: FakeTranscriberOptions = {}): Transcriber {
  const { wordsPerSecond = 2.5, delayMs = 250 } = options
  const words = script.split(/\s+/).filter(Boolean)
  return (audio, request) =>
    new Promise((resolve, reject) => {
      const seconds = Math.max(0, audio.size - 44) / 32000
      const timer = setTimeout(
        () => resolve(words.slice(0, Math.round(seconds * wordsPerSecond)).join(' ')),
        delayMs,
      )
      request?.signal?.addEventListener('abort', () => {
        clearTimeout(timer)
        reject(new DOMException('Aborted', 'AbortError'))
      })
    })
}
