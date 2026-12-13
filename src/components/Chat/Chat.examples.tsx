import type { GolemProps } from '../../abi'
import { fakeChat } from '../../adapters/fake'
import { fakeTranscriber } from '../shared/fakeTranscriber'
import type { ChatAdapter, ChatMessage } from '../../adapters'
import type { ChatAdapters, ChatSlots } from './Chat'
import type { ChatConfigInput } from './Chat.config'

export type ChatProps = GolemProps<ChatConfigInput, ChatAdapters, ChatSlots>

export interface ChatExample {
  name: string
  summary: string
  props: ChatProps
  /** Width the example is meant to be seen at; the column is narrow wherever it is used. */
  viewportWidth: number
}

/**
 * Adapters are built once, at module load, so the props identity is stable: a component handed a
 * new adapter on every render would re-subscribe — and re-play the stream — on every render.
 */

/** A conversation frozen at one instant: history and nothing after it. Stories need a still frame. */
function frozenChat(
  messages: ChatMessage[],
  retry?: (messageId: string) => Promise<void>,
  interrupt?: () => Promise<void>,
): ChatAdapter {
  return {
    async history() {
      return messages
    },
    async send() {},
    ...(retry ? { retry } : {}),
    ...(interrupt ? { interrupt } : {}),
    subscribe: () => () => {},
  }
}

const conversation: ChatMessage[] = [
  {
    id: 'm-1',
    role: 'user',
    text: 'the Rockhopper fork is still waiting on seals — what do I tell the customer?',
    at: '2026-09-10T09:12:00Z',
  },
  {
    id: 'm-2',
    role: 'agent',
    text: 'The **SKF kit** is quoted for Thursday. I would say:\n\n- parts land Thursday\n- bench time Friday morning\n- ready for collection Friday afternoon\n\nWant me to text that to her?',
    at: '2026-09-10T09:13:00Z',
  },
  {
    id: 'm-3',
    role: 'user',
    text: 'yes, and put the photos on the ticket',
    at: '2026-09-10T09:14:00Z',
    attachments: [
      { id: 'a-1', name: 'rockhopper-fork-seals.jpg', size: 2_202_009 },
      { id: 'a-2', name: 'supplier-quote-2211.pdf', size: 327_680 },
    ],
  },
  {
    id: 'm-4',
    role: 'agent',
    text: 'Sent, and both files are on ticket #4185.',
    at: '2026-09-10T09:14:00Z',
  },
]

const emptyAdapters: ChatAdapters = { chat: frozenChat([]) }
const conversationAdapters: ChatAdapters = { chat: frozenChat(conversation) }
const streamingAdapters: ChatAdapters = {
  chat: frozenChat([
    ...conversation,
    {
      id: 'm-5',
      role: 'user',
      text: 'and what is left on the bench today?',
      at: '2026-09-10T09:20:00Z',
    },
    {
      id: 'm-6',
      role: 'agent',
      text: 'Two jobs. The Kona rear wheel is on the stand and the',
      at: '2026-09-10T09:20:00Z',
      streaming: true,
    },
  ]),
}

