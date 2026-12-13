import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { defineComponent, type GolemProps } from '../../abi'
import type { ChatAdapter, ChatAttachment, ChatMessage } from '../../adapters'
import { chatConfigSchema, type ChatConfig } from './Chat.config'
import { Markdown } from '../../lib/markdown'
import type { Transcriber } from '../shared/MicButton'
import { AttachmentChips, Composer, type AttachSlot } from './Composer'

export interface ChatAdapters {
  chat: ChatAdapter
}

export interface ChatSlots {
  /**
   * Replaces the staged-chip row inside the composer. It is handed `stage`, which is what the
   * composer sends with the next message; `Upload.Picker` is what belongs here, so an attachment
   * comes from a real upload rather than a name and a size. The row is put away at rest and opened
   * by the composer's paperclip, which also opens the first file input inside the slot.
   * `pasted` is the files last pasted into the composer (a screenshot on Ctrl+V), a new array each
   * paste; hand it to `Upload.Picker`'s `incoming` so they upload like picked ones.
   */
  attach?: AttachSlot
  /**
   * Turns recorded audio into text. Given it, and a browser with a microphone, the composer's
   * centre control is a mic: the words arrive live at the caret, in the same field. It is called
   * with a 16 kHz mono WAV, once per live chunk and once more with the whole take. Chat never
   * learns which speech service is behind the function.
   */
  transcribe?: Transcriber
}

/** How close to the bottom still counts as "reading the newest message". */
const PIN_SLACK = 48

function useConversation(adapter: ChatAdapter): { messages: ChatMessage[]; loadError: string } {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [loadError, setLoadError] = useState<{ adapter: ChatAdapter; message: string } | null>(null)

  useEffect(() => {
    let live = true
    let receivedUpdate = false
    const unsubscribe = adapter.subscribe((next) => {
      receivedUpdate = true
      setLoadError(null)
      setMessages(next)
    })
    void adapter
      .history()
      .then((next) => {
        if (live && !receivedUpdate) {
          setLoadError(null)
          setMessages(next)
        }
      })
      .catch((error: unknown) => {
        if (live)
          setLoadError({
            adapter,
            message: error instanceof Error ? error.message : 'Conversation could not be loaded.',
          })
      })
    return () => {
      live = false
      unsubscribe()
    }
  }, [adapter])

  return { messages, loadError: loadError?.adapter === adapter ? loadError.message : '' }
}

/**
 * The message list follows the newest message only while the reader is already at the bottom.
 * Scroll up to read something and the list stays where it was put, however fast the stream runs.
 */
