import type { ComponentDocs } from '../../abi'

export const chatDocs: ComponentDocs = {
  name: 'Chat',
  slug: 'chat',
  storybookPath: 'components-chat',
  tagline:
    'The conversation with the agent: a following message list, replies that stream in, and a bottom-sheet composer for typing and dictating.',

  purpose: `\`Chat\` is the conversation between a person and the agent: a message list that follows the newest
message, markdown in the agent's replies, a reply that fills in token by token while you watch, and a
composer that is a bottom sheet: one field for the keyboard and the voice. It is the column that
goes in \`Shell\`'s \`chat\` slot.

Use it once per conversation. It is the conversation and nothing else: it holds no messages of its
own (the \`Chat\` adapter owns them), it does not know which agent it is talking to, and it does not
route. For a list of past conversations to pick from, that is a different component.`,

  configNotes: [
    `**The composer is a bottom sheet, sized against the Chat container.** Give Chat a parent with a
definite height: every height below is a fraction of that container, never of the window, so the
sheet behaves the same in a desktop side column and on a phone.

- **At rest it is one line:** paperclip, field, mic, send, each 44px tall.
- **It opens into two rows** (the field above, the controls under it) while it holds text or an
  attachment, has the focus, or a take is on. The field grows with its text up to
  \`maxComposerLines\`.
- **The grabber drags it to any height** from 96px up to the container less 100px, which the feed
  always keeps. Released within 20px of 40%, 60% or 85% of the container, it takes that stop.
  Released under 150px, it rests. A tap on the grabber lifts a resting sheet to 60% and rests a
  lifted one. Sending rests it.
- **A take lifts it to 52%** of the container, unless the person has set a height.

**Keys.** Enter sends and Shift+Enter breaks the line. While a take is on, Enter sends it and Escape
discards it, wherever the focus is.

**Type.** The field is set at 18px, and at 20px under 768px of viewport or a coarse pointer: larger
than a bubble's 15px, because a caret is placed between letters there.`,
  ],

  adapters: [
    {
      adapter: 'Chat',
      calls: '`history()`',
      why: 'The conversation as it stands on mount.',
    },
    {
      adapter: 'Chat',
      calls: '`subscribe(listener)`',
      why: 'Every later change: a new message, and each token of a streaming reply.',
    },
    {
      adapter: 'Chat',
      calls: '`send(text, attachments?)`',
      why: 'What the reader typed, with whatever the composer has staged.',
    },
    {
      adapter: 'Chat',
      calls: '`retry?(messageId)`',
      why: 'Retries a visible failed message when the adapter supports it.',
    },
    {
      adapter: 'Chat',
      calls: '`interrupt?()`',
      why: 'The Stop pill on the thinking row, shown only when the adapter supports it.',
    },
    {
      adapter: 'Chat',
      calls: '`commands?()`',
      why: 'The slash picker, opened by a `/` at the start of the composer. Without it, `/` is text.',
    },
    {
      adapter: 'Chat',
      calls: '`runCommand?(line)`',
      why: 'A sent `/` line. Its reply comes back as text, and both render as system rows.',
    },
    {
      adapter: 'Chat',
      calls: '`openSource?(location)`',
      why: 'A click on a source chip under an agent bubble, with the cited `path#L3-L5`.',
    },
  ],

  adapterNotes: `Chat takes no other adapter. It never fetches, never stores, and never reads a clock — a bubble's
time comes from the message's own \`at\`.

**Streaming is a rule about ids, not a second method.** The adapter re-emits a message with the same
\`id\` and a longer \`text\`, \`streaming: true\` throughout; the emission that drops the flag is \`done\`.
Chat renders that as one bubble that grows with a caret on the end. A \`streaming\` message with no
text yet is the agent thinking, and renders as the thinking row rather than an empty bubble. When the
adapter provides \`interrupt\`, that row carries a Stop pill; without it, the row is just the dots.

**Slash commands come from the adapter, not the config.** With \`commands\`, a composer line starting
with \`/\` opens a picker over the composer: arrows move, Tab or Enter pick, Escape closes, and a
command with \`args\` keeps completing its one argument after the space. A sent \`/\` line goes to
\`runCommand\`, never to \`send\`, and the line and its reply render as dim centred system rows.
"New conversation" is the adapter's \`/reset\`, not a button.`,

  slots: [
    {
      slot: 'transcribe',
      what: 'A `(audio: Blob, options?: { signal?: AbortSignal }) => Promise<string>` that turns audio into text. Given it, the centre control of the composer is a microphone. Tap it and speak: the words arrive live at the caret, in the same field, and the take ends one of three ways. **✕** discards it, **■** keeps the text and hands back the keyboard with the caret after the piece, **↑** sends the message with the piece in it. The next take lands wherever the caret is then. Chat calls the function with a complete 16 kHz mono WAV (`audio/wav`): about every 1.5s with the audio since the last cut, which is the live preview, and once more with the whole recording when the take ends, which is the only answer that reaches the draft. `signal` aborts a request whose answer is no longer wanted; honouring it is optional. Empty, or a browser with no `navigator.mediaDevices.getUserMedia` or no `AudioContext`, renders no mic and changes nothing. Chat never learns which speech service is behind the function. For stories and tests the kit exports `fakeTranscriber(script)`, which answers with as many words of `script` as the audio is long.',
    },
    {
      slot: 'attach',
      what: 'Replaces the row of staged chips inside the composer. It is called with `stage`, which is what the next message is sent with; `Upload.Picker` is what belongs here, so an attachment is a file that really went somewhere. The row is put away while the composer rests on one line. The composer\'s paperclip opens it, and in the same tap clicks the first `input[type="file"]` inside the slot, so one tap reaches the file dialog. A staged file or a paste keeps the row open, and a send puts it away and remounts the slot. The second argument, `pasted`, is the files last pasted into the composer (a screenshot on Ctrl+V), a new array per paste: pass it to `Upload.Picker`\'s `incoming` and a paste uploads like a pick. Empty falls back to the built-in paperclip, which stages a name and a size and uploads nothing, pasted files included.',
    },
  ],

  example: `import { Chat, fakeChat, fakeTranscriber } from 'golem-ui'
import 'golem-ui/styles.css'

;<Chat
  config={{
    placeholder: 'Message Golem…',
    emptyState: 'Ask about a ticket, a customer or the day’s report.',
    agentName: 'Golem',
    userName: 'Nadia',
    markdown: true,
    showTimestamps: false,
    maxComposerLines: 6,
    followKeyboard: true,
    micLabel: 'Speak',
    labels: {
      send: 'Send',
      attach: 'Attach a file',
      stop: 'Stop and edit',
      edit: 'Edit',
      discard: 'Discard this take',
      resize: 'Drag to resize, tap to toggle',
      listening: 'Listening…',
      transcribing: 'Transcribing…',
      notTranscribed: 'Not transcribed',
      landed: 'In the text',
      nothingHeard: 'Nothing was heard.',
      micRefused: 'The microphone could not be opened.',
    },
  }}
  adapters={{ chat: fakeChat() }}
  transcribe={fakeTranscriber('The Kona rear wheel is trued and back on the bike.')}
/>`,

  failureModes: `- **Invalid config.** Chat renders an error card instead of the conversation, in dev and in prod,
  naming every field that failed. An unknown field is a failure too — \`showtimestamps\` does not
  quietly become \`showTimestamps\`.
- **The last message is the reader's.** Chat reads that as a reply the agent owes and shows the
  thinking row until an agent message arrives. A history that *ends* on a user message therefore
  looks like it is still waiting, which is usually true and occasionally a surprise.
- **A message is sending or failed.** The adapter keeps it in the complete conversation with
  \`delivery: 'pending'\` or \`'failed'\`. Chat dims a pending bubble and labels it Sending; a failed bubble
  says Not sent and offers Retry only when the adapter provides \`retry\`. Neither state shows the agent
  thinking row.
- **A command rejects.** \`runCommand\` throws for an unknown name or a bad argument. The typed line
  stays as a system row and the error shows in the strip under the feed, as written.
- **Sending rejects.** Chat keeps the cleared composer clear, so it never overwrites a newer draft, and
  shows the error from the adapter. The adapter still owns the failed message and its retry.
- **History rejects.** Chat shows the adapter error and keeps any conversation delivered through
  \`subscribe\`; a live update never disappears behind a late history failure.
- **The reader has scrolled up.** New messages stop moving the list; it follows the newest message
  only while it is already within 48px of the bottom. A stream cannot yank the page out from under
  someone reading.
- **A new adapter object on every render.** Chat re-subscribes when the \`adapters\` prop changes
  identity, which replays \`history()\` and can double a stream. Build adapters once, outside render.
- **Markdown is a subset.** Fenced code, bullet and numbered lists, bold, italic, inline code, and
  \`http(s)\` links. Anything else — tables, images, raw HTML — renders as the characters it is, which
  is also what a half-written token mid-stream does.
- **The built-in paperclip uploads nothing.** It stages a name and a size, which is enough to show
  the chip and enough for an adapter that only wants the metadata. For an attachment that is a real
  file in a real folder, host \`Upload.Picker\` in the \`attach\` slot.
- **Chat's parent has no definite height.** The sheet's stops and the 52% a take lifts it to are
  fractions of the Chat container, and a container that is only as tall as its content gives them
  nothing to measure. Put Chat in a parent with a height, as \`Shell\`'s \`chat\` slot is.
- **No transcriber, no microphone.** The mic exists only when the app passes \`transcribe\` *and*
  the browser exposes \`navigator.mediaDevices.getUserMedia\` and \`AudioContext\`. On http:// or an
  old browser the composer is attach, field and send.
- **The microphone is refused.** \`labels.micRefused\` shows as one line in the sheet, the take never
  starts, and the next keystroke clears the line. The draft is untouched.
- **A live chunk rejects.** The preview keeps the words it had and the next chunk is asked as usual;
  nothing is shown, because the final transcription is still to come.
- **The final transcription rejects.** The Error's own message shows in the sheet, the status reads
  \`labels.notTranscribed\`, and the recording is kept: ↑ or ■ asks again with the same audio, ✕
  discards it. Nothing is sent and the draft is untouched.
- **Nothing was heard.** A final answer that is empty leaves the draft as it was and shows
  \`labels.nothingHeard\`, even when the take was ended with ↑.
- **The transcriber expects a recorder's format.** Before 0.3.0 the function received one
  \`audio/webm\` blob per take. It now receives \`audio/wav\`, several times per take. Read the type
  off \`audio.type\` when naming the upload.
- **An ancestor has a CSS transform.** While a phone keyboard is up, Chat is \`position: fixed\` on
  the visible viewport, and a transformed ancestor captures fixed children. Set
  \`followKeyboard: false\` there and let the app place the page.
- **Timestamps are UTC**, read straight off the ISO string, so a bubble reads the same everywhere.
  For local time, put local time in \`at\`.`,
}
