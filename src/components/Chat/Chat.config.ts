import { z } from 'zod'

const labelsSchema = z
  .object({
    send: z.string().min(1).default('Send'),
    attach: z.string().min(1).default('Attach a file'),
    stop: z.string().min(1).default('Stop and edit'),
    edit: z.string().min(1).default('Edit'),
    discard: z.string().min(1).default('Discard this take'),
    resize: z.string().min(1).default('Drag to resize, tap to toggle'),
    listening: z.string().min(1).default('Listening…'),
    transcribing: z.string().min(1).default('Transcribing…'),
    notTranscribed: z.string().min(1).default('Not transcribed'),
    landed: z.string().min(1).default('In the text'),
    nothingHeard: z.string().min(1).default('Nothing was heard.'),
    micRefused: z.string().min(1).default('The microphone could not be opened.'),
  })
  .strict()

export const chatConfigSchema = z
  .object({
    placeholder: z
      .string()
      .min(1)
      .default('Message the agent…')
      .describe('Ghost text in the empty composer. Say what this agent is good for.'),
    emptyState: z
      .string()
      .min(1)
      .default('No messages yet.')
      .describe('One line shown in place of the message list before the first message exists.'),
    agentName: z
      .string()
      .min(1)
      .default('Agent')
      .describe('Label above each agent bubble, and the name in the thinking indicator.'),
    userName: z
      .string()
      .min(1)
      .default('You')
      .describe('Label above each of the reader’s own bubbles.'),
    markdown: z
      .boolean()
      .default(true)
      .describe(
        'Whether agent messages render as markdown — bold, lists, links, code. Turn it off for an agent that answers in plain prose, and the text renders verbatim.',
      ),
    showTimestamps: z
      .boolean()
      .default(false)
      .describe('Whether each bubble carries the time it was sent, as HH:MM in UTC.'),
    micLabel: z
      .string()
      .min(1)
      .default('Speak')
      .describe(
        'Names the microphone button at rest, as its tooltip and its aria-label. Only ever seen when the app hands Chat a `transcribe` function.',
      ),
    labels: labelsSchema
      .prefault({})
      .describe(
        'Every other word the composer shows or reads aloud, so an app names them in its own language. Buttons: `send`, `attach`, `stop` (the mic while a take is on) with `edit` as the caption under it, `discard`, and `resize` (the grabber). A take in progress: `listening` (ghost text until the first words arrive), `transcribing`, `notTranscribed` (the transcriber rejected; send or stop asks again), `landed` (the text is in the field). One-line errors: `nothingHeard` and `micRefused`. Any subset; the rest keep their English defaults.',
      ),
    maxComposerLines: z
      .number()
      .int()
      .min(1)
      .max(20)
      .default(6)
      .describe(
        'How many lines the resting composer grows to as the reader types. Past it the field scrolls; dragging the grabber is how it gets taller than that.',
      ),
    followKeyboard: z
      .boolean()
      .default(true)
      .describe(
        'Whether Chat pins itself to the visible viewport while a phone keyboard is up, so the composer sits on the keyboard and the newest message stays in sight. Turn it off in an app that already resizes its page for the keyboard.',
      ),
  })
  .strict()

export type ChatConfig = z.output<typeof chatConfigSchema>
export type ChatConfigInput = z.input<typeof chatConfigSchema>