function useStickToBottom(dependency: unknown) {
  const feed = useRef<HTMLDivElement>(null)
  const pinned = useRef(true)

  const onScroll = () => {
    const element = feed.current
    if (!element) return
    pinned.current = element.scrollHeight - element.scrollTop - element.clientHeight < PIN_SLACK
  }

  useLayoutEffect(() => {
    const element = feed.current
    if (element && pinned.current) element.scrollTop = element.scrollHeight
  }, [dependency])

  // The composer is a sheet that changes height under the feed. A reader at the bottom stays
  // there, so a message just sent is not left under the fold when the sheet lifts or settles.
  useEffect(() => {
    const element = feed.current
    if (!element || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      if (pinned.current) element.scrollTop = element.scrollHeight
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  return { feed, onScroll }
}

/** Timestamps are read straight off the ISO string, so a bubble reads the same in every timezone. */
function hhmm(at: string): string {
  const match = /T(\d{2}:\d{2})/.exec(at)
  return match ? match[1]! : ''
}

/** `notes/tyres.md#L3-L5` → `tyres.md L3-5`: the chip's label. */
function sourceLabel(location: string): string {
  const [path = '', range = ''] = location.split('#')
  return `${path.split('/').pop()}${range ? ` ${range.replace('-L', '-')}` : ''}`
}

function Bubble({
  message,
  config,
  onRetry,
  onOpenSource,
}: {
  message: ChatMessage
  config: ChatConfig
  onRetry?: (messageId: string) => void
  onOpenSource?: (location: string) => void
}) {
  const mine = message.role === 'user'
  const [copied, setCopied] = useState(false)
  if (message.role === 'system')
    return (
      <div
        data-golem-chat-message="system"
        className="rounded-lg border border-dashed border-(--chat-line2) px-3 py-1.5 text-center font-mono text-xs whitespace-pre-wrap text-(--chat-dim) break-words"
      >
        {message.text}
      </div>
    )
  const pending = message.delivery === 'pending'
  const failed = message.delivery === 'failed'
  const copy = () => {
    void navigator.clipboard?.writeText(message.text).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1200)
    })
  }
  return (
    <div className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}>
      <div
        data-golem-chat-message={message.role}
        data-streaming={message.streaming ? 'true' : undefined}
        data-delivery={message.delivery}
        className={`group relative max-w-[88%] min-w-0 rounded-xl border px-[13px] py-[9px] text-[15px] leading-normal break-words animate-[golem-chat-in_180ms_ease-out] ${
          mine
            ? 'rounded-br-[4px] border-(--chat-user-line) bg-(--chat-user)'
            : 'rounded-bl-[4px] border-(--chat-line) bg-(--chat-panel)'
        } ${pending ? 'opacity-55' : ''} ${failed ? 'border-(--chat-danger)' : ''}`}
      >
        {/* The reader's own text is never markdown: they typed characters, not a document. */}
        {config.markdown && !mine ? (
          <Markdown text={message.text} />
        ) : (
          <p className="whitespace-pre-wrap">{message.text}</p>
        )}
        {message.streaming && message.text && (
          <span className="ml-0.5 inline-block h-3.5 w-1.5 translate-y-0.5 animate-pulse bg-current align-baseline" />
        )}
        {message.attachments?.length ? <AttachmentChips attachments={message.attachments} /> : null}
        {message.sources?.length ? (
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {message.sources.map((location) => (
              <button
                key={location}
                type="button"
                data-golem-chat-source={location}
                title={location}
                onClick={() => onOpenSource?.(location)}
                className="inline-flex max-w-full items-center gap-1 rounded-full border border-(--chat-line2) bg-(--chat-panel2) px-2 py-0.5 font-mono text-[11px] text-(--chat-dim) hover:border-(--chat-accent) hover:text-(--chat-text)"
              >
                <span aria-hidden="true">§</span>
                <span className="truncate">{sourceLabel(location)}</span>
              </button>
            ))}
          </div>
        ) : null}
        {config.showTimestamps && (
          <span className="mt-1 block font-mono text-[11px] text-(--chat-faint)">
            {mine ? config.userName : config.agentName} · {hhmm(message.at)}
          </span>
        )}
        {/* The copy chip shows on hover (always, faintly, on touch), and confirms with a tick. */}
        {message.text && (
          <button
            type="button"
            onClick={copy}
            title="Copy message text"
            aria-label="Copy message text"
            className={`absolute right-1 bottom-[3px] rounded-md border px-[5px] py-px text-xs leading-none transition-opacity focus-visible:opacity-85 group-hover:opacity-85 hover:opacity-100 [@media(hover:none)]:opacity-60 ${
              copied
                ? 'border-(--chat-ok) text-(--chat-ok) opacity-100'
                : 'border-(--chat-line) bg-(--chat-panel2) text-(--chat-dim) opacity-0'
            }`}
          >
            {copied ? '✓' : '⧉'}
          </button>
        )}
      </div>
      {mine && pending && (
        <span role="status" className="mt-0.5 px-1 font-mono text-[11px] text-(--chat-faint)">
          Sending
        </span>
      )}
      {mine && failed && (
        <span className="mt-0.5 flex items-center gap-2 px-1 text-xs text-(--chat-danger)">
          <span role="status">Not sent</span>
          {onRetry && (
            <button type="button" className="underline" onClick={() => onRetry(message.id)}>
              Retry
            </button>
          )}
        </span>
      )}
    </div>
  )
}

function Thinking({ name, onStop }: { name: string; onStop?: () => Promise<void> }) {
  const [stopping, setStopping] = useState(false)
  return (
    <div
      data-golem-chat-thinking="true"
      role="status"
      className="flex w-fit items-center gap-1 rounded-xl rounded-bl-[4px] border border-(--chat-line) bg-(--chat-panel) px-[13px] py-[9px] animate-[golem-chat-in_180ms_ease-out]"
    >
      {[0, 200, 400].map((delay) => (
        <span
          key={delay}
          aria-hidden="true"
          style={{ animationDelay: `${delay}ms` }}
          className="size-1.5 rounded-full bg-(--chat-dim) animate-[golem-chat-blink_1.2s_infinite]"
        />
      ))}
      <span className="ml-1 text-[11px] text-(--chat-faint)">{name} is thinking…</span>
      {onStop && (
        <button
          type="button"
          disabled={stopping}
          aria-label="Stop the agent"
          onClick={() => {
            setStopping(true)
            void onStop().finally(() => setStopping(false))
          }}
          className="ml-2 rounded-full border border-(--chat-line) bg-(--chat-panel2) px-2 py-0.5 text-[11px] font-medium text-(--chat-danger) transition-colors hover:border-(--chat-danger) disabled:opacity-50"
        >
          Stop
        </button>
      )}
    </div>
  )
}

