import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChatAdapter, ChatMessage } from '../../adapters'
import { fakeChat } from '../../adapters/fake'
import { stubMicrophone } from '../../test/fakeMicrophone'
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

  it('sends what a hosted attach slot staged, from the row the paperclip opens', async () => {
    const { adapter, sent } = scriptedChat()
    const opened = vi.fn()
    render(
      <Chat
        config={{ placeholder: 'Ask Golem…' }}
        adapters={{ chat: adapter }}
        attach={(stage) => (
          <>
            <input type="file" aria-label="Shop files" onClick={opened} />
            <button
              type="button"
              onClick={() => stage([{ id: 'f-3', name: 'fork-seals.jpg', size: 2048 }])}
            >
              Pick a file
            </button>
          </>
        )}
      />,
    )
    await act(async () => {})

    // The slot's row is put away at rest, so the composer is one line; the paperclip opens it, and
    // with it the slot's own file input.
    expect(screen.queryByRole('button', { name: 'Pick a file' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Attach a file' }))
    expect(opened).toHaveBeenCalledOnce()

    await userEvent.click(screen.getByRole('button', { name: 'Pick a file' }))
    await userEvent.type(screen.getByLabelText('Ask Golem…'), 'here are the fork photos')
    await userEvent.click(screen.getByRole('button', { name: 'Send' }))

    expect(sent).toHaveLength(1)
    expect(sent[0]!.attachments).toEqual([{ id: 'f-3', name: 'fork-seals.jpg', size: 2048 }])
    // Sent: the row is put away again.
    expect(screen.queryByRole('button', { name: 'Pick a file' })).not.toBeInTheDocument()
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

  describe('the sheet', () => {
    const sheet = () => document.querySelector<HTMLElement>('[data-golem-chat-sheet]')!

    it('is one line at rest, and opens once the field holds something', async () => {
      render(<Chat config={{}} adapters={{ chat: scriptedChat().adapter }} />)
      await flush()
      expect(sheet()).toHaveAttribute('data-compact', '1')

      await userEvent.type(screen.getByRole('textbox'), 'a')
      expect(sheet()).toHaveAttribute('data-compact', '0')
    })

    it('sizes against the chat container: a tap lifts it to 60%, a drag takes the nearest stop', async () => {
      const { container } = render(<Chat config={{}} adapters={{ chat: scriptedChat().adapter }} />)
      await flush()
      const chat = container.querySelector('[data-golem-component="Chat"]')!
      Object.defineProperty(chat, 'offsetHeight', { value: 800, configurable: true })
      const grab = screen.getByRole('separator', { name: 'Drag to resize, tap to toggle' })

      fireEvent.pointerDown(grab, { clientY: 700 })
      fireEvent.pointerUp(grab)
      expect(sheet()).toHaveAttribute('data-manual', '1')
      expect(sheet().style.getPropertyValue('--sheet-h')).toBe('480px')

      // The next tap puts it back to resting.
      fireEvent.pointerDown(grab, { clientY: 700 })
      fireEvent.pointerUp(grab)
      expect(sheet()).toHaveAttribute('data-manual', '0')

      // Dragged up 330px from nothing (jsdom lays nothing out): 10px off the 40% stop, so it takes it.
      fireEvent.pointerDown(grab, { clientY: 700 })
      fireEvent.pointerMove(grab, { clientY: 370 })
      expect(sheet().style.getPropertyValue('--sheet-h')).toBe('330px')
      fireEvent.pointerUp(grab)
      expect(sheet().style.getPropertyValue('--sheet-h')).toBe('320px')

      // Sending puts it back to resting.
      await userEvent.type(screen.getByRole('textbox'), 'done{Enter}')
      expect(sheet()).toHaveAttribute('data-manual', '0')
    })

    it('pins the chat to the visible viewport while a keyboard is up under the field', async () => {
      const viewport = Object.assign(new EventTarget(), { width: 390, height: 844, offsetTop: 0, scale: 1 })
      vi.stubGlobal('visualViewport', viewport)
      try {
        const { container } = render(<Chat config={{}} adapters={{ chat: scriptedChat().adapter }} />)
        await flush()
        const chat = container.querySelector<HTMLElement>('[data-golem-component="Chat"]')!
        const resize = (height: number) =>
          act(() => {
            viewport.height = height
            viewport.dispatchEvent(new Event('resize'))
          })

        // Shorter with nothing focused is a window being resized, not a keyboard.
        resize(508)
        expect(chat).not.toHaveAttribute('data-kb')

        resize(844)
        await userEvent.click(screen.getByRole('textbox'))
        resize(508)
        expect(chat).toHaveAttribute('data-kb', '1')
        expect(chat.style.getPropertyValue('--chat-vvh')).toBe('508px')

        resize(844)
        expect(chat).not.toHaveAttribute('data-kb')
      } finally {
        vi.unstubAllGlobals()
      }
    })

    it('leaves the page alone with followKeyboard off', async () => {
      const viewport = Object.assign(new EventTarget(), { width: 390, height: 844, offsetTop: 0, scale: 1 })
      vi.stubGlobal('visualViewport', viewport)
      try {
        const { container } = render(
          <Chat config={{ followKeyboard: false }} adapters={{ chat: scriptedChat().adapter }} />,
        )
        await flush()
        await userEvent.click(screen.getByRole('textbox'))
        act(() => {
          viewport.height = 508
          viewport.dispatchEvent(new Event('resize'))
        })
        expect(container.querySelector('[data-golem-component="Chat"]')).not.toHaveAttribute('data-kb')
      } finally {
        vi.unstubAllGlobals()
      }
    })
  })

  describe('the microphone', () => {
    const micButton = () => screen.queryByRole('button', { name: 'Speak' })
    const sheet = () => document.querySelector<HTMLElement>('[data-golem-chat-sheet]')!
    let mic: ReturnType<typeof stubMicrophone>

    afterEach(() => {
      mic?.restore()
      Reflect.deleteProperty(navigator, 'mediaDevices')
    })

    /** Taps the mic and waits for the recording to be on, then lets the microphone hear a second. */
    async function startTake() {
      await userEvent.click(micButton()!)
      await waitFor(() => expect(sheet()).toHaveAttribute('data-mic', 'rec'))
      act(() => mic.speak(1))
    }

    it('renders no button without a transcribe prop', async () => {
      mic = stubMicrophone()
      render(<Chat config={{}} adapters={{ chat: scriptedChat().adapter }} />)
      await flush()
      expect(micButton()).toBeNull()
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
      expect(micButton()).toBeNull()
    })

    it('puts the piece at the caret on stop, leaves the caret after it, and sends nothing', async () => {
      mic = stubMicrophone()
      const script = scriptedChat()
      const transcribe = vi.fn().mockResolvedValue('trued and back on')
      render(<Chat config={{}} adapters={{ chat: script.adapter }} transcribe={transcribe} />)
      await flush()
      const composer = screen.getByRole<HTMLTextAreaElement>('textbox')
      await userEvent.type(composer, 'the Kona wheel is ready')
      composer.setSelectionRange(14, 14)

      await startTake()
      // The sheet lifts for the take, and the centre control is the stop button.
      expect(sheet()).toHaveAttribute('data-compact', '0')
      await userEvent.click(screen.getByRole('button', { name: 'Stop and edit' }))

      await waitFor(() => expect(composer).toHaveValue('the Kona wheel trued and back on is ready'))
      expect(composer.selectionStart).toBe(32)
      expect(composer).toHaveFocus()
      expect(screen.getByRole('status')).toHaveTextContent('In the text')
      expect(transcribe).toHaveBeenCalledOnce()
      expect(transcribe.mock.calls[0]![0]).toBeInstanceOf(Blob)
      expect(transcribe.mock.calls[0]![0].type).toBe('audio/wav')
      expect(mic.track.stop).toHaveBeenCalled()
      expect(script.sent).toEqual([])
      expect(screen.queryByRole('alert')).toBeNull()

      // Dictating again lands at the cursor, which the last take left after its piece.
      transcribe.mockResolvedValue('the bike')
      await startTake()
      await userEvent.click(screen.getByRole('button', { name: 'Stop and edit' }))
      await waitFor(() =>
        expect(composer).toHaveValue('the Kona wheel trued and back on the bike is ready'),
      )
    })

    it('writes the live words at the caret in the same field while the take is on', async () => {
      mic = stubMicrophone()
      vi.useFakeTimers()
      try {
        const transcribe = vi.fn().mockResolvedValue('trued and')
        render(
          <Chat config={{}} adapters={{ chat: scriptedChat().adapter }} transcribe={transcribe} />,
        )
        await act(async () => {})
        const composer = screen.getByRole<HTMLTextAreaElement>('textbox')
        fireEvent.change(composer, { target: { value: 'the wheel is. Done' } })
        composer.setSelectionRange(12, 12)

        fireEvent.click(micButton()!)
        await act(() => vi.advanceTimersByTimeAsync(0))
        const mirror = document.querySelector('[data-golem-chat-dictation]')!
        expect(mirror).toHaveTextContent('the wheel is. Done')

        act(() => mic.speak(1))
        await act(() => vi.advanceTimersByTimeAsync(1600))
        // One call per live chunk, and its words stand where the caret was.
        expect(transcribe).toHaveBeenCalledOnce()
        expect(mirror).toHaveTextContent('the wheel is trued and. Done')
        // The draft itself is untouched until the take ends.
        expect(composer).toHaveValue('the wheel is. Done')
      } finally {
        vi.useRealTimers()
      }
    })

    it('sends the draft with the piece in it when the take ends on send', async () => {
      mic = stubMicrophone()
      const script = scriptedChat()
      render(
        <Chat
          config={{}}
          adapters={{ chat: script.adapter }}
          transcribe={async () => 'trued and back on'}
        />,
      )
      await flush()
      const composer = screen.getByRole('textbox')
      await userEvent.type(composer, 'For the Kona ticket:')

      await startTake()
      await userEvent.click(screen.getByRole('button', { name: 'Send' }))

      await waitFor(() =>
        expect(script.sent).toEqual([
          { text: 'For the Kona ticket: trued and back on', attachments: undefined },
        ]),
      )
      expect(composer).toHaveValue('')
      expect(sheet()).toHaveAttribute('data-mic', 'idle')
    })

    it('sends on Enter and discards on Escape while a take is on', async () => {
      mic = stubMicrophone()
      const script = scriptedChat()
      const transcribe = vi.fn().mockResolvedValue('back on the bike')
      render(<Chat config={{}} adapters={{ chat: script.adapter }} transcribe={transcribe} />)
      await flush()
      const composer = screen.getByRole('textbox')
      await userEvent.type(composer, 'keep this')

      await startTake()
      await userEvent.keyboard('{Escape}')
      expect(sheet()).toHaveAttribute('data-mic', 'idle')
      expect(mic.track.stop).toHaveBeenCalled()
      expect(transcribe).not.toHaveBeenCalled()
      expect(composer).toHaveValue('keep this')
      expect(script.sent).toEqual([])

      await startTake()
      await userEvent.keyboard('{Enter}')
      await waitFor(() => expect(script.sent.map((m) => m.text)).toEqual(['keep this back on the bike']))
    })

    it('throws the take away on the discard button', async () => {
      mic = stubMicrophone()
      const transcribe = vi.fn().mockResolvedValue('never used')
      render(<Chat config={{}} adapters={{ chat: scriptedChat().adapter }} transcribe={transcribe} />)
      await flush()

      await startTake()
      await userEvent.click(screen.getByRole('button', { name: 'Discard this take' }))

      expect(sheet()).toHaveAttribute('data-mic', 'idle')
      expect(transcribe).not.toHaveBeenCalled()
      expect(screen.getByRole('textbox')).toHaveValue('')
    })

    it('keeps a take whose transcription failed, shows why, and asks again on stop', async () => {
      mic = stubMicrophone()
      const transcribe = vi
        .fn()
        .mockRejectedValueOnce(new Error('Speech service is down.'))
        .mockResolvedValueOnce('back on the bike')
      render(<Chat config={{}} adapters={{ chat: scriptedChat().adapter }} transcribe={transcribe} />)
      await flush()

      await startTake()
      await userEvent.click(screen.getByRole('button', { name: 'Stop and edit' }))
      await waitFor(() =>
        expect(screen.getByRole('alert')).toHaveTextContent('Speech service is down.'),
      )
      expect(screen.getByRole('status')).toHaveTextContent('Not transcribed')

      await userEvent.click(screen.getByRole('button', { name: 'Stop and edit' }))
      await waitFor(() => expect(screen.getByRole('textbox')).toHaveValue('back on the bike'))
      expect(screen.queryByRole('alert')).toBeNull()
    })

    it('says so when nothing was heard, until the next keystroke', async () => {
      mic = stubMicrophone()
      render(
        <Chat config={{}} adapters={{ chat: scriptedChat().adapter }} transcribe={async () => ''} />,
      )
      await flush()

      await startTake()
      await userEvent.click(screen.getByRole('button', { name: 'Stop and edit' }))
      await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Nothing was heard.'))

      await userEvent.type(screen.getByRole('textbox'), 'a')
      expect(screen.queryByRole('alert')).toBeNull()
    })

    it('says the microphone could not be opened, in the app’s words', async () => {
      mic = stubMicrophone()
      mic.getUserMedia.mockRejectedValueOnce(new Error('Permission denied'))
      render(
        <Chat
          config={{ labels: { micRefused: 'Não foi possível abrir o microfone.' } }}
          adapters={{ chat: scriptedChat().adapter }}
          transcribe={async () => 'never asked for'}
        />,
      )
      await flush()

      await userEvent.click(micButton()!)
      await waitFor(() =>
        expect(screen.getByRole('alert')).toHaveTextContent('Não foi possível abrir o microfone.'),
      )
      expect(sheet()).toHaveAttribute('data-mic', 'idle')
    })

    it('names every control from the config', async () => {
      mic = stubMicrophone()
      render(
        <Chat
          config={{
            micLabel: 'Ditar',
            labels: { send: 'Enviar', attach: 'Anexar', stop: 'Parar e editar', edit: 'Editar', discard: 'Descartar' },
          }}
          adapters={{ chat: scriptedChat().adapter }}
          transcribe={async () => 'never asked for'}
        />,
      )
      await flush()
      expect(screen.getByRole('button', { name: 'Enviar' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Anexar' })).toBeInTheDocument()

      await userEvent.click(screen.getByRole('button', { name: 'Ditar' }))
      await waitFor(() => expect(sheet()).toHaveAttribute('data-mic', 'rec'))
      expect(screen.getByRole('button', { name: 'Parar e editar' })).toHaveTextContent('Editar')
      expect(screen.getByRole('button', { name: 'Descartar' })).toBeInTheDocument()
    })
  })
})
