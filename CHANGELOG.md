# Changelog

## 0.3.0

- `Chat` — the composer is a bottom sheet, one field for the keyboard and the voice.
  - **The sheet.** At rest it is one line with 44px controls: paperclip, field, mic, send. A grabber
    drags it to any height, with soft stops at 40%, 60% and 85% of the Chat container (not the
    window); a tap on the grabber toggles 60%. The field is set at 18px, 20px on a phone.
  - **Dictation.** With `transcribe`, the mic is the centre control. Live words arrive at the caret
    in the same field; ✕ discards, ■ keeps the text for editing with the caret after the piece, ↑
    sends. The next take lands at the cursor. Escape discards and Enter sends while a take is on.
  - **The keyboard.** While a phone keyboard is up, Chat pins itself to `visualViewport`, so the
    composer sits on the keyboard. `followKeyboard: false` turns that off.
  - **Keys are unchanged:** Enter sends, Shift+Enter breaks the line.
  - **Config, all optional:** `labels` (every word the composer shows, for apps in another
    language) and `followKeyboard`. `micLabel` still names the mic at rest.
  - **`transcribe` is called differently.** It now receives 16 kHz mono `audio/wav`, once per live
    chunk (about every 1.5s) and once more with the whole take, where it used to receive one
    `audio/webm` blob. Its second argument is an optional `{ signal }`. A transcriber that reads the
    type off `audio.type` needs no change.
  - **The `attach` slot moved.** Its row sits inside the sheet and is put away at rest; the
    composer's paperclip opens it and clicks the first file input inside it. The paperclip is no
    longer replaced by the slot.
- `fakeTranscriber(script)` — a transcriber with no speech service, for stories, demos and tests.
- `MicButton` is still exported; `Chat` no longer uses it.

## 0.2.4

- `Chat` — pasting a file into the composer (a screenshot on Ctrl+V) attaches it. With an `attach`
  slot the files are handed over as its second argument, `pasted`; `Upload.Picker` takes them as the
  new per-use prop `incoming` and uploads them like picked files. With the built-in paperclip they
  stage as chips. A screenshot's paste no longer drops into the draft; copied text that brought a file
  along still pastes its text.

## 0.2.3

- `Auth` — the member list reads on a phone. Each row is the whole name (wrapped, never cut), the
  address under it and the role as a pill; nothing else. For a managing role a tap opens that member
  — a bottom sheet on a phone, a dialog on a wide screen — holding the role, **Reset password** (the
  link with Copy and, where the browser has it, Share) and **Remove**, behind a confirm and still not
  drawn for yourself. The invite is a role and **Invite** at the top, and its link gets the same Copy
  and Share. Two new optional `copy` fields, `inviteExpiry` and `resetExpiry`, put a line under each
  link saying how long it lasts; left empty, no line is drawn. Adapters and the rest of the config
  are unchanged, and links are no longer copied to the clipboard on their own: Copy does it.

## 0.2.2

- `Chat` — an optional microphone on the composer. Hand it `transcribe?: (audio: Blob) =>
  Promise<string>` and, where the browser has a microphone, the composer grows a mic button: tap to
  record, tap again to stop, Escape discards. The recognized text is appended to the draft and
  nothing is sent by itself. No prop, or no microphone, renders exactly the composer that was there
  before. `micLabel` names the button. golem-ui stays agnostic of any speech service.

## 0.2.1

- `Auth` — a manager resets a member's password instead of removing and re-inviting them: **Reset
  password** next to Remove in the member list mints a link, and a route carrying `reset=` opens the
  sign-in card in choose-a-new-password mode. Two optional `Identity` methods back it,
  `resetPassword(userId)` and `setPassword(token, password)`; an adapter without them is unchanged.

## 0.2.0

- `Brain` — a new component and a new `Brain` adapter: a knowledge map read as passages, master-detail
  on the desktop and a navigation stack on the phone. Relative links open in the reader, `open()`
  reports what the reader opened, and a passage the agent cited can be opened by citation.
- `Shell` — real app chrome: a thin top bar with icon buttons, the chat behind a toggle, a bottom
  menu bar with icon over label at every width, and a fixed frame. The chat column is drag-resizable
  at desktop width, `chat={null}` renders the canvas alone, and crossing into the phone layout puts
  the chat sheet away.
- `Chat` — slash commands from the adapter with a picker, a Stop pill on the thinking row via an
  optional `interrupt` on the adapter, pending messages that stay visible, history load failures
  shown and cleared on recovery, and a restyle.
- `Editor` — a focus slot: open at a source passage, placed by version and passage text. A record's
  draft is parked on a move instead of saved with the next config, and a CRLF record stays CRLF.
- `RecordForm` — versioned saves: a record is saved against the version read and a stale save asks,
  with the fields the reader did not change marked in the conflict list and the form checked again
  before Keep mine.
- Dark theme across `Shell`, `Chat`, `Auth` and `RecordForm` — shared tokens, so popovers, member
  rows and cards invert.

## 0.1.1

First public release.

Nine components, each with the same outer shape — `config` (plain JSON-serializable data, validated
by a `.strict()` Zod schema on mount) and `adapters` (interfaces the app wires; the component never
imports a data layer, a router or a fetch). Invalid config renders a loud error card naming the field
and the rule, in dev and in prod.

- `Auth` — the door and the guest list: sign-in, sign-up, invites, the member list, and a role guard.
- `Chat` — the conversation with the agent: a following message list, a growing composer, replies that stream in.
- `Editor` — one markdown document, edited by a person and by the agent at once, merged line by line.
- `RecordForm` — one record being written: a create form or an edit form, from one field list.
- `RecordList` — many records of one type: a table at desktop width, cards on a phone, from one config.
- `Report` — one dated document, rendered from markdown, printable, with the past ones under it.
- `Shell` — the app frame: a chat column, the canvas beside it, and a top bar — tabs on a phone.
- `Timeline` — dated entries read downwards, newest first: the log of what happened.
- `Upload` — files and photos in, a gallery out — and a picker a composer can host.

Adapters: `Records`, `Files`, `Identity`, `Chat`, `Clock`, `Navigation`. An in-memory fake ships for
each one (`fakeRecords()`, `fakeFiles()`, …), so stories and tests run with no backend and no network.

Peer dependencies: react and react-dom 19. Styles ship as one stylesheet at `golem-ui/styles.css`.