function ChatPanel({
  config,
  adapters,
  attach,
  transcribe,
}: GolemProps<ChatConfig, ChatAdapters, ChatSlots>) {
  const { messages, loadError } = useConversation(adapters.chat)
  const [sendError, setSendError] = useState('')
  const panel = useRef<HTMLDivElement>(null)
  // The visible viewport while a phone keyboard is up: the container is pinned to it (styles.css).
  const [keyboard, setKeyboard] = useState<{ height: number; top: number } | null>(null)
  const onKeyboard = useCallback((next: { height: number; top: number } | null) => {
    setKeyboard((was) =>
      was?.height === next?.height && was?.top === next?.top ? was : next,
    )
  }, [])
  // Slash commands and their replies live here, not in the adapter's conversation: `runCommand`
  // answers with text, and the rows follow whatever the adapter emits.
  const [commandRows, setCommandRows] = useState<ChatMessage[]>([])

  // A message with no text yet is the agent taking its turn, and the thinking row says so better
  // than an empty bubble would.
  const visible = [
    ...messages.filter((message) => message.text || message.attachments?.length),
    ...commandRows,
  ]
  const last = messages[messages.length - 1]
  const thinking = Boolean(
    last && ((last.role === 'user' && !last.delivery) || (last.streaming && !last.text)),
  )

  const { feed, onScroll } = useStickToBottom(
    `${visible.length}:${last?.text.length ?? 0}:${thinking}`,
  )

  const send = (text: string, staged: ChatAttachment[]) => {
    setSendError('')
    if (text.startsWith('/') && adapters.chat.runCommand) {
      const row = (id: string, body: string): ChatMessage => ({
        id: `cmd-${id}`,
        role: 'system',
        text: body,
        at: new Date().toISOString(),
      })
      const stamp = Date.now()
      setCommandRows((rows) => [...rows, row(`${stamp}-line`, text)])
      void adapters.chat.runCommand(text).then(
        (reply) => setCommandRows((rows) => [...rows, row(`${stamp}-reply`, reply)]),
        (error: unknown) =>
          setSendError(error instanceof Error ? error.message : 'Command failed.'),
      )
      return
    }
    void adapters.chat.send(text, staged.length ? staged : undefined).catch((error: unknown) => {
      setSendError(error instanceof Error ? error.message : 'Message could not be sent.')
    })
  }

  const retry = adapters.chat.retry
    ? (messageId: string) => {
        setSendError('')
        void adapters.chat.retry!(messageId).catch((error: unknown) => {
          setSendError(error instanceof Error ? error.message : 'Message could not be sent.')
        })
      }
    : undefined

  const interrupt = adapters.chat.interrupt
    ? () => {
        setSendError('')
        return adapters.chat.interrupt!().catch((error: unknown) => {
          setSendError(error instanceof Error ? error.message : 'The agent could not be stopped.')
        })
      }
    : undefined

  return (
    <div
      ref={panel}
      data-golem-component="Chat"
      data-kb={keyboard ? '1' : undefined}
      style={
        keyboard
          ? ({ '--chat-vvh': `${keyboard.height}px`, '--chat-vvt': `${keyboard.top}px` } as CSSProperties)
          : undefined
      }
      className="golem-chat flex h-full min-h-0 w-full flex-col bg-(--chat-bg) text-(--chat-text)"
    >
      <div
        ref={feed}
        onScroll={onScroll}
        role="log"
        aria-label="Conversation"
        aria-live="polite"
        className="min-h-14 flex-1 space-y-2 overflow-y-auto px-3 py-3.5 [scrollbar-color:var(--chat-line2)_transparent] [scrollbar-width:thin]"
      >
        {visible.length === 0 && !thinking ? (
          <p className="flex h-full items-center justify-center p-6 text-center text-sm text-(--chat-faint)">
            {config.emptyState}
          </p>
        ) : (
          visible.map((message) => (
            <Bubble
              key={message.id}
              message={message}
              config={config}
              onRetry={retry}
              onOpenSource={adapters.chat.openSource?.bind(adapters.chat)}
            />
          ))
        )}
        {thinking && <Thinking name={config.agentName} onStop={interrupt} />}
      </div>

      <Composer
        config={config}
        chat={adapters.chat}
        attach={attach}
        transcribe={transcribe}
        panel={panel}
        onKeyboard={onKeyboard}
        error={loadError || sendError}
        onSend={send}
      />
    </div>
  )
}

export const Chat = defineComponent<typeof chatConfigSchema, ChatAdapters, ChatSlots>({
  name: 'Chat',
  schema: chatConfigSchema,
  render: ChatPanel,
})
