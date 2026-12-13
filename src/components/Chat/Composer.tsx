import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from 'react'
import type { ChatAdapter, ChatAttachment, ChatCommand } from '../../adapters'
import type { Transcriber } from '../shared/MicButton'
import type { ChatConfig } from './Chat.config'
import {
  DICTATION,
  canDictate,
  clock,
  createDictation,
  insertAt,
  micResting,
  seam,
  type Dictation,
  type DictationOptions,
  type MicState,
} from './dictation'
import { SHEET, dragHeight, fieldMax, isCompact, settle, sheetPct, viewportTracker } from './sheet'

export type AttachSlot = (
  stage: (attachments: ChatAttachment[]) => void,
  pasted?: File[],
) => ReactNode

export interface ComposerProps {
  config: ChatConfig
  chat: ChatAdapter
  attach?: AttachSlot
  transcribe?: Transcriber
  /** The chat container: sheet heights are fractions of it. */
  panel: RefObject<HTMLDivElement | null>
  /** The visible viewport while a phone keyboard is up under the focused field, else null. Stable identity. */
  onKeyboard: (visible: { height: number; top: number } | null) => void
  /** The conversation's own bad news (history, send), shown in the sheet above the field. */
  error: string
  onSend: (text: string, attachments: ChatAttachment[]) => void
}

/** A composer line that is a slash command: one line, leading `/`. */
const SLASH_LINE = /^\/[^\n]*$/
/** The command stage: one `/` token, no space yet. */
const CMD_RE = /^\/\S*$/
/** The argument stage: a complete name, whitespace, then the argument. A newline ends the picker. */
const ARG_RE = /^(\/\S+)[^\S\n]+([^\n]*)$/
/** How long the piece that just landed stays highlighted. */
const LANDED_MS = 1500

interface SlashMatch {
  name: string
  description: string
  /** The whole composer value a pick produces. Ends in a space when the command still wants its argument. */
  insert: string
}

/**
 * What the picker shows for a composer value, after Bridge Commander's `slash.js`. Two stages: the
 * command name, then, for a command with `args`, its values. Everything after the name is one
 * argument matched whole, so a value with spaces stays reachable.
 */
function slashMatches(value: string, commands: ChatCommand[]): SlashMatch[] {
  if (CMD_RE.test(value))
    return commands
      .filter((c) => c.name.startsWith(value))
      .map((c) => ({
        name: c.name,
        description: c.description,
        insert: c.name + (c.args?.length ? ' ' : ''),
      }))
  const m = ARG_RE.exec(value)
  const args = m && commands.find((c) => c.name === m[1])?.args
  if (!m || !args?.length) return []
  const q = m[2]!.toLowerCase()
  return args
    .filter((a) => a.value.toLowerCase().startsWith(q))
    .map((a) => ({ name: a.value, description: a.description, insert: `${m[1]} ${a.value}` }))
}