/** A neutral send that visibly moves through pending, failed, and retry-confirmed states. */
function deliveryChat(): ChatAdapter {
  const messages: ChatMessage[] = []
  const listeners = new Set<(messages: ChatMessage[]) => void>()
  let nextId = 1
  const emit = () => listeners.forEach((listener) => listener([...messages]))

  return {
    async history() {
      return [...messages]
    },
    async send(text, attachments) {
      const id = `delivery-${nextId++}`
      messages.push({
        id,
        role: 'user',
        text,
        at: new Date().toISOString(),
        attachments,
        delivery: 'pending',
      })
      emit()
      setTimeout(() => {
        const index = messages.findIndex((message) => message.id === id)
        if (index >= 0) messages[index] = { ...messages[index]!, delivery: 'failed' }
        emit()
      }, 500)
    },
    async retry(messageId) {
      const index = messages.findIndex((message) => message.id === messageId)
      if (index >= 0) messages[index] = { ...messages[index]!, delivery: undefined }
      emit()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

const deliveryAdapters: ChatAdapters = { chat: deliveryChat() }

/** Every bubble state at once, frozen: agent, user, pending, failed, and the typing row with Stop. */
const statesAdapters: ChatAdapters = {
  chat: frozenChat(
    [
      ...conversation.slice(0, 2),
      {
        id: 's-1',
        role: 'user',
        text: 'tell her Friday then',
        at: '2026-09-10T09:15:00Z',
        delivery: 'pending',
      },
      {
        id: 's-2',
        role: 'user',
        text: 'and add the quote to the ticket',
        at: '2026-09-10T09:15:00Z',
        delivery: 'failed',
      },
      { id: 's-3', role: 'user', text: 'are you there?', at: '2026-09-10T09:16:00Z' },
    ],
    async () => {},
    async () => {},
  ),
}

/** The one adapter that really runs: it echoes, then streams its reply word by word. */
const liveAdapters: ChatAdapters = {
  chat: fakeChat(conversation.slice(0, 2), {
    replies: ['Texted her, and the ticket now says Friday afternoon.'],
    tokenDelayMs: 40,
  }),
}

export const conversationExample: ChatExample = {
  name: 'A conversation',
  summary: 'Markdown in the agent’s reply, attachments as chips on the reader’s.',
  viewportWidth: 380,
  props: { config: { agentName: 'Golem', userName: 'Nadia' }, adapters: conversationAdapters },
}

export const empty: ChatExample = {
  name: 'Empty',
  summary: 'Before the first message: the empty-state line, and the composer at rest on one line.',
  viewportWidth: 380,
  props: {
    config: {
      emptyState: 'Ask about a ticket, a customer or the day’s report.',
      placeholder: 'Message Golem…',
    },
    adapters: emptyAdapters,
  },
}

export const streaming: ChatExample = {
  name: 'Streaming',
  summary: 'A reply half written: one bubble whose text is still growing, with a caret.',
  viewportWidth: 380,
  props: { config: { agentName: 'Golem', userName: 'Nadia' }, adapters: streamingAdapters },
}

export const delivery: ChatExample = {
  name: 'Delivery states',
  summary:
    'Send a neutral message to watch Sending become Not sent, then Retry confirm the same bubble.',
  viewportWidth: 380,
  props: { config: { agentName: 'Golem', userName: 'Nadia' }, adapters: deliveryAdapters },
}

export const states: ChatExample = {
  name: 'Every state',
  summary:
    'Agent and user bubbles, a pending send, a failed one with Retry, and the typing row with its Stop pill.',
  viewportWidth: 380,
  props: {
    config: { agentName: 'Golem', userName: 'Nadia', showTimestamps: true },
    adapters: statesAdapters,
  },
}

export const withTimestamps: ChatExample = {
  name: 'With timestamps',
  summary: 'Every bubble labelled with who said it and when, in UTC.',
  viewportWidth: 380,
  props: {
    config: { agentName: 'Golem', userName: 'Nadia', showTimestamps: true },
    adapters: conversationAdapters,
  },
}

export const live: ChatExample = {
  name: 'Live',
  summary: 'On the fake adapter: send something and the answer streams in word by word.',
  viewportWidth: 380,
  props: {
    config: { agentName: 'Golem', userName: 'Nadia', placeholder: 'Message Golem…' },
    adapters: liveAdapters,
  },
}

/** Slash commands on the fake adapter: `/reset` takes nothing, `/model` completes its one argument. */
const slashAdapters: ChatAdapters = {
  chat: fakeChat(conversation.slice(0, 2), {
    replies: ['On it.'],
    tokenDelayMs: 40,
    commands: [
      { name: '/reset', description: 'Start a new conversation' },
      {
        name: '/model',
        description: 'Switch the model the agent answers with',
        args: [
          { value: 'opus', description: 'Slower, most capable' },
          { value: 'sonnet', description: 'The everyday balance' },
          { value: 'haiku', description: 'Fastest, for short answers' },
        ],
      },
    ],
  }),
}

export const slashCommands: ChatExample = {
  name: 'Answer with a slash command',
  summary:
    'Type `/` and the picker lists what the adapter honours: `/reset` runs as is, `/model` keeps completing its argument. Both the line and its reply land as system rows.',
  viewportWidth: 380,
  props: {
    config: {
      agentName: 'Golem',
      userName: 'Nadia',
      placeholder: 'Message Golem, or / for a command',
    },
    adapters: slashAdapters,
  },
}

/** No speech service: the kit's fake writes this line, a few words for each second spoken. */
const scriptedTranscribe = fakeTranscriber(
  'The Kona rear wheel is trued and back on the bike. Tell her it is ready to collect after four, and add the spoke I replaced to the ticket.',
)

export const dictation: ChatExample = {
  name: 'Dictation',
  summary:
    'With a `transcribe` function and a browser that has a microphone, the centre control is a mic. Tap it and speak: the sheet lifts and the words arrive at the caret, in the same field. ✕ discards, ■ keeps the text for editing, ↑ sends. This one runs the kit\u2019s `fakeTranscriber`, which writes a scripted line.',
  viewportWidth: 380,
  props: {
    config: { agentName: 'Golem', userName: 'Nadia', placeholder: 'Message Golem, or speak…' },
    adapters: conversationAdapters,
    transcribe: scriptedTranscribe,
  },
}

export const localized: ChatExample = {
  name: 'Labels in another language',
  summary:
    'Every word the composer shows or reads aloud comes from `placeholder`, `micLabel` and `labels`, so an app names them in its own language. Here, Portuguese.',
  viewportWidth: 380,
  props: {
    config: {
      agentName: 'Golem',
      userName: 'Nadia',
      placeholder: 'Escreva ou fale…',
      emptyState: 'Nenhuma mensagem ainda.',
      micLabel: 'Ditar',
      labels: {
        send: 'Enviar',
        attach: 'Anexar um arquivo',
        stop: 'Parar e editar',
        edit: 'Editar',
        discard: 'Descartar',
        resize: 'Arraste para redimensionar',
        listening: 'Ouvindo…',
        transcribing: 'Transcrevendo…',
        notTranscribed: 'Não transcrito',
        landed: 'No texto',
        nothingHeard: 'Nada foi ouvido.',
        micRefused: 'Não foi possível abrir o microfone.',
      },
    },
    adapters: emptyAdapters,
    transcribe: scriptedTranscribe,
  },
}

export const invalidConfig: ChatExample = {
  name: 'Invalid config',
  summary: 'An empty placeholder and a composer taller than the maximum: both fields are named.',
  viewportWidth: 380,
  props: {
    config: { placeholder: '', maxComposerLines: 40 } as unknown as ChatConfigInput,
    adapters: conversationAdapters,
  },
}

export const chatExamples = [
  conversationExample,
  empty,
  streaming,
  delivery,
  states,
  withTimestamps,
  live,
  slashCommands,
  dictation,
  localized,
  invalidConfig,
]
