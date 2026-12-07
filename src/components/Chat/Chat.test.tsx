import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChatAdapter, ChatMessage } from '../../adapters'
import { fakeChat } from '../../adapters/fake'
import { Chat } from './Chat'
import * as examples from './Chat.examples'

/** An adapter the test drives by hand, so a "new message" is one explicit call. */
function scriptedChat(initial: ChatMessage[] = []) {
  const messages = [...initial]
  const listeners = new Set<(messages: ChatMessage[]) => void>()
  const sent: { text: string; attachments?: unknown }[] = []

  const adapter: ChatAdapter = {
    async history() {
      return [...messages]
    },
    async send(text, attachments) {
      sent.push({ text, attachments })
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }

  return {
    adapter,
    sent,
    push(message: ChatMessage) {
      messages.push(message)
      act(() => {
        for (const listener of listeners) listener([...messages])
      })
    },
  }
}

/** jsdom lays nothing out, so the feed is given the geometry the pinning rule reads. */
function measureFeed(scrollHeight: number, clientHeight: number) {
  const feed = screen.getByRole('log')
  Object.defineProperty(feed, 'scrollHeight', { value: scrollHeight, configurable: true })
  Object.defineProperty(feed, 'clientHeight', { value: clientHeight, configurable: true })
  return feed
}

/** Lets the adapter's `history()` promise land, so no state update escapes `act`. */
const flush = () => act(async () => {})

const agentMessage = (id: string, text: string): ChatMessage => ({
  id,
  role: 'agent',
  text,
  at: '2026-09-10T09:30:00Z',
})

describe('Chat', () => {
  it('renders every documented example without crashing', async () => {
    for (const example of examples.chatExamples) {
      const { unmount } = render(<Chat {...example.props} />)
      await flush()
      unmount()
    }
  })

  it('sends the draft on Enter and clears the composer', async () => {
    const script = scriptedChat()
    render(<Chat config={{}} adapters={{ chat: script.adapter }} />)

    const composer = screen.getByRole('textbox')
    await userEvent.type(composer, 'is the Kona wheel done?{Enter}')

    expect(script.sent).toEqual([{ text: 'is the Kona wheel done?', attachments: undefined }])
    expect(composer).toHaveValue('')
  })

  it('breaks the line on Shift+Enter instead of sending', async () => {
    const script = scriptedChat()
    render(<Chat config={{}} adapters={{ chat: script.adapter }} />)

    const composer = screen.getByRole('textbox')
    await userEvent.type(composer, 'first line{Shift>}{Enter}{/Shift}second line')

    expect(script.sent).toEqual([])
    expect(composer).toHaveValue('first line\nsecond line')
  })

  it('follows a new message while the reader is at the bottom', async () => {
    const script = scriptedChat([agentMessage('m-1', 'Morning.')])
    render(<Chat config={{}} adapters={{ chat: script.adapter }} />)
    await flush()

    const feed = measureFeed(500, 100)
    script.push(agentMessage('m-2', 'Ticket #4185 is waiting on seals.'))

    expect(feed.scrollTop).toBe(500)
  })

  it('leaves the scroll alone once the reader has scrolled up', async () => {
    const script = scriptedChat([agentMessage('m-1', 'Morning.')])
    render(<Chat config={{}} adapters={{ chat: script.adapter }} />)
    await flush()

    const feed = measureFeed(500, 100)
    feed.scrollTop = 40
    act(() => {
      feed.dispatchEvent(new Event('scroll', { bubbles: true }))
    })

    script.push(agentMessage('m-2', 'Ticket #4185 is waiting on seals.'))

    expect(feed.scrollTop).toBe(40)
  })

  it('shows the agent thinking once it has taken the turn but written nothing', async () => {
    const script = scriptedChat([agentMessage('m-1', 'Morning.')])
    render(<Chat config={{ agentName: 'Golem' }} adapters={{ chat: script.adapter }} />)
    await flush()

    expect(screen.queryByText('Golem is thinking…')).not.toBeInTheDocument()

    script.push({ id: 'm-2', role: 'agent', text: '', at: '2026-09-10T09:31:00Z', streaming: true })

    expect(screen.getByText('Golem is thinking…')).toBeInTheDocument()
  })

  it('streams a reply into one bubble that grows', async () => {
    const reply = 'Rebuilt the wheel and put it back on the rack.'
    const adapter = fakeChat([], { replies: [reply], tokenDelayMs: 50 })
    render(<Chat config={{ agentName: 'Golem' }} adapters={{ chat: adapter }} />)

    await userEvent.type(screen.getByRole('textbox'), 'wheel?{Enter}')

    // Caught mid-flight: one agent bubble, still marked streaming, already carrying part of the text.
    await waitFor(() => {
      const mid = document.querySelectorAll('[data-golem-chat-message="agent"][data-streaming]')
      expect(mid).toHaveLength(1)
      expect(mid[0]!.textContent).not.toBe('')
    })

    await waitFor(() => {
      const bubbles = document.querySelectorAll('[data-golem-chat-message="agent"]')
      expect(bubbles).toHaveLength(1)
      expect(bubbles[0]).toHaveTextContent(reply)
      expect(bubbles[0]).not.toHaveAttribute('data-streaming')
    })
  })

  it('keeps an adapter pending message visible until its acknowledgement replaces it', async () => {
    const messages: ChatMessage[] = []
    const listeners = new Set<(next: ChatMessage[]) => void>()
    let acknowledge!: () => void
    let loadHistory!: (messages: ChatMessage[]) => void
    const adapter: ChatAdapter = {
      history() {
        return new Promise<ChatMessage[]>((resolve) => {
          loadHistory = resolve
        })
      },
      send(text) {
        messages.push({
          id: 'm-send',
          role: 'user',
          text,
          at: '2026-09-10T09:30:00Z',
          delivery: 'pending',
        })
        listeners.forEach((listener) => listener([...messages]))
        return new Promise<void>((resolve) => {
          acknowledge = resolve
        })
      },
      subscribe(listener) {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
    }
    render(<Chat config={{}} adapters={{ chat: adapter }} />)

    await userEvent.type(screen.getByRole('textbox'), 'Please hold the blue Kona frame.{Enter}')
    expect(screen.getByRole('status')).toHaveTextContent('Sending')
    expect(screen.queryByText('Golem is thinking…')).not.toBeInTheDocument()

    await act(async () => loadHistory([]))
    expect(screen.getByRole('status')).toHaveTextContent('Sending')

    act(() => {
      messages[0] = { ...messages[0]!, delivery: undefined }
      listeners.forEach((listener) => listener([...messages]))
      acknowledge()
    })
    expect(document.querySelectorAll('[data-golem-chat-message="user"]')).toHaveLength(1)
    expect(screen.queryByText('Sending')).not.toBeInTheDocument()
  })

  it('shows a history error without replacing a live conversation', async () => {
    const messages = [agentMessage('m-live', 'The blue Kona frame is held.')]
    let update!: (messages: ChatMessage[]) => void
    const adapter: ChatAdapter = {
      history: async () => {
        throw new Error('Conversation is unavailable.')
      },
      async send() {},
      subscribe(listener) {
        update = listener
        listener(messages)
        return () => {}
      },
    }
    render(<Chat config={{}} adapters={{ chat: adapter }} />)

    expect(await screen.findByRole('alert')).toHaveTextContent('Conversation is unavailable.')
    expect(screen.getByText('The blue Kona frame is held.')).toBeInTheDocument()

    act(() => update(messages))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('retains failed messages, retries them when supported, and catches rejected work', async () => {
    const retry = vi.fn(async () => {
      throw new Error('Still offline.')
    })
    let rejectSend!: (error: Error) => void
    const adapter: ChatAdapter = {
      async history() {
        return [
          {
            id: 'm-failed',
            role: 'user',
            text: 'Please call me back.',
            at: '2026-09-10T09:30:00Z',
            delivery: 'failed',
          },
        ]
      },
      send() {
        return new Promise<void>((_resolve, reject) => {
          rejectSend = reject
        })
      },
      retry,
      subscribe: () => () => {},
    }
    render(<Chat config={{}} adapters={{ chat: adapter }} />)
    await flush()

    expect(screen.getByText('Please call me back.')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Not sent')
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Still offline.'))
    expect(retry).toHaveBeenCalledWith('m-failed')

    await userEvent.type(screen.getByRole('textbox'), 'A first draft')
    await userEvent.click(screen.getByRole('button', { name: 'Send' }))
    await userEvent.type(screen.getByRole('textbox'), 'A newer draft')
    act(() => rejectSend(new Error('Offline.')))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Offline.'))
    expect(screen.getByRole('textbox')).toHaveValue('A newer draft')
  })

  it('sends what a hosted attach slot staged, and takes the paperclip away', async () => {
    const { adapter, sent } = scriptedChat()
    render(
      <Chat
        config={{ placeholder: 'Ask Golem…' }}
        adapters={{ chat: adapter }}
        attach={(stage) => (
          <button
            type="button"
            onClick={() => stage([{ id: 'f-3', name: 'fork-seals.jpg', size: 2048 }])}
          >
            Pick a file
          </button>
        )}
      />,
    )
    await act(async () => {})

    // The slot replaces the built-in paperclip rather than sitting beside it.
    expect(screen.queryByRole('button', { name: 'Attach a file' })).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Pick a file' }))
    await userEvent.type(screen.getByLabelText('Ask Golem…'), 'here are the fork photos')
    await userEvent.click(screen.getByRole('button', { name: 'Send' }))

    expect(sent).toHaveLength(1)
    expect(sent[0]!.attachments).toEqual([{ id: 'f-3', name: 'fork-seals.jpg', size: 2048 }])
  })

  it('hands a pasted screenshot to the attach slot and keeps it out of the draft', async () => {
    const { adapter } = scriptedChat()
    const seen: (File[] | undefined)[] = []
    render(
      <Chat
        config={{ placeholder: 'Ask Golem…' }}
        adapters={{ chat: adapter }}
        attach={(_stage, pasted) => {
          seen.push(pasted)
          return null
        }}
      />,
    )
    await act(async () => {})

    const shot = new File([new Uint8Array([1, 2, 3])], 'image.png', { type: 'image/png' })
    const box = screen.getByLabelText('Ask Golem…')
    const event = new Event('paste', { bubbles: true, cancelable: true }) as Event & { clipboardData: unknown }
    event.clipboardData = { files: [shot], getData: () => '' }
    act(() => {
      box.dispatchEvent(event)
    })

    expect(seen.at(-1)).toEqual([shot])
    expect(event.defaultPrevented).toBe(true)
    expect(box).toHaveValue('')
  })

  it('stages a pasted file as a chip with the built-in paperclip', async () => {
    const { adapter, sent } = scriptedChat()
    render(<Chat config={{ placeholder: 'Ask Golem…' }} adapters={{ chat: adapter }} />)
    await act(async () => {})

    const shot = new File([new Uint8Array([1, 2, 3])], 'image.png', { type: 'image/png' })
    const event = new Event('paste', { bubbles: true, cancelable: true }) as Event & { clipboardData: unknown }
    event.clipboardData = { files: [shot], getData: () => '' }
    act(() => {
      screen.getByLabelText('Ask Golem…').dispatchEvent(event)
    })
    await userEvent.click(screen.getByRole('button', { name: 'Send' }))

    expect(sent[0]!.attachments).toEqual([expect.objectContaining({ name: 'image.png', size: 3 })])
  })

  it('renders an error card naming every invalid field instead of the conversation', () => {
    render(<Chat {...examples.invalidConfig.props} />)

    const card = screen.getByRole('alert')
    expect(card).toHaveTextContent('placeholder')
    expect(card).toHaveTextContent('maxComposerLines')
    expect(screen.queryByRole('log')).not.toBeInTheDocument()
  })

  it('rejects unknown config fields, so a misspelt option is never silently ignored', () => {
    render(<Chat {...examples.empty.props} config={{ showtimestamps: true } as never} />)
    expect(screen.getByRole('alert')).toHaveTextContent('showtimestamps')
  })
  it('shows Stop on the thinking row only with interrupt, and calls it once', async () => {
    const waiting: ChatMessage = {
      id: 'u-1',
      role: 'user',
      text: 'are you there?',
      at: '2026-09-10T09:16:00Z',
    }
    const stop = () => screen.queryByRole('button', { name: 'Stop the agent' })

    const bare = scriptedChat([waiting])
    const { unmount } = render(<Chat config={{}} adapters={{ chat: bare.adapter }} />)
    await flush()
    expect(screen.getByRole('status')).toHaveTextContent('is thinking')
    expect(stop()).toBeNull()
    unmount()

    let settle!: () => void
    const interrupt = vi.fn(() => new Promise<void>((resolve) => (settle = resolve)))
    const chat = scriptedChat([waiting])
    chat.adapter.interrupt = interrupt
    render(<Chat config={{}} adapters={{ chat: chat.adapter }} />)
    await flush()
    await userEvent.click(stop()!)
    expect(interrupt).toHaveBeenCalledTimes(1)
    expect(stop()).toBeDisabled()
    act(() => settle())
    await waitFor(() => expect(stop()).toBeEnabled())

    chat.push({ id: 'a-1', role: 'agent', text: 'Here.', at: '2026-09-10T09:16:05Z' })
    expect(stop()).toBeNull()
  })

  describe('slash commands', () => {
    const commands = [
      { name: '/reset', description: 'Start a new conversation' },
      {
        name: '/model',
        description: 'Switch model',
        args: [
          { value: 'opus', description: 'slow' },
          { value: 'sonnet', description: 'balanced' },
        ],
      },
    ]
    const picker = () => screen.queryByRole('listbox', { name: 'Slash commands' })
    const selectedName = () =>
      screen.getByRole('option', { selected: true }).querySelector('span')!.textContent

    function slashChat() {
      const script = scriptedChat()
      const runCommand = vi.fn(async (line: string) =>
        line === '/reset' ? 'Conversation cleared.' : `Ran ${line}.`,
      )
      script.adapter.commands = async () => commands
      script.adapter.runCommand = runCommand
      return { ...script, runCommand }
    }

    it('opens on a leading slash, moves with the arrows, closes on Escape', async () => {
      render(<Chat config={{}} adapters={{ chat: slashChat().adapter }} />)
      const composer = screen.getByRole('textbox')
      expect(picker()).toBeNull()

      await userEvent.type(composer, '/')
      await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(2))
      expect(selectedName()).toBe('/reset')
      await userEvent.keyboard('{ArrowDown}')
      expect(selectedName()).toBe('/model')
      await userEvent.keyboard('{ArrowDown}')
      expect(selectedName()).toBe('/reset')
      await userEvent.keyboard('{ArrowUp}')
      expect(selectedName()).toBe('/model')

      await userEvent.keyboard('{Escape}')
      expect(picker()).toBeNull()
      await userEvent.type(composer, 'r')
      await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(1))
      expect(selectedName()).toBe('/reset')
    })

    it('completes a command with Tab and keeps completing its argument', async () => {
      render(<Chat config={{}} adapters={{ chat: slashChat().adapter }} />)
      const composer = screen.getByRole('textbox')

      await userEvent.type(composer, '/mo')
      await waitFor(() => expect(selectedName()).toBe('/model'))
      await userEvent.keyboard('{Tab}')
      // The command wants an argument, so the pick leaves a trailing space and the values open.
      expect(composer).toHaveValue('/model ')
      await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(2))
      expect(selectedName()).toBe('opus')
      await userEvent.type(composer, 'so')
      expect(screen.getAllByRole('option')).toHaveLength(1)
      await userEvent.keyboard('{Enter}')
      expect(composer).toHaveValue('/model sonnet')
      expect(picker()).toBeNull()
    })

    it('routes a sent slash line to runCommand and renders it and the reply as system rows', async () => {
      const chat = slashChat()
      render(<Chat config={{}} adapters={{ chat: chat.adapter }} />)
      const composer = screen.getByRole('textbox')

      await userEvent.type(composer, '/reset')
      await waitFor(() => expect(picker()).not.toBeNull())
      await userEvent.keyboard('{Enter}') // picks /reset, which closes the picker
      expect(composer).toHaveValue('/reset')
      await userEvent.keyboard('{Enter}') // sends
      expect(chat.runCommand).toHaveBeenCalledWith('/reset')
      expect(chat.sent).toEqual([])
      expect(composer).toHaveValue('')

      await waitFor(() => expect(screen.getByText('Conversation cleared.')).toBeInTheDocument())
      const rows = document.querySelectorAll('[data-golem-chat-message="system"]')
      expect([...rows].map((row) => row.textContent)).toEqual(['/reset', 'Conversation cleared.'])
      expect(document.querySelector('[data-golem-chat-message="user"]')).toBeNull()
      expect(screen.queryByRole('status')).toBeNull()
    })

    it('shows a rejected command in the error strip', async () => {
      const chat = slashChat()
      chat.runCommand.mockRejectedValueOnce(new Error('Unknown command: /nope'))
      render(<Chat config={{}} adapters={{ chat: chat.adapter }} />)

      await userEvent.type(screen.getByRole('textbox'), '/nope{Enter}')
      await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Unknown command'))
    })

    it('treats a slash line as text without commands on the adapter', async () => {
      const script = scriptedChat()
      render(<Chat config={{}} adapters={{ chat: script.adapter }} />)
      await userEvent.type(screen.getByRole('textbox'), '/reset{Enter}')
      expect(picker()).toBeNull()
      expect(script.sent).toEqual([{ text: '/reset', attachments: undefined }])
    })
  })

  describe('the microphone', () => {
    const mic = () => screen.queryByRole('button', { name: 'Speak' })

    /** Gives jsdom the two browser objects the button needs, and hands back the recorder it made. */
    function stubMedia() {
      const track = { stop: vi.fn() }
      const getUserMedia = vi.fn().mockResolvedValue({ getTracks: () => [track] })
      Object.defineProperty(navigator, 'mediaDevices', {
        value: { getUserMedia },
        configurable: true,
      })
      const made: { stop: () => void; start: () => void; onstop?: () => void }[] = []
      class FakeRecorder {
        mimeType = 'audio/webm'
        ondataavailable: ((event: { data: Blob }) => void) | null = null
        onstop: (() => void) | null = null
        constructor() {
          made.push(this as unknown as (typeof made)[number])
        }
        start() {}
        stop() {
          this.ondataavailable?.({ data: new Blob(['x']) })
          this.onstop?.()
        }
        static isTypeSupported() {
          return true
        }
      }
      vi.stubGlobal('MediaRecorder', FakeRecorder)
      return { made, getUserMedia }
    }

    afterEach(() => {
      vi.unstubAllGlobals()
      Reflect.deleteProperty(navigator, 'mediaDevices')
    })

    it('renders no button without a transcribe prop', async () => {
      stubMedia()
      render(<Chat config={{}} adapters={{ chat: scriptedChat().adapter }} />)
      await flush()
      expect(mic()).toBeNull()
    })

    it('renders no button when the browser has no microphone', async () => {
      render(
        <Chat
          config={{}}
          adapters={{ chat: scriptedChat().adapter }}
          transcribe={async () => 'never asked for'}
        />,
      )
      await flush()
      expect(mic()).toBeNull()
    })

    it('records, transcribes, and appends the text to the draft', async () => {
      const { made } = stubMedia()
      const transcribe = vi.fn().mockResolvedValue('trued and back on')
      render(
        <Chat config={{}} adapters={{ chat: scriptedChat().adapter }} transcribe={transcribe} />,
      )
      await flush()
      const composer = screen.getByRole('textbox')
      await userEvent.type(composer, 'the Kona wheel is')

      await userEvent.click(mic()!)
      await waitFor(() => expect(made).toHaveLength(1))
      await act(async () => made[0]!.stop())

      await waitFor(() => expect(composer).toHaveValue('the Kona wheel is trued and back on'))
      expect(transcribe).toHaveBeenCalledOnce()
      expect(transcribe.mock.calls[0]![0]).toBeInstanceOf(Blob)
      // Nothing is sent by itself: the person still presses Send.
      expect(screen.queryByRole('alert')).toBeNull()
    })

    it('shows a rejected transcription in the error strip and clears it on the next keystroke', async () => {
      const { made } = stubMedia()
      render(
        <Chat
          config={{}}
          adapters={{ chat: scriptedChat().adapter }}
          transcribe={() => Promise.reject(new Error('Speech service is down.'))}
        />,
      )
      await flush()
      await userEvent.click(mic()!)
      await waitFor(() => expect(made).toHaveLength(1))
      await act(async () => made[0]!.stop())

      await waitFor(() =>
        expect(screen.getByRole('alert')).toHaveTextContent('Speech service is down.'),
      )
      await userEvent.type(screen.getByRole('textbox'), 'a')
      expect(screen.queryByRole('alert')).toBeNull()
    })
  })
})