export function sizeLabel(bytes: number | undefined): string {
  if (bytes == null) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function AttachmentChips({
  attachments,
  onRemove,
}: {
  attachments: ChatAttachment[]
  onRemove?: (id: string) => void
}) {
  return (
    <div className="mt-1.5 flex flex-wrap gap-1.5">
      {attachments.map((file) => (
        <span
          key={file.id}
          data-golem-chat-attachment={file.name}
          className="inline-flex max-w-full items-center gap-1 rounded-full border border-(--chat-line2) bg-(--chat-panel2) px-2 py-0.5 text-xs text-(--chat-dim)"
        >
          <span aria-hidden="true">📄</span>
          <span className="truncate">{file.name}</span>
          {file.size != null && <span className="shrink-0 opacity-60">{sizeLabel(file.size)}</span>}
          {onRemove && (
            <button
              type="button"
              onClick={() => onRemove(file.id)}
              aria-label={`Remove ${file.name}`}
              className="shrink-0 opacity-60 hover:opacity-100"
            >
              ×
            </button>
          )}
        </span>
      ))}
    </div>
  )
}

const ICONS = {
  clip: 'M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48',
  mic: 'M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0zM19 11a7 7 0 0 1-14 0M12 18v4M8.5 22h7',
  up: 'M12 19V5M5.5 11.5L12 5l6.5 6.5',
  x: 'M18 6L6 18M6 6l12 12',
}

function Icon({ name }: { name: keyof typeof ICONS | 'stop' }) {
  return (
    <svg className="golem-sheet-ic" viewBox="0 0 24 24" aria-hidden="true" data-icon={name}>
      {name === 'stop' ? <rect x="4" y="4" width="16" height="16" rx="3.5" /> : <path d={ICONS[name]} />}
    </svg>
  )
}

/** A wing of waveform beside the mic. The newest bar stands next to the button on both sides. */
function Wave({ bars, side }: { bars: number[]; side: 'left' | 'right' }) {
  return (
    <span aria-hidden="true" className="golem-sheet-wave" data-side={side}>
      {Array.from({ length: DICTATION.BARS }, (_, slot) => {
        const age = side === 'left' ? DICTATION.BARS - 1 - slot : slot
        const level = age < bars.length ? bars[bars.length - 1 - age]! : 0.08
        return <i key={slot} style={{ transform: `scaleY(${level.toFixed(2)})` }} />
      })}
    </span>
  )
}

/** Where a take goes: the field's text and the caret (or selection) in it. */
interface Anchor {
  value: string
  start: number
  end: number
}

/**
 * The composer: a bottom sheet under a grabber, one field for the keyboard and the voice. At rest
 * it is one line. It grows with the text, lifts to half the container while a take is spoken, and
 * drags to any height. The sizing rules are in `sheet.ts` and the take in `dictation.ts`; this file
 * wires both to the page.
 */
export function Composer({
  config,
  chat,
  attach,
  transcribe,
  panel,
  onKeyboard,
  error,
  onSend,
}: ComposerProps) {
  const labels = config.labels
  const [draft, setDraft] = useState('')
  const [staged, setStaged] = useState<ChatAttachment[]>([])
  const [pasted, setPasted] = useState<File[]>()
  // Bumped on every send, so a hosted picker remounts with nothing on it: the files went with the
  // message, and its chips would otherwise say they are still waiting to be sent.
  const [sent, setSent] = useState(0)
  // A hosted picker's row is put away at rest; the paperclip, a paste or a staged file opens it.
  const [attachOpen, setAttachOpen] = useState(false)
  const [micError, setMicError] = useState('')

  const sheet = useRef<HTMLFormElement>(null)
  const composer = useRef<HTMLTextAreaElement>(null)
  const mirror = useRef<HTMLDivElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const attachRow = useRef<HTMLDivElement>(null)
  const micButton = useRef<HTMLButtonElement>(null)
  const discardButton = useRef<HTMLButtonElement>(null)

  // ── slash commands ─────────────────────────────────────────────────────────
  const [commands, setCommands] = useState<ChatCommand[]>([])
  const [selected, setSelected] = useState(0)
  // Escape, or a pick that completes the line, closes the picker until the draft changes again.
  const [pickerClosed, setPickerClosed] = useState(false)
  const pickerWanted = Boolean(chat.commands) && !pickerClosed && SLASH_LINE.test(draft)
  const matches = pickerWanted ? slashMatches(draft, commands) : []
  const pickerOpen = matches.length > 0

  useEffect(() => {
    if (!pickerWanted) return
    let live = true
    void chat.commands!().then(
      (next) => live && setCommands(next),
      () => {},
    )
    return () => {
      live = false
    }
    // Fetched each time a `/` line opens the picker, as the set changes when the agent changes.
  }, [pickerWanted, chat])

  const pick = (insert: string) => {
    setDraft(insert)
    setSelected(0)
    // A pick ending in a space is a command still waiting for its argument: the picker stays open.
    if (!insert.endsWith(' ')) setPickerClosed(true)
    composer.current?.focus()
  }

  // ── the sheet ──────────────────────────────────────────────────────────────
  const [manual, setManual] = useState(false)
  const [height, setHeight] = useState(0)
  const [sizing, setSizing] = useState('')
  const [focus, setFocus] = useState(false)
  const press = useRef<{ y: number; from: number; now: number; moved: boolean } | null>(null)

  const grab = {
    onPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
      // The primary button, or a finger.
      if (event.button) return
      event.preventDefault()
      try {
        event.currentTarget.setPointerCapture(event.pointerId)
      } catch {
        // A synthetic pointer has nothing to capture.
      }
      const from = sheet.current?.offsetHeight ?? 0
      press.current = { y: event.clientY, from, now: from, moved: false }
    },
    onPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
      const p = press.current
      if (!p) return
      const dy = p.y - event.clientY
      if (!p.moved && Math.abs(dy) <= SHEET.SLOP) return
      p.moved = true
      const panelH = panel.current?.offsetHeight ?? 0
      p.now = dragHeight(p.from, dy, panelH)
      setManual(true)
      setHeight(p.now)
      setSizing(sheetPct(p.now, panelH) || ' ')
    },
    onPointerUp() {
      const p = press.current
      if (!p) return
      press.current = null
      const rest = settle({
        h: p.now,
        panelH: panel.current?.offsetHeight ?? 0,
        moved: p.moved,
        manual: p.moved || manual,
      })
      setSizing('')
      setManual(rest.manual)
      setHeight(rest.h)
    },
  }

  // ── the take ───────────────────────────────────────────────────────────────
  const [micState, setMicState] = useState<MicState>('idle')
  const [live, setLive] = useState('')
  const [meter, setMeter] = useState<{ bars: number[]; elapsed: number }>({ bars: [], elapsed: 0 })
  const [anchor, setAnchor] = useState<Anchor>({ value: '', start: 0, end: 0 })
  // The piece that just landed, shown highlighted for a moment where it went.
  const [landed, setLanded] = useState<{ before: string; piece: string; after: string } | null>(null)
  const landedTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const caretAfterRender = useRef<number | null>(null)
  const dictation = useRef<Dictation | null>(null)
  const hasMic = Boolean(transcribe) && canDictate()

  // What the page sees of the take: one word, on the form, that the stylesheet reads.
  const mic =
    micState === 'recording'
      ? 'rec'
      : micState === 'finalizing'
        ? 'busy'
        : micState === 'failed'
          ? 'failed'
          : landed
            ? 'done'
            : 'idle'
  const taking = mic === 'rec' || mic === 'failed'

  // A fine pointer has a keyboard under it: when a take ends, the field gets the focus back. On a
  // phone a focus() outside a tap raises nothing on iOS and an unasked keyboard on Android, so
  // there only the stop button focuses.
  const refocus = () => {
    if (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches) return
    composer.current?.focus({ preventScroll: true })
  }

  /** The highlight is over: the mirror steps aside and the textarea, which has had the text all along, shows. */
  const settleLanded = () => {
    if (landedTimer.current) clearTimeout(landedTimer.current)
    landedTimer.current = null
    if (composer.current && mirror.current) composer.current.scrollTop = mirror.current.scrollTop
    setLanded(null)
  }

  const submit = (value: string) => {
    const text = value.trim()
    if (!text && staged.length === 0) return
    settleLanded()
    setDraft('')
    setStaged([])
    setPasted(undefined)
    setSent((count) => count + 1)
    setAttachOpen(false)
    setManual(false)
    setMicError('')
    onSend(text, staged)
  }

  const send = () => {
    if (taking) {
      // Asking again after a failed final: the old bad news is no longer the news.
      setMicError('')
      void dictation.current?.finish('send')
    } else if (micResting(micState)) submit(draft)
  }

  const discard = () => {
    dictation.current?.discard()
    setMicError('')
    refocus()
  }

  // The controller is built once per transcriber and calls whatever the latest render handed it.
  const handlers = useRef<Omit<DictationOptions, 'transcribe' | 'onState'> | null>(null)
  // Runs after every render on purpose: it only stores closures, and none of them is called here.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    handlers.current = {
      onReady() {
        const field = composer.current
        setAnchor({
          value: field?.value ?? '',
          start: field?.selectionStart ?? 0,
          end: field?.selectionEnd ?? 0,
        })
        setLive('')
        setMeter({ bars: [], elapsed: 0 })
      },
      onLive: setLive,
      onMeter: (bars, elapsed) => setMeter({ bars, elapsed }),
      onFinal(text, intent) {
        const field = composer.current
        const now = field?.value ?? draft
        // If the field changed under the take (typed while the final was being read), the saved
        // place is gone: the caret the field has now is the one that counts.
        const same = now === anchor.value
        const start = same ? anchor.start : (field?.selectionStart ?? now.length)
        const end = same ? anchor.end : (field?.selectionEnd ?? start)
        const around = seam(now, start, end)
        const placed = insertAt(now, start, end, text)
        if (intent === 'send') {
          submit(placed.value)
          refocus()
          return
        }
        setDraft(placed.value)
        caretAfterRender.current = placed.caret
        setLanded({ before: around.before + around.lead, piece: text, after: around.trail + around.after })
        landedTimer.current = setTimeout(settleLanded, LANDED_MS)
        field?.focus({ preventScroll: true })
      },
      onEmpty(intent) {
        setMicError(labels.nothingHeard)
        if (intent === 'send') refocus()
      },
      onRefused: () => setMicError(labels.micRefused),
      onFailed: (cause) =>
        setMicError(cause instanceof Error && cause.message ? cause.message : labels.notTranscribed),
    }
  })

  useEffect(() => {
    if (!transcribe) return
    const made = createDictation({
      transcribe,
      onState: setMicState,
      onReady: () => handlers.current?.onReady(),
      onLive: (text) => handlers.current?.onLive(text),
      onMeter: (bars, elapsed) => handlers.current?.onMeter(bars, elapsed),
      onFinal: (text, intent) => handlers.current?.onFinal(text, intent),
      onEmpty: (intent) => handlers.current?.onEmpty(intent),
      onRefused: (cause) => handlers.current?.onRefused(cause),
      onFailed: (cause) => handlers.current?.onFailed(cause),
    })
    dictation.current = made
    return () => {
      made.dispose()
      dictation.current = null
      setMicState('idle')
    }
  }, [transcribe])

  useEffect(
    () => () => {
      if (landedTimer.current) clearTimeout(landedTimer.current)
    },
    [],
  )

  // Recording: the phone's keyboard gives the screen back to the text, and Enter stops meaning
  // "send what is typed".
  useEffect(() => {
    if (micState !== 'recording') return
    composer.current?.blur()
    mirror.current?.focus({ preventScroll: true })
  }, [micState])

  // While a take is open the keyboard is the dictation's: Enter sends, Escape discards, wherever
  // the focus is. Capture phase, so the field's own Enter never sees the key.
  const active = !micResting(micState)
  const keys = useRef({ discard, send, micState })
  useEffect(() => {
    keys.current = { discard, send, micState }
  })
  useEffect(() => {
    if (!active) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        keys.current.discard()
        return
      }
      if (event.key !== 'Enter' || keys.current.micState === 'opening') return
      // A focused stop or discard is pressed by its own Enter; anything else sends.
      if (event.target === micButton.current || event.target === discardButton.current) return
      event.preventDefault()
      event.stopPropagation()
      // The Enter that tapped the mic, still held down.
      if (event.repeat) return
      keys.current.send()
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [active])

  const tapMic = () => {
    if (micResting(micState)) {
      settleLanded()
      setMicError('')
      void dictation.current?.begin()
      return
    }
    if (!taking) return
    // Inside the tap, not after the answer: iOS raises the keyboard only for a focus() it can
    // trace to a gesture, and "ready to type" means the keyboard is up when the text lands.
    composer.current?.focus({ preventScroll: true })
    setMicError('')
    void dictation.current?.finish('edit')
  }

  // ── layout ─────────────────────────────────────────────────────────────────
  const rowOpen = attach ? attachOpen || staged.length > 0 : staged.length > 0
  const compact = isCompact({
    value: draft,
    attachments: rowOpen,
    focus,
    dictating: mic !== 'idle' || micState === 'opening',
    manual,
  })
  // The field takes whatever height the sheet has, rather than growing with its text.
  const fill = manual || mic !== 'idle'
  const canSend = taking || (mic !== 'busy' && (Boolean(draft.trim()) || staged.length > 0))

  useLayoutEffect(() => {
    const field = composer.current
    if (!field) return
    if (fill) {
      field.style.height = ''
      return
    }
    const style = getComputedStyle(field)
    const line = Number.parseFloat(style.lineHeight) || 26
    const control = Number.parseFloat(style.minHeight) || 44
    field.style.height = 'auto'
    field.style.height = `${Math.min(field.scrollHeight || control, fieldMax(line, config.maxComposerLines, control))}px`
  }, [draft, fill, compact, config.maxComposerLines])

  useLayoutEffect(() => {
    const caret = caretAfterRender.current
    if (caret == null) return
    caretAfterRender.current = null
    composer.current?.setSelectionRange(caret, caret)
  }, [draft])

  // The spot the words are arriving at stays in sight: in a long draft that is not the bottom.
  useLayoutEffect(() => {
    const box = mirror.current
    const caret = box?.querySelector<HTMLElement>('[data-golem-chat-caret]')
    if (!box || !caret) return
    const top = caret.offsetTop
    const bottom = top + caret.offsetHeight
    if (bottom > box.scrollTop + box.clientHeight - 6) box.scrollTop = bottom - box.clientHeight + 10
    else if (top < box.scrollTop) box.scrollTop = Math.max(0, top - 10)
  }, [live, mic])

  // The phone's keyboard. iOS does not resize the page for it: it slides the page up under a
  // viewport that got shorter, and the top of the chat leaves the screen. So while the keyboard is
  // up the container is pinned to the visible viewport (Chat.tsx writes data-kb and two variables
  // that styles.css reads), which puts the sheet on the keyboard and keeps the newest message in
  // sight.
  const focused = useRef(false)
  const fit = useRef<() => void>(() => {})
  useEffect(() => {
    const viewport = typeof window === 'undefined' ? null : window.visualViewport
    if (!config.followKeyboard || !viewport) return
    const read = viewportTracker()
    const apply = () => {
      const now = read(viewport)
      if (!now) return
      // A desktop window dragged shorter loses height too; only a focused field has a keyboard.
      onKeyboard(now.keyboard && focused.current ? { height: now.height, top: now.top } : null)
    }
    fit.current = apply
    viewport.addEventListener('resize', apply)
    viewport.addEventListener('scroll', apply)
    window.addEventListener('resize', apply)
    apply()
    return () => {
      viewport.removeEventListener('resize', apply)
      viewport.removeEventListener('scroll', apply)
      window.removeEventListener('resize', apply)
      fit.current = () => {}
      onKeyboard(null)
    }
  }, [config.followKeyboard, onKeyboard])

  /** The built-in paperclip's staging: a name and a size, nothing uploaded. */
  const stageNames = (files: File[]) => {
    const stamp = Date.now()
    setStaged((current) => [
      ...current,
      ...files.map((file, index) => ({ id: `att-${stamp}-${index}`, name: file.name, size: file.size })),
    ])
  }

  const openAttach = () => {
    if (!attach) {
      fileInput.current?.click()
      return
    }
    setAttachOpen(true)
    // One tap, not two: a hosted picker's own file input opens with the row.
    attachRow.current?.querySelector<HTMLInputElement>('input[type="file"]')?.click()
  }

  const around = seam(anchor.value, anchor.start, anchor.end)
  const shown = error || micError
  const status =
    mic === 'busy'
      ? labels.transcribing
      : mic === 'failed'
        ? labels.notTranscribed
        : mic === 'done'
          ? labels.landed
          : ''

  return (
    <form
      ref={sheet}
      data-golem-chat-sheet=""
      data-compact={compact ? '1' : '0'}
      data-manual={manual ? '1' : '0'}
      data-fill={fill ? '1' : '0'}
      data-mic={mic}
      data-sizing={sizing ? '1' : undefined}
      style={{ '--sheet-h': `${height}px` } as CSSProperties}
      className="golem-sheet"
      onSubmit={(event) => {
        event.preventDefault()
        send()
      }}
      // A tap on a control must not cost the field its focus, or the keyboard drops from under the
      // finger that was about to press send.
      onMouseDown={(event) => {
        if (!(event.target as Element).closest('textarea, input, [role="listbox"]')) event.preventDefault()
      }}
      // The whole sheet is the field: a tap on its empty space starts typing.
      onClick={(event) => {
        const target = event.target as Element
        if (!target.closest('.golem-sheet-shell')) return
        if (target.closest('button, textarea, input, a, .golem-sheet-atts, .golem-sheet-mirror')) return
        if (mic !== 'idle') return
        composer.current?.focus({ preventScroll: true })
      }}
    >
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label={labels.resize}
        title={labels.resize}
        className="golem-sheet-grab"
        {...grab}
        onPointerCancel={grab.onPointerUp}
      >
        <i />
        <span className="golem-sheet-pct">{sizing}</span>
      </div>

      {pickerOpen && (
        <div
          role="listbox"
          aria-label="Slash commands"
          // Picking must not blur the composer.
          onMouseDown={(event) => event.preventDefault()}
          className="absolute right-3 bottom-full left-3 z-10 mb-1 max-h-56 overflow-y-auto rounded-[10px] border border-(--chat-line2) bg-(--chat-panel) py-1 shadow-lg"
        >
          {matches.map((match, index) => (
            <button
              key={match.insert}
              type="button"
              role="option"
              aria-selected={index === Math.min(selected, matches.length - 1)}
              onClick={() => pick(match.insert)}
              className={`flex w-full items-baseline gap-3 px-3 py-1.5 text-left text-sm ${
                index === Math.min(selected, matches.length - 1)
                  ? 'bg-(--chat-panel2) text-(--chat-text)'
                  : 'text-(--chat-dim)'
              }`}
            >
              <span className="shrink-0 font-mono text-(--chat-text)">{match.name}</span>
              <span className="min-w-0 truncate text-xs">{match.description}</span>
            </button>
          ))}
        </div>
      )}

      {shown && (
        <p role="alert" className="shrink-0 px-4 pb-1.5 text-sm text-(--chat-danger)">
          {shown}
        </p>
      )}

      <div className="golem-sheet-shell">
        <div ref={attachRow} hidden={!rowOpen} className="golem-sheet-atts">
          {attach ? (
            <div key={sent}>{attach(setStaged, pasted)}</div>
          ) : (
            <AttachmentChips
              attachments={staged}
              onRemove={(id) => setStaged((files) => files.filter((file) => file.id !== id))}
            />
          )}
        </div>

        <div className="golem-sheet-field">
          <textarea
            ref={composer}
            rows={1}
            value={draft}
            autoCapitalize="sentences"
            onFocus={() => {
              focused.current = true
              setFocus(true)
              fit.current()
            }}
            onBlur={() => {
              focused.current = false
              setFocus(false)
              fit.current()
            }}
            onPaste={(event) => {
              const files = [...event.clipboardData.files]
              if (!files.length) return
              // A screenshot carries no text: the paste is the file. Copied text that also brought a
              // file (an image from a page) still pastes its text.
              if (!event.clipboardData.getData('text/plain')) event.preventDefault()
              if (attach) {
                setPasted(files)
                setAttachOpen(true)
              } else stageNames(files)
            }}
            onChange={(event) => {
              const field = event.target
              setDraft(field.value)
              setPickerClosed(false)
              setSelected(0)
              // Typing over the highlight ends it.
              if (landed) settleLanded()
              // Typed while the final is being read: the piece will land at the caret there is now.
              if (micState === 'finalizing' || micState === 'failed')
                setAnchor({ value: field.value, start: field.selectionStart, end: field.selectionEnd })
              // The error is dismissed by carrying on typing, but not while a take covers the field.
              else setMicError('')
            }}
            onKeyDown={(event) => {
              // With the picker open, arrows move, Tab and Enter pick, Escape closes.
              if (pickerOpen) {
                const current = Math.min(selected, matches.length - 1)
                if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                  event.preventDefault()
                  const step = event.key === 'ArrowDown' ? 1 : matches.length - 1
                  setSelected((current + step) % matches.length)
                  return
                }
                if (event.key === 'Tab' || event.key === 'Enter') {
                  event.preventDefault()
                  pick(matches[current]!.insert)
                  return
                }
                if (event.key === 'Escape') {
                  event.preventDefault()
                  setPickerClosed(true)
                  return
                }
              }
              // Enter sends because the composer is a chat line, not a document; Shift+Enter is the
              // deliberate line break. `isComposing` guards an IME candidate being accepted.
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault()
                send()
              }
            }}
            placeholder={config.placeholder}
            aria-label={config.placeholder}
            className="golem-sheet-input"
          />
          {/* One text, two layers. A textarea cannot colour the words still arriving, so while a
              take is on screen this mirror stands in its place: the same text, the same type, the
              live words where the caret was. */}
          {mic !== 'idle' && (
            <div
              ref={mirror}
              tabIndex={-1}
              aria-live="polite"
              data-golem-chat-dictation={mic}
              className="golem-sheet-input golem-sheet-mirror"
              onClick={() => {
                // A tap on the highlighted text is a tap on the field.
                if (!landed) return
                settleLanded()
                composer.current?.focus({ preventScroll: true })
              }}
            >
              {landed ? (
                <>
                  <span>{landed.before}</span>
                  <span className="golem-sheet-live" data-landed="1">
                    {landed.piece}
                  </span>
                  <span>{landed.after}</span>
                </>
              ) : (
                <>
                  {/* The joining spaces arrive with the first words, not before them. */}
                  <span>{around.before + (live ? around.lead : '')}</span>
                  <span className="golem-sheet-live">{live}</span>
                  {mic === 'rec' && <span data-golem-chat-caret="" className="golem-sheet-caret" />}
                  {!live && !around.before && !around.after && (
                    <span className="text-(--chat-faint)">{labels.listening}</span>
                  )}
                  <span>{(live ? around.trail : '') + around.after}</span>
                </>
              )}
            </div>
          )}
        </div>

        {/* The discard button stands where attach stood for as long as there is a take to throw away. */}
        {mic === 'rec' || mic === 'busy' || mic === 'failed' ? (
          <button
            ref={discardButton}
            type="button"
            onClick={discard}
            title={labels.discard}
            aria-label={labels.discard}
            className="golem-sheet-btn golem-sheet-attach text-(--chat-danger)"
            data-tone="ghost"
          >
            <Icon name="x" />
          </button>
        ) : (
          <>
            {!attach && (
              <input
                ref={fileInput}
                type="file"
                multiple
                className="hidden"
                aria-label="Attach files"
                onChange={(event) => {
                  stageNames([...(event.target.files ?? [])])
                  event.target.value = ''
                }}
              />
            )}
            <button
              type="button"
              onClick={openAttach}
              title={labels.attach}
              aria-label={labels.attach}
              className="golem-sheet-btn golem-sheet-attach"
              data-tone="ghost"
            >
              <Icon name="clip" />
            </button>
          </>
        )}

        {!compact && (
          <div className="golem-sheet-wing" data-side="left">
            {mic === 'rec' && <Wave bars={meter.bars} side="left" />}
          </div>
        )}

        {hasMic && (
          <button
            ref={micButton}
            type="button"
            onClick={tapMic}
            title={taking ? labels.stop : config.micLabel}
            aria-label={taking ? labels.stop : config.micLabel}
            aria-pressed={mic === 'rec'}
            disabled={mic === 'busy'}
            data-golem-mic={micState}
            data-tone="tonal"
            className="golem-sheet-btn golem-sheet-mic"
          >
            {taking ? (
              <>
                <Icon name="stop" />
                <span className="golem-sheet-cap">{labels.edit}</span>
              </>
            ) : (
              <Icon name="mic" />
            )}
          </button>
        )}

        {!compact && (
          <div className="golem-sheet-wing" data-side="right">
            {mic === 'rec' && (
              <>
                <Wave bars={meter.bars} side="right" />
                <i className="golem-sheet-dot" />
                <b className="golem-sheet-clock">{clock(meter.elapsed)}</b>
              </>
            )}
            {mic === 'busy' && <i className="golem-sheet-spin" />}
            {status && (
              <span role="status" className="golem-sheet-status" data-state={mic}>
                {status}
              </span>
            )}
          </div>
        )}

        <button
          type="submit"
          disabled={!canSend}
          title={labels.send}
          aria-label={labels.send}
          data-tone="solid"
          className="golem-sheet-btn golem-sheet-send"
        >
          <Icon name="up" />
        </button>
      </div>
    </form>
  )
}
