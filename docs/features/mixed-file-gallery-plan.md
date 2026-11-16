# Mixed-file gallery: plan

Status: **Finalized after required human input (user decisions D1 and D2, 2026-11-15).**

Verification clarification (T1 supervisor ruling, 2026-11-15): AC5's obsolete string removal is checked with
`git grep -n media_not_supported -- apps packages modules` (no matches). Historical plans retain their original
descriptions, including the criterion's own wording; a repository-wide zero-match check is self-referential.

User-approved baseline exception (E2E repair, 2026-11-15): “Correct this one stale baseline” authorizes only
`apps/web/playwright/snapshots/timeline/timeline.spec.ts/spoiler-uncovered-linux.png` to include the Copy text action
already present at pre-feature base `8cebe7cd01`. The original valid spoiler fixture and all behavior assertions remain.
All other baseline byte-identity requirements still apply; the original plan wording below is retained for context.

Feature slug `mixed-file-gallery`, branch `melodic-fireant`, worktree
`/home/sinkerine/.paseo/worktrees/0w88rorz/melodic-fireant`, base `refs/remotes/origin/develop` at `8cebe7cd01`.
User request: "support gallery upload multiple files in one message also for non image/video file type, see if backend
support is needed".

## Decisions

| #   | Question                                        | Decision                                                                                                                                                                                                                                                                                                                                                                                                                   | Source                        |
| --- | ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| D1  | Mixed selection (e.g. 2 photos + a PDF)         | **One gallery for everything.** Any mix of images, videos, audio and other files goes through the one media dialog. With 2+ items and **Group items** checked (the default), it sends **one** MSC4274 gallery event in selection order with a shared caption. This supersedes media-upload D3 (the legacy "Upload files" split) for chat uploads.                                                                          | User, 2026-11-15              |
| D2  | Timeline rendering of audio/file items          | **Images/videos in the grid, files as list rows.** Visual items stay in the existing tile grid. Audio and file items render below it as a `Files` list. Each row has an icon, the name, the size and `Download <name>`. An audio row's name also opens the lightbox player.                                                                                                                                                | User, 2026-11-15              |
| D3  | Which dialog                                    | Reuse `MediaUploadDialog` / `MediaUploadDialogViewModel` / `MediaUploadDialogView`; no rename. `UploadConfirmDialog` stays only for `singleMxcUpload` (`/myavatar`, `/roomavatar`, `slash-commands/utils.ts:57`) and is otherwise untouched. If knip reports `UploadConfirmDialogResult` or the `files` prop as unused after `ContentMessages` stops importing it, drop only what knip names.                              | Design (follows D1)           |
| D4  | Grouping default                                | `Group items` is shown and checked by default for 2+ items of any kind. Unchecked sends separate events in order, with the caption on the last one (unchanged rule).                                                                                                                                                                                                                                                       | Design (follows D1)           |
| D5  | Per-item msgtype                                | Galleries classify each file exactly like `sendContentToRoom`. `image/*` → `m.image`, `audio/*` → `m.audio`, `video/*` → `m.video`, anything else → `m.file`. When metadata or thumbnail processing fails, the item falls back to `m.file` (an `UploadFailedError` while uploading a thumbnail still fails the send). Today one undecodable image or video aborts a whole gallery; afterwards it becomes an `m.file` item. | Design                        |
| D6  | Loading non-visual items                        | When it renders, the gallery resolves only image and video sources and thumbnails. Audio sources are resolved only when the lightbox opens. File sources are fetched only by `Download`. A failed download is retried with a fresh `MediaEventHelper`, because `LazyValue` caches a rejected promise (`apps/web/src/utils/LazyValue.ts`).                                                                                  | Design                        |
| D7  | Text surfaces for galleries with no image/video | An uncaptioned gallery with no image/video item uses its comma-joined file names in the room-list preview (`MessageEventPreview`) and the notification text (`TextForEvent`), matching how a single uncaptioned `m.file` shows its file name. Galleries with an image/video item keep today's "Image" / "sent an image." wording. The reply tile (`MImageReplyBody`) is unchanged.                                         | Design                        |
| D8  | Media hiding                                    | "Show media" hides only the visual grid. File rows are always shown, as single `m.file` events are never hidden. `MediaEventHelper.canHide` is true for a gallery only when it has a visual item. Row downloads work while media is hidden. An audio row opens the lightbox only when media is visible or the gallery has no visual items, so hidden images never show up through the lightbox.                            | Design                        |
| D9  | Download permission hints                       | Row downloads match single `m.file` tiles (`FileBodyViewModel`), which do not check module `allowDownloadingMedia` hints. The lightbox `DownloadButton` and the action bar keep checking them, as today.                                                                                                                                                                                                                   | Design (consistency)          |
| D10 | Backend                                         | **No homeserver, protocol or Hermes change is required.** See [Backend investigation](#backend-investigation). The Hermes audio-STT behaviour (E1) is an optional follow-up outside this feature and needs separate user authorization. Nothing outside this worktree is edited, and nothing is deployed.                                                                                                                  | Investigation                 |
| D11 | Limits                                          | Keep `MAX_GALLERY_ITEMS = 60` (MSC4274's event-size rationale). No new event-size guard: a homeserver `M_TOO_LARGE`/413 on send already goes through the existing `sendGalleryToRoom` error dialog.                                                                                                                                                                                                                        | Design (no speculative guard) |
| D12 | Flag                                            | Default on. No Labs flag or setting.                                                                                                                                                                                                                                                                                                                                                                                       | Repository rule               |

Required docs:

- **DOC1** `docs/features/composer.md` "Attachments and captions": replace the "Audio and other non-media files use the
  legacy Upload files dialog" paragraph. It should describe the single dialog for every file type, grouping of mixed files, the file rows
  with Download, and the 60-item limit. Keep the testing note: E2E runs when a feature is first added, future pushes and
  deployments do not rerun it, and existing unit tests must still run.
- **DOC2** `AGENTS.md` (root): keep the orchestrator's `qex-e2e web-chrome` declaration and E2E text. Add a "Scratch
  paths" note listing `$SCRATCH` (below) for Playwright output, the Nx cache and E2E reports, with the matching setup
  (`mkdir -p`) and teardown (copy evidence to the run directory, then remove only this run's subdirectory).

## Goal and acceptance criteria

**Goal.** From any chat upload entry point, a user can select any mix of images, videos, audio and other files. They
review the selection in one dialog and send it as **one message** with a shared caption. Recipients see visual items in
the grid and every other file as a downloadable row, and each download returns the original bytes under the original
name. This works in plaintext and encrypted rooms, in the main timeline and in threads.

### What exists today (verified at `8cebe7cd01`)

| Piece                                                                               | Current behaviour                                                                                                                                                                                                                                                                                                                                                              |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ContentMessages.sendContentListToRoom` (`apps/web/src/ContentMessages.ts:492-686`) | Splits `okFiles` with `isGalleryItemFile` (`:549-550`). Images and videos go to `MediaUploadDialog`, everything else to the legacy `UploadConfirmDialog` (`:626-635`) as separate events.                                                                                                                                                                                      |
| `sendGalleryToRoom` (`:833-920`)                                                    | Rejects any non-image/video file (`:847`), and computes `itemtype` as image-or-video (`:887`).                                                                                                                                                                                                                                                                                 |
| `MediaCaptionContent.ts`                                                            | `GALLERY_ITEM_MSGTYPES = {m.image, m.video}` (`:28`). `createGalleryEventContent` throws for other outgoing item types (`:114`). **Incoming** validation (`isGalleryItemContent`) already accepts all four captionable types.                                                                                                                                                  |
| `MediaUploadDialogViewModel` / `MediaUploadDialogView`                              | Rejects non-media files added from inside the dialog (`media_not_supported`). The item `kind` is `"image" \| "video"`, the Add input has `accept="image/*,video/*"`, and the list is labelled `Selected media`.                                                                                                                                                                |
| `MGalleryBodyView` / `GalleryBodyViewModel`                                         | **Already renders** `m.audio`/`m.file` items, as grid tiles with name and size (story `Mixed`, `GalleryBodyViewModel.test.ts:36`). Clicking a tile opens `ImageView`, which shows `<audio>` or the file name plus a `DownloadButton` (`ImageView.tsx:662-725`). `load()` resolves **every** item's source; in encrypted rooms that decrypts whole files when the tile renders. |
| Text surfaces                                                                       | An uncaptioned gallery reads "Image" in the room-list preview (`MessageEventPreview.ts:29-36`) and "sent an image." in notifications (`TextForEvent.tsx:422-426`), whatever its item types. `MediaEventHelper.canHide` is true for every gallery (`MediaEventHelper.ts:172`).                                                                                                  |
| Entry points                                                                        | Timeline/composer drop (`FileDropTarget`), paste (CIDER and WYSIWYG), the Attach picker, and module `ComposerFileInsert` all reach `RoomUploadViewModel.sendFiles` → `sendContentListToRoom` with the composer caption draft (media-upload feature).                                                                                                                           |

### Acceptance criteria

Fixture files used below: `riot.png` (13,818 bytes), `5secvid.webm` (646,144 bytes) and `1sec.ogg` (3,650 bytes), all
from `apps/web/playwright/sample-files`. The E2E spec builds these inline as Buffers with literal contents:

- `report.pdf` (`application/pdf`): `"%PDF-1.4\n% mixed-file-gallery fixture\n%%EOF\n"`, 44 bytes;
- `notes.txt` (`text/plain`): `"mixed-file-gallery notes\n"`, 25 bytes;
- `noext` (MIME type `""`): bytes `[0, 1, 2, 3, 255]`, 5 bytes.

The new test module `multi-upload-module.js` inserts `testfile.txt` (`text/plain`, `"test"`, 4 bytes) and `notes.md`
(`text/markdown`, `"# notes\n"`, 8 bytes).

**AC1 — Every entry path opens the one dialog for any file type and sends one message.** Every cell of the
[entry-path matrix](#entry-path-matrix) opens `MediaUploadDialog` for a multi-file selection containing non-media
files. The cells are six entry paths × {room, thread} in a plaintext room, plus encrypted {room, thread}. With `Group
items` checked, `Send` posts exactly one gallery event in that context. The legacy `Upload files` dialog never opens for
a chat upload.
_Evidence:_

- Unit: `ContentMessages.test.ts` drives real `sendContentListToRoom` with (a) `[report.pdf]`, (b) `[notes.txt, noext]`
  and (c) `[riot.png, report.pdf, 1sec.ogg]`. It asserts that `Modal.createDialog` receives `MediaUploadDialog` once
  with all files in order and never receives `UploadConfirmDialog`.
- Unit: `RoomUploadViewModel.test.tsx` (existing) keeps proving that input, drop, paste and `ComposerFileInsert` reach
  `sendFiles` with the caption draft.
- E2E: matrix cells M1–M12 and E1–E2, each run through the real UI and the real Synapse.

_Pass when_ every unit case passes and every matrix cell passes with the cell's literal expectations (title, no
`Upload files` dialog, one gallery event with the listed itemtypes and the context's relation).

**AC2 — The dialog presents every kind.** The list `Selected files` has one item per file in selection order:

- an image shows `<img alt=name>`;
- a video shows `<video controls>` labelled with the name;
- an audio file shows `<audio controls>` labelled with the name;
- any other file shows a file row with a document icon and the name, and no preview.

Each item shows `name · size` and a `Remove <name>` button. Preview object URLs exist only for images, videos and audio.
The title is:

- `Send an image` or `Send a video` for one visual item;
- `Send a file` for one audio or other file;
- `%(count)s images selected` / `%(count)s videos selected` when every item is an image or every item is a video;
- `%(count)s files selected` when every item is audio or another file;
- `%(count)s items selected` otherwise.

`Add` opens a picker with no `accept` filter.
_Evidence:_ `MediaUploadDialogView.test.tsx` renders each kind and checks the roles and names above. It also asserts the
file row has no `img`/`video`/`audio`, that the input has no `accept` attribute, and that the list is named `Selected
files`. `MediaUploadDialogViewModel.test.ts` checks every title case, and that `URL.createObjectURL` is called only for
image/video/audio and `revokeObjectURL` only for those URLs. Storybook stories `SingleFile` and `MixedWithFiles` have
new reviewed baselines. In E2E J1, the dialog for 5 mixed files lists `img riot.png`, an audio labelled `1sec.ogg`, and
rows `report.pdf`, `notes.txt`, `noext`.
_Pass when_ all of these assertions pass and the two new baselines are reviewed as described under
[Visual](#visual-baselines).

**AC3 — Grouped send produces one event carrying every item.** For 2–60 items of any mix with `Group items` checked,
`Send` or Enter in Caption sends exactly **one** `m.room.message` with `msgtype: "dm.filament.gallery"`, in dialog
order. Each `itemtypes[i]` has:

- `itemtype` per D5;
- `body` = the original file name;
- `info.size` = the original size;
- `info.mimetype` only when the file has a type;
- `info.duration` for decodable audio and video;
- image/video `w`/`h` and thumbnail fields as today;
- `url` (`mxc://`), or `file` in encrypted rooms.

The caption goes in `body`/`format`/`formatted_body` (`body: ""` when empty), together with `m.mentions` and the
reply/thread relation. Each file is uploaded byte-for-byte.
_Evidence:_ `ContentMessages.test.ts` runs real `sendGalleryToRoom` on `[image, pdf, ogg, noType]` and asserts the sent
content exactly: itemtypes `m.image`/`m.file`/`m.audio`/`m.file`, the `body` names, `info.mimetype` absent for the
untyped file, `uploadContent` called with the original `File` objects in order, and one `sendMessage`.
`MediaCaptionContent.test.ts` asserts `createGalleryEventContent` accepts every one of the four item types and still
rejects unknown ones and counts outside 2–60. E2E J1 asserts the exact plaintext event and J9 the encrypted one.
_Pass when_ these assertions pass.

**AC4 — Removal to a single item and ungrouped sends.** When one item remains, the dialog hides `Group items` and the
title follows AC2. Sending it creates one standard event (`m.file`/`m.audio`/`m.image`/`m.video`), with MSC2530
`filename` + caption `body` when captioned, or `body === filename` when uncaptioned. With 2+ items and `Group items`
unchecked, the note `The caption is sent with the last file` shows, and the items go out as separate events in order,
with the caption only on the last.
_Evidence:_ `MediaUploadDialogViewModel.test.ts` covers removal from 2 file items to 1 (title `Send a file`, `canGroup`
false), and `ContentMessages.test.ts` covers the single-file and ungrouped sends. E2E J4 checks a single `m.file` with
`filename: "report.pdf"`, `body: "solo"`. E2E J5 checks `m.file notes.txt` followed by `m.image riot.png` with caption
`last only` on the image only.
_Pass when_ these assertions pass.

**AC5 — Dialog lifecycle.** These hold for selections containing non-media files:

- `Add` (or a drop on the dialog) appends files of any type. Oversized files are skipped with `Too large to upload:
  <names>`, and existing items are kept.
- The next add or remove clears stale alerts.
- With `Group items` checked, more than 60 items shows the gallery-limit alert and disables Send. Unchecking re-enables
  Send.
- Removing the last item cancels.
- A repeated Send/Enter or Cancel calls `onFinished` once and sends once.
- Cancel/Escape sends nothing, keeps the composer draft, and records `AttachmentCancel`.
- The `upload_file|media_not_supported` string and its code path no longer exist.

_Evidence:_ `MediaUploadDialogViewModel.test.ts` checks:

- an Add of `[pdf, oversized.png]` accepts the pdf and alerts only the oversized file;
- the limit at 61 mixed items, grouped and ungrouped;
- single `onFinished` after a double `onSend`;
- cancel after the last removal.

E2E J4 checks that Add with `notes.txt` gives `2 files selected` with no alert, and that removing it gives `Send a file`.
Running `git grep media_not_supported` in the final tree returns nothing.
_Pass when_ all of these hold.

**AC6 — Send failure, cancellation and recovery.** When one item's upload fails (HTTP 500), the gallery sends no
event, shows `Upload Failed`, and restores the caption to an empty composer. When a mixed gallery is cancelled from
`UploadBar`, no event is sent and no error dialog appears. After a failure, a new attempt with the same files succeeds.
When metadata processing fails for an image, video or audio file, that item is sent as `m.file` instead of aborting
the gallery (D5).
_Evidence:_ `ContentMessages.test.ts` checks:

- a failing `uploadContent` on the 2nd of `[png, pdf]` → returns `false`, no `sendMessage`, `ErrorDialog` shown;
- a cancelled `RoomUpload` → `false`, no dialog;
- a mocked `infoForAudioFile` rejection inside a gallery → item `itemtype: "m.file"`, one event sent;
- a thumbnail `UploadFailedError` → the gallery fails.

`RoomUploadViewModel` caption restore is already covered and keeps passing. E2E J7 routes the 2nd upload POST to 500
with draft `fail me` and expects `Upload Failed`, no new gallery event, and the composer showing `fail me`. It then
unroutes, resends, and expects exactly one gallery.
_Pass when_ all of these assertions pass.

**AC7 — Encrypted rooms.** In an E2EE room, a grouped mixed send uploads every item encrypted (ciphertext upload,
`itemtypes[i].file` with `url`/`key`/`iv`/`hashes`, no `itemtypes[i].url`). Image/video thumbnails are encrypted as
today. Another member decrypts the single event and sees every item plus the caption.
_Evidence:_ in `ContentMessages.test.ts`, with `isEncryptionEnabledInRoom` true, each item has `file` and no `url`, and
`uploadContent` receives `application/octet-stream` blobs. E2E J9 runs in an encrypted room with the bot: the sender's
decrypted content and the bot's decrypted content both equal the expected gallery, with `file` on every item and no
`url`.
_Pass when_ these assertions pass.

**AC8 — Timeline rendering (D2, D8).** A gallery renders its visual items in the existing grid: up to 5 tiles, with
`+N` on the 5th tile counting only visual items. Its audio and file items appear below in a list `Files`, in gallery
order. Each row has an icon, the name, the size and a `Download <name>` button. An audio row's name is a button that
opens `ImageView` at that item's index (`n of N` counter over all items) with an `<audio>` player. When media is hidden,
only the grid becomes the `Show media` placeholder; rows stay visible and downloadable. A gallery with no visual items
never shows the placeholder, and its action bar offers no Hide action (`canHide` false).
_Evidence:_ `MGalleryBodyView.test.tsx` checks:

- grid and rows split, with overflow counted over visual items only (7 images + 2 files → `+2`);
- a `list "Files"` with rows and Download names;
- the audio button and click action;
- the hidden state: placeholder plus rows;
- files only: no grid and no placeholder.

`MediaEventHelper.test.ts` checks `canHide` is false for a gallery with only `m.file`/`m.audio` items and true when an
image is present. `GalleryBodyViewModel.test.ts` checks that an audio click with media hidden and a visual item present
does not open the lightbox, and that with only non-visual items it does. Storybook: the `Mixed` baseline is updated and
`FilesOnly` and `MixedHidden` are new, all reviewed. E2E J2 checks the tile shows `riot.png` in the grid and four rows,
and that clicking `1sec.ogg` opens the lightbox with an `audio` labelled `1sec.ogg` and counter `3 of 5`.
_Pass when_ all of these assertions pass and the baselines are reviewed.

**AC9 — Lazy loading and original-byte downloads (D6).** Rendering a gallery never fetches or decrypts an `m.file`
source. An `m.audio` source is resolved only when the lightbox opens. `Download <name>`:

- fetches the item source once, decrypting in E2EE rooms;
- saves exactly the original bytes under the original file name;
- ignores repeat clicks while a fetch is in flight (the button is disabled with `downloading` true);
- on failure shows `Download failed` and lets the next click retry with a fresh helper;
- once the view model is disposed mid-download, neither saves nor shows a dialog.

_Evidence:_ `GalleryBodyViewModel.test.ts` checks:

- `sourceUrl`/`sourceBlob` of file/audio helpers are not accessed by construction or `setVisibility(true)`;
- a double `onDownloadClick` → one `sourceBlob` read and one `FileDownloader.download({ blob, name: "report.pdf" })`;
- a rejection → `ErrorDialog` and then a successful retry through a new helper instance;
- disposal mid-download → no `download`, no dialog.

E2E J2 (plaintext) and J9 (encrypted) wait for `page.waitForEvent("download")` after `Download report.pdf`. They assert
`suggestedFilename() === "report.pdf"` and that the saved bytes equal the original Buffer. J2 also downloads `noext`
and `1sec.ogg` and compares their bytes. No request to `report.pdf`'s media ID is recorded before the click (request
listener on `/_matrix/client/v1/media/download/`).
_Pass when_ all of these assertions pass.

**AC10 — Text surfaces (D7).**

| Gallery                              | Room-list preview (`MessageEventPreview`) | Notification (`TextForEvent`)    |
| ------------------------------------ | ----------------------------------------- | -------------------------------- |
| Uncaptioned, only `m.file`/`m.audio` | `report.pdf, 1sec.ogg`                    | `<sender>: report.pdf, 1sec.ogg` |
| Uncaptioned, any visual item         | `Image` (unchanged)                       | `sent an image.` (unchanged)     |
| Captioned                            | Caption (unchanged)                       | Caption (unchanged)              |

The reply tile for a gallery whose first item is `m.file` shows the `Gallery` label and does not access that item's
source.
_Evidence:_ `MessageEventPreview.test.ts`, `TextForEvent.test.tsx` and `MImageReplyBody.test.tsx` construct real
gallery events with each item mix and assert the exact strings above. The reply-tile test also asserts
`mediaEventHelper.sourceBlob`/`sourceUrl` are never read.
_Pass when_ these assertions pass.

**AC11 — Caption edit regression on mixed galleries.** Editing the caption of a mixed gallery sends `m.replace` whose
`m.new_content.itemtypes` deep-equals the original items, `m.file`/`m.audio` included. The tile shows the new caption
and the same rows.
_Evidence:_ `MediaCaption.test.ts` has a case with `m.file`/`m.audio` items in `createMediaCaptionEditContent`. E2E
J10 edits `secret` → `secret v2` in the encrypted room and asserts the decrypted `m.new_content.itemtypes` deep-equal
the original.
_Pass when_ these assertions pass.

**AC12 — Backend compatibility (no backend change).** A real Synapse (Playwright testcontainer) accepts the mixed
gallery in plaintext and encrypted rooms. The bot client receives **exactly one** event per grouped send, carrying every
item and the caption. The received content has every field the Hermes gallery parser requires, per the
[field mapping](#hermes-field-mapping).
_Evidence:_

- **E2E (deterministic):** in J1 and J9 the `bot` client polls its timeline and gets exactly one `m.room.message` from
  the user per send, with decrypted content `toEqual` the expected gallery. Each test attaches the bot-received content
  as `bot-gallery-plaintext.json` / `bot-gallery-encrypted.json` (testInfo attachments).
- **Orchestrator host inspection (after the final E2E run):** the orchestrator, not the feature reviewer, takes both
  files from the final run's output and copies them to `$RUN/evidence/` with the run's qex job ID and source
  fingerprint. It then checks every literal field below with `jq` on the host and records each field's result in
  `$RUN/verification.md`.

`bot-gallery-plaintext.json` expected fields:

| Path                          | Expected                                                                                                         |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `.msgtype`                    | `"dm.filament.gallery"`                                                                                          |
| `.body`                       | `"Q3 **docs**"`                                                                                                  |
| `.format` / `.formatted_body` | `"org.matrix.custom.html"` / `"Q3 <strong>docs</strong>"`                                                        |
| `.itemtypes \| length`        | `5`                                                                                                              |
| `.itemtypes[0]`               | `itemtype "m.image"`, `body "riot.png"`, `info.mimetype "image/png"`, `info.size 13818`                          |
| `.itemtypes[1]`               | `itemtype "m.file"`, `body "report.pdf"`, `info.mimetype "application/pdf"`, `info.size 44`                      |
| `.itemtypes[2]`               | `itemtype "m.audio"`, `body "1sec.ogg"`, `info.mimetype "audio/ogg"`, `info.size 3650`, `info.duration` a number |
| `.itemtypes[3]`               | `itemtype "m.file"`, `body "notes.txt"`, `info.mimetype "text/plain"`, `info.size 25`                            |
| `.itemtypes[4]`               | `itemtype "m.file"`, `body "noext"`, no `info.mimetype` key, `info.size 5`                                       |
| every item                    | `url` matches `^mxc://`; no `file` and no `filename` key                                                         |

`bot-gallery-encrypted.json` expected fields (decrypted content):

| Path                   | Expected                                                                                                                               |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `.msgtype` / `.body`   | `"dm.filament.gallery"` / `"secret"`                                                                                                   |
| `.itemtypes \| length` | `3`                                                                                                                                    |
| `.itemtypes[]` order   | `[m.image riot.png 13818, m.file report.pdf 44, m.audio 1sec.ogg 3650]` (`itemtype`, `body`, `info.size`)                              |
| every item             | no `url` key; `file.url` matches `^mxc://`; `file.key.k`, `file.iv` and `file.hashes.sha256` are non-empty strings; `file.v` is `"v2"` |

Each row maps to the [Hermes field mapping](#hermes-field-mapping): the `itemtype` is a `_ITEM_KINDS` key, the URL is
`mxc://`, `info.size` is an integer, and the encryption keys are complete.
_Pass when_ the E2E assertions pass in the final run and `$RUN/verification.md` records every row of both tables as
matching, citing that run's job ID.

**AC13 — Existing behaviour and quality.**

- Image/video-only galleries, single uploads, too-large initial files (`UploadFailureDialog` first), reply/thread
  relations, `AttachmentSend`/`AttachmentCancel` analytics, and `singleMxcUpload` behave as before.
- Every unit, Storybook and visual project passes unfiltered.
- `pnpm lint` (types, oxfmt, oxlint, stylelint, workflows, knip) passes.
- `pnpm i18n` leaves no diff.
- The production build succeeds.
- Diff coverage against `origin/develop` is ≥ 80%.
- DOC1 and DOC2 are present.

_Evidence:_ the [gate commands](#commands) receipts in `$RUN/verification.md`, plus the updated
`media-caption.spec.ts` and `image-upload.spec.ts` and the unchanged regression specs from the [E2E list](#e2e-journey).
_Pass when_ every gate in the inventory is recorded as passed against the final tree's HEAD and diff fingerprint.

### Introduced state and transition inventory

| Transition                                                                            | Covered by                                                                                                                               |
| ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Add/drop any type into an open dialog; oversized rejected; stale alert cleared        | AC5, `MediaUploadDialogViewModel.test.ts`                                                                                                |
| Remove down to one item; remove last → cancel                                         | AC4, AC5                                                                                                                                 |
| Group toggle with file items; limit at 61                                             | AC5                                                                                                                                      |
| Repeated Send/Enter/Cancel (no-op after finish)                                       | AC5                                                                                                                                      |
| Per-item upload failure, retry, `UploadBar` cancel, processing fallback               | AC6                                                                                                                                      |
| Object URLs only for previewable kinds, revoked on remove/dispose                     | AC2                                                                                                                                      |
| Hidden ↔ shown media with file rows; audio click while hidden                         | AC8                                                                                                                                      |
| Download in flight (repeat no-op), failure → fresh-helper retry, dispose mid-download | AC9                                                                                                                                      |
| Lazy audio resolution on lightbox open; no file fetch on render                       | AC9                                                                                                                                      |
| Edit remount (`MGalleryBody` keyed by content JSON) keeps rows                        | AC11                                                                                                                                     |
| Overlapping separate sends                                                            | Not introduced. The existing test "should retain a pending gallery's UploadBar entry when a separate upload finishes" must keep passing. |

### Decision and doc evidence map

| Item | Evidence                                                                                                                                                                                                                                                                                                    |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1   | AC1 (matrix M1–M12, E1–E2), AC3, J1; `ContentMessages.test.ts` mixed-selection cases.                                                                                                                                                                                                                       |
| D2   | AC8, J2; `MGalleryBodyView` stories `Mixed`, `FilesOnly`, `MixedHidden`, `Downloading` with reviewed baselines.                                                                                                                                                                                             |
| D3   | AC1 (no `UploadConfirmDialog` for chat uploads); `UploadConfirmDialog.test.tsx` passes; `git diff origin/develop -- apps/web/src/slash-commands` is empty (`singleMxcUpload` untouched).                                                                                                                    |
| D4   | AC4, AC5; J5 (ungrouped) and matrix cells (grouped by default).                                                                                                                                                                                                                                             |
| D5   | AC3 (itemtype per MIME), AC6 (`infoForAudioFile` rejection → `m.file`; thumbnail `UploadFailedError` → failure).                                                                                                                                                                                            |
| D6   | AC9, J2, J9 request-listener assertions.                                                                                                                                                                                                                                                                    |
| D7   | AC10 unit tests (`MessageEventPreview.test.ts`, `TextForEvent.test.tsx`, `MImageReplyBody.test.tsx`).                                                                                                                                                                                                       |
| D8   | AC8, J3, J6; `MediaEventHelper.test.ts` `canHide`; the `GalleryBodyViewModel.test.ts` audio-click rule.                                                                                                                                                                                                     |
| D9   | `GalleryBodyViewModel.test.ts` download cases run without any module hint, and the existing hint tests (`useDownloadMedia`/`ImageView`/`EventTileActionBarViewModel` tests in G-all) keep passing unchanged.                                                                                                |
| D10  | AC12 host inspection; `git diff --name-only origin/develop...HEAD` lists only paths inside this repository; `git -C /home/sinkerine/dev/hermes-agent status --porcelain` is empty, and this mission made no commits there (orchestrator records both).                                                      |
| D11  | AC5 limit test; `rg -n "MAX_GALLERY_ITEMS = 60" apps/web/src/utils/MediaCaptionContent.ts` matches.                                                                                                                                                                                                         |
| D12  | AC13; `git diff origin/develop...HEAD -- apps/web/src/settings` adds no setting or Labs flag; the E2E runs without enabling any flag for this feature (only the pre-existing `feature_wysiwyg_composer` for the WYSIWYG cells).                                                                             |
| DOC1 | Orchestrator inspection: in `docs/features/composer.md`, `rg -n "legacy \*\*Upload files\*\*" docs/features/composer.md` returns nothing, and the "Attachments and captions" section names every file type, **Group items**, the `Files` rows with Download, the 60-item limit and the E2E policy sentence. |
| DOC2 | Orchestrator inspection: `AGENTS.md` contains `dev-scratch/element-web/melodic-fireant` with matching setup and teardown, and `agent-job estimates --cwd $W` still validates `web-chrome`.                                                                                                                  |

## Backend investigation

This section records findings only. Proposed external changes are listed separately under
[External changes](#external-changes-proposed-not-in-scope).

### Matrix protocol (MSC4274)

The proposal text (`Johennes/matrix-spec-proposals@johannes/msgtype-galleries:proposals/4274-inline-media-galleries.md`,
fetched 2026-11-15) says: _"The objects in the `itemtypes` array have the same schema as the `content` of the msgtypes
`m.image`, `m.video`, `m.audio` and `m.file`."_ The unstable msgtype is `dm.filament.gallery`. The size is bounded only
by the 65,536-byte event limit (~2,000 B for one encrypted image with a thumbnail, ~1,000 B per extra image, so "about
60"). Non-visual items carry no thumbnail, so they are smaller than image items, and 60 stays safe for normal file
names. **No protocol change is needed.**

### Homeserver (Synapse)

`m.room.message` content is opaque to the homeserver. Each file is uploaded independently through the existing media
repository (`uploadFile` → `uploadContent`, `ContentMessages.ts:392-457`), as single attachments already are. The only
homeserver-side bounds are `m.upload.size` per file (already checked by `isFileSizeAcceptable`) and the event size
(D11). **No homeserver change is needed.** E2E (AC12) proves this against the real Synapse testcontainer.

### Element receive side (this repository)

Incoming galleries with `m.audio`/`m.file` items are **already** validated (`isGalleryItemContent`,
`MediaCaptionContent.ts:58-84`), rendered (`MGalleryBodyView`, file tiles), and downloadable in the lightbox
(`ImageView` `DownloadButton` with a per-item `MediaEventHelper`, which keeps the original `body`/`filename` and
decrypts). This confirms the memory that incoming galleries support audio and files while outgoing grouping is
image/video only. The gaps on Element's side are the eager decryption of whole files when the tile renders, the
"Image" wording, `canHide`, and the D2 row presentation. This feature fixes them.

### Hermes (consumer), read-only

The checkout is `/home/sinkerine/dev/hermes-agent` on `main` at `af18b47f28` (clean; the deployed version was not
checked, since live checks were not authorized). Commit `111f21e268` ("matrix-gallery-inbound: T1 receive galleries as
one agent turn", 2026-11-09) is an ancestor of `main`.

| Question                          | Finding                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Gallery routed?                   | Yes. `adapter.py:1899-1900` dispatches `GALLERY_MSGTYPES = {"dm.filament.gallery", "m.gallery"}` to `adapter_gallery.handle_gallery_message`.                                                                                                                                                                                                                                                                                                                                                                  |
| Audio/file items accepted?        | Yes. `adapter_gallery.py:20-25` `_ITEM_KINDS` maps `m.audio` → `AUDIO` (default MIME `audio/ogg`) and `m.file` → `DOCUMENT` (`application/octet-stream`).                                                                                                                                                                                                                                                                                                                                                      |
| One turn?                         | Yes. One `_resolve_message_context` gate before any download, ordered fetch and cache, one `handle_message` (`:167-188`). Tests: `tests/plugins/platforms/matrix/test_gallery_inbound.py::test_mixed_order_and_one_dispatch` (image, video, **pdf**, …, in order) and `::test_delivered_items_choose_type` (`m.file` / `m.audio` → `DOCUMENT`).                                                                                                                                                                |
| File name                         | `adapter_media.media_filename` prefers `filename`, then `body` (`:45-51`). Element sets item `body` to the file name, so original names survive. Documents are cached under their name (`cache_document_from_bytes_async`).                                                                                                                                                                                                                                                                                    |
| Missing MIME                      | Falls back to the default MIME per kind (`:79-81`), so an untyped file is `application/octet-stream`.                                                                                                                                                                                                                                                                                                                                                                                                          |
| Size/encryption                   | Skips items when `info.size` > the adapter limit, the URL is not `mxc://`, or decryption keys are missing (`:57-82`), and lists skipped items in a `[Gallery: …]` note.                                                                                                                                                                                                                                                                                                                                        |
| Documents in a turn               | `gateway/run_inbound.py:1564-1597` `_prepend_inbound_document_notes` adds a context note for every non-image/audio/video attachment, so PDFs and text files reach the agent.                                                                                                                                                                                                                                                                                                                                   |
| Audio in a mixed gallery (nuance) | `gallery_message_type` picks `PHOTO`/`VIDEO` when any visual item is present (`adapter_gallery.py:120-124`). `gateway/run.py:2502-2507` `_event_media_is_stt_input` then returns true for `audio/*` items, so **audio sent together with images/videos goes through automatic STT**. Audio-only or audio+file galleries (`DOCUMENT`) and single non-voice `m.audio` (`AUDIO`, `adapter.py:2146-2148`) are treated as audio-file attachments. Nothing is lost; the agent gets a transcript instead of the file. |

**Conclusion: no backend support is required.** Hermes `main` already turns a mixed-file gallery into one agent turn
with every file and the caption. The only difference is the STT nuance above, which affects images+audio mixes.

### Hermes field mapping

| Element emits (`sendGalleryToRoom`, after this feature) | Hermes reads (`adapter_gallery._parse_item`)                   |
| ------------------------------------------------------- | -------------------------------------------------------------- |
| `itemtype` ∈ `m.image`/`m.video`/`m.audio`/`m.file`     | must be a key of `_ITEM_KINDS`                                 |
| `body` = original file name, no `filename` on items     | `media_filename`: `filename` or `body`                         |
| `url: mxc://…` or E2EE `file {url, key, iv, hashes, v}` | `url` or `file.url` with `mxc://`; `encrypted_file_keys(file)` |
| `info.size` (number), `info.mimetype` when typed        | `int(info.size)` ≤ max; MIME or kind default                   |
| top-level `body` caption, `m.mentions`, `m.relates_to`  | caption, mention gate, thread/reply context                    |

### External changes (proposed, not in scope)

- **E1 (optional, Hermes, needs separate user authorization).** Make audio items in a gallery that also contains
  images/videos arrive as audio-file attachments, the same as a single `m.audio`. One candidate change:
    - set a marker on the `MessageEvent` (for example `media_msgtype` is already passed to `_build_inbound_event`);
    - have `gateway/run.py:_event_media_is_stt_input` return `False` for non-voice Matrix gallery events;
    - add a test to `tests/plugins/platforms/matrix/test_gallery_inbound.py` asserting that `[image, audio]` puts the
      audio in `audio_file_paths` and not in the STT paths.

    It belongs in its own Hermes worktree and mission. This feature does not depend on it, does not edit Hermes, and runs
    nothing in the Hermes checkout.

## Design

### Data flow

```
drop (timeline/composer/thread) ─ FileDropTarget ─┐
paste (CIDER / WYSIWYG) ──────────────────────────┤
Attach picker / module ComposerFileInsert ────────┼─▶ RoomUploadViewModel.sendFiles (unchanged)
                                                  └─▶ ContentMessages.sendContentListToRoom(files, …, { captionDraft })
   1. guest / media config / UploadFailureDialog for too-large files (unchanged)
   2. all okFiles ─▶ MediaUploadDialog (VM accepts every type; kind = galleryItemKindForFile)
   3. groupItems && n ≥ 2 ─▶ sendGalleryToRoom(files)     ─ per file: prepareMediaContent → uploadFile → item
      otherwise          ─▶ sendContentToRoom per file    ─ caption on last; same prepareMediaContent
   4. analytics, reply clear, composer focus, caption result (unchanged)

receive: MGalleryBody ─▶ GalleryBodyViewModel ─▶ MGalleryBodyView
   visual items: grid (lazy URL resolution when visible, unchanged)
   audio/file items: Files rows; onDownloadClick → helper.sourceBlob → FileDownloader
   audio row click → resolve all audio sources → ImageView lightbox (existing)
```

### Module boundaries

| Layer                 | Module                                                                           | Change                                                                                            |
| --------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Pure content helpers  | `apps/web/src/utils/MediaCaptionContent.ts`                                      | Outgoing item types widened; classification and visual helpers added; `isGalleryItemFile` removed |
| Sending               | `apps/web/src/ContentMessages.ts`                                                | No split; shared `prepareMediaContent`; gallery accepts every type                                |
| Dialog VM (apps/web)  | `apps/web/src/viewmodels/room/MediaUploadDialogViewModel.ts`                     | Every kind accepted; previews only for previewable kinds; titles                                  |
| Dialog view (shared)  | `packages/shared-components/src/room/composer/MediaUploadDialogView/`            | Four kinds; `Selected files`; no `accept`                                                         |
| Gallery VM (apps/web) | `apps/web/src/viewmodels/message-body/GalleryBodyViewModel.ts`                   | Lazy non-visual sources, downloads, audio lightbox rule                                           |
| Gallery view (shared) | `packages/shared-components/src/room/timeline/event-tile/body/MGalleryBodyView/` | Grid plus `Files` rows; hidden state hides only the grid                                          |
| Timeline adapter      | `apps/web/src/components/views/messages/MGalleryBody.tsx`                        | No API change expected; test updates only                                                         |
| Event helpers/text    | `MediaEventHelper.canHide`, `MessageEventPreview`, `TextForEvent`                | D7/D8                                                                                             |

### Exact interfaces

#### `apps/web/src/utils/MediaCaptionContent.ts`

```ts
/** Media types allowed in outgoing gallery items (MSC4274 allows every captionable type). */
export const GALLERY_ITEM_MSGTYPES: ReadonlySet<string>; // = CAPTIONABLE_MSGTYPES (m.image, m.video, m.audio, m.file)

/** Item kinds rendered by gallery views. */
export type GalleryItemType = MsgType.Image | MsgType.Video | MsgType.Audio | MsgType.File;

/** The gallery item type implied by a file's MIME type, before any processing fallback. */
export function galleryItemTypeForFile(file: { type: string }): GalleryItemType; // image/* → Image, video/* → Video, audio/* → Audio, else File

/** Whether an item type is shown in the visual grid (image or video). */
export function isVisualGalleryItemType(itemtype: string): boolean;

/** Comma-joined original names of a gallery's items, or null when any item is visual. */
export function getNonVisualGalleryFallbackText(content: GalleryEventContent): string | null;

// createGalleryEventContent: same signature; accepts 2..60 items of any GALLERY_ITEM_MSGTYPES type.
// Removed: isGalleryItemFile (no remaining callers; knip forbids the dead export).
```

#### `apps/web/src/ContentMessages.ts`

```ts
/** Metadata for one file and the msgtype it is sent as, using the single-attachment fallbacks. */
interface PreparedMediaContent {
    msgtype: GalleryItemType;
    info: Partial<MediaEventInfo>; // always size; mimetype only when file.type is set; plus image/video/audio info
}

/** Classify a file and compute its info. Processing failures fall back to m.file; UploadFailedError is rethrown. */
private async prepareMediaContent(
    matrixClient: MatrixClient,
    roomId: string,
    file: File,
    abortController?: AbortController,
): Promise<PreparedMediaContent>;
```

- `sendContentToRoom` replaces its inline `if (image) … else if (audio) …` block (`:743-780`) with
  `prepareMediaContent` (same results and logging).
- `sendGalleryToRoom`:
    - the guard becomes `!files.length || files.length > MAX_GALLERY_ITEMS || !files.every(isFileSizeAcceptable)`;
    - each item is `{ itemtype: prepared.msgtype, body: file.name || _t("common|attachment"), info: prepared.info, ...media }`;
    - the upload passes `upload.abortController` as today;
    - everything else is unchanged (single-item fallback, `RoomUpload` progress, error dialogs, `promBefore`).
- `sendContentListToRoom` deletes the `mediaFiles`/`otherFiles` split, the `UploadConfirmDialog` branch and its import,
  and `confirmedOther`. `MediaUploadDialog` receives all `okFiles`. Signatures and `SendContentListResult` are
  unchanged.

#### `MediaUploadDialogViewModel` (signatures unchanged; behaviour per AC2/AC5)

- `onAddFiles` partitions into accepted and too-large only.
- `kind` = `galleryItemTypeForFile` mapped to `"image" | "video" | "audio" | "file"`.
- `previewUrl` = `URL.createObjectURL(file)` for image/video/audio, otherwise `null`; revoke only non-null URLs.
- Title keys (apps/web `upload_file`): keep `media_title_image`, `media_title_video`, `media_title_images`,
  `media_title_videos`, `media_title_items`; add `media_title_file` "Send a file" and `media_title_files`
  `{one,other}` "%(count)s files selected"; delete `media_not_supported`.

#### `MediaUploadDialogView` (shared)

```ts
export interface MediaUploadItemSnapshot {
    id: string;
    fileName: string;
    fileSize: string;
    kind: "image" | "video" | "audio" | "file";
    /** Object URL owned by the view model; null for files without a preview. */
    previewUrl: string | null;
}
// MediaUploadDialogViewSnapshot / Actions / Props unchanged.
```

- Audio items render `<audio src controls preload="metadata" aria-label={fileName}>`. File items render a compact row:
  `DocumentIcon` (`@vector-im/compound-design-tokens/assets/web/icons`, `aria-hidden`), then `fileName · fileSize`,
  then the `Remove <name>` `IconButton` inline.
- The list is `aria-label={_t("upload_media|selected_files")}`. The shared key `upload_media|selected_media` is
  replaced by `upload_media|selected_files` "Selected files".
- The hidden Add input drops `accept`.
- CSS module: add `.fileRow` (flex, gap `--cpd-space-2x`, padding `--cpd-space-2x`, background
  `--cpd-color-bg-subtle-secondary`, radius `--cpd-space-2x`) and `.audio` (full width). Existing image/video rules
  are unchanged, so existing baselines must not change.

#### `MGalleryBodyView` (shared)

```ts
export interface MGalleryItemSnapshot {
    // …existing fields…
    /** True while this item's download is being fetched. */
    downloading: boolean;
}
export interface MGalleryBodyViewActions {
    onItemClick: (index: number, event: React.MouseEvent<HTMLElement>) => void;
    onShowMediaClick: () => void;
    onItemLoad: (index: number) => void;
    onItemError: (index: number) => void;
    /** Save the original file of the item at `index` (indices are positions in `items`). */
    onDownloadClick: (index: number) => void;
}
```

Rendering contract:

- `visual = items` filtered to `m.image`/`m.video` (each keeps its original index). The grid renders when
  `visual.length > 0`:
    - `data-count` = visible tile count;
    - tiles are `visual.slice(0, MAX_VISIBLE_GALLERY_TILES)`;
    - overflow = `visual.length - MAX_VISIBLE_GALLERY_TILES` on the 5th tile;
    - all callbacks use the original index.
- When `!mediaVisible`, the grid is replaced by `HiddenMediaPlaceholder` (only if `visual.length > 0`).
- Non-visual items render `<ul aria-label={_t("gallery|files")}>` ("Files"). Each `<li>` holds:
    - an icon (`AudioIcon` for `m.audio`, `DocumentIcon` for `m.file`);
    - the name: a `<button>` for `m.audio` (`onItemClick(index)`, `disabled={inhibitInteraction}`), plain `Text` for `m.file`;
    - the size as `Text`;
    - `item.error` → `gallery|error` text;
    - `IconButton` `DownloadIcon` with `aria-label={_t("gallery|download_item", { name })}` ("Download %(name)s"),
      `disabled={inhibitInteraction || item.downloading}`.
- New shared keys: `gallery|files` "Files", `gallery|download_item` "Download %(name)s".
- Stories: update `Mixed` (now rows); add `FilesOnly`, `MixedHidden` and `Downloading`.

#### `GalleryBodyViewModel`

- Props are unchanged. It owns `private readonly downloader = new FileDownloader()` and
  `private helpers: MediaEventHelper[]` (mutable for retry).
- Initial `placeholder` is `"none"` for non-visual items. `downloading` starts `false`.
- `load()` maps only visual indices (resolving their `sourceUrl` and `thumbnailUrl`, as today).
- `onItemClick(index, event)` exits when the view model is disposed or `inhibitInteraction` is set. A visual item
  requires `mediaVisible`. An audio item requires `mediaVisible ||` no visual items. It then calls `preventDefault`,
  awaits `load()` when media is visible and every audio helper's `sourceUrl` (failures → `onItemError(i)`), and calls
  `openLightbox` with the existing item list (`src: contentUrl ?? ""`). Files keep `src: ""`; the lightbox
  `DownloadButton` uses the helper.
- `onDownloadClick(index)`:
    1. Return immediately when disposed, `inhibitInteraction`, or the item is already `downloading`.
    2. Set `downloading` to true.
    3. `blob = await helpers[index].sourceBlob.value`, then
       `await downloader.download({ blob, name: helpers[index].fileName })` unless disposed.
    4. On error and not disposed: destroy the helper, replace it with
       `new MediaEventHelper(galleryItemToMediaContent(item))`, and show `ErrorDialog` with title
       `timeline|download_failed` and description `timeline|download_failed_description`.
    5. `finally`: set `downloading` to false when not disposed.
- Use `this.snapshot.merge`, arrow-function actions and `this.disposables` as today.

#### Text and hide helpers

- `MediaEventHelper.canHide`: `isGalleryContent(content) ? content.itemtypes.some((i) => isVisualGalleryItemType(i.itemtype)) : …`.
- `MessageEventPreview.getTextFor`: for an uncaptioned gallery, use `getNonVisualGalleryFallbackText(content) ??
  _t("event_preview|prefix|image")` as the body.
- `TextForEvent`: for an uncaptioned gallery with fallback text, `senderDisplayName + ": " + text`; otherwise the
  existing `timeline|m.image|sent`.

### Errors

| Case                                           | Behaviour                                                                                    |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Added file too large                           | Inline `Too large to upload: <names>`; the item is skipped.                                  |
| More than 60 grouped items                     | Inline limit alert, Send disabled (unchanged).                                               |
| Item metadata or thumbnail processing fails    | The item is sent as `m.file` (D5); a thumbnail `UploadFailedError` fails the send.           |
| Upload, send or 413 failure                    | Existing `Upload Failed` dialog; no event; caption restored (unchanged path).                |
| Download fails                                 | `Download failed` dialog; the row is re-enabled; the next click retries with a fresh helper. |
| Audio source resolution fails on lightbox open | `item.error`; the lightbox still opens for the other items.                                  |
| Disposal during load or download               | Nothing applied; helpers destroyed (unchanged pattern).                                      |

### Compatibility

- Wire format: unchanged event shape. Only the set of outgoing `itemtype` values grows, as MSC4274 allows. Image/video
  galleries are byte-for-byte the same, except that a broken image/video item now degrades to `m.file` (D5).
- Older Element builds (and this one before the change) already render incoming `m.audio`/`m.file` items as tiles.
  Other clients without gallery support show `body` (the caption, or empty), which is the existing MSC4274 behaviour.
- Existing callers: `sendContentListToRoom`, `sendGalleryToRoom` and `sendContentToRoom` keep their signatures.
  `singleMxcUpload` keeps `UploadConfirmDialog`. Module `ComposerFileInsert` now sees the media dialog with `Send`
  instead of `Upload`.

### Conventions

- MVVM per `docs/MVVM.md`: dumb shared views with stories; view models in `apps/web/src/viewmodels/`; actions as arrow
  properties; `snapshot.merge` without equality guards.
- Existing headers stay. Any new file gets `Copyright 2026 sinkerine` with
  `SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Element-Commercial`.
- Named exports, TSDoc on exports, Compound tokens and icons only, CSS modules in shared-components.
- Run `pnpm i18n` after string edits (both `en_EN.json` files). No Labs flag.

## Tasks

One task. No split criterion applies: there is no external producer (D10), the shared view changes and their
apps/web consumers are tightly coupled through one built interface and shared i18n generation, so there is no real
parallel gain, and the change fits one worker's context.

### T1 — Mixed-file galleries end to end (wave 1)

- **Goal:** implement D1–D12 and AC1–AC13, with unit tests, stories and baselines, Playwright specs, DOC1 and DOC2.
- **Owned files:**
    - apps/web source:
        - `apps/web/src/utils/MediaCaptionContent.ts`, `MediaCaptionContent.test.ts`, `MediaCaption.test.ts`
        - `apps/web/src/utils/MediaEventHelper.ts`, `MediaEventHelper.test.ts`
        - `apps/web/src/ContentMessages.ts`, `ContentMessages.test.ts`
        - `apps/web/src/viewmodels/room/MediaUploadDialogViewModel.ts`, `.test.ts`
        - `apps/web/src/components/views/dialogs/MediaUploadDialog.tsx`, `MediaUploadDialog.test.tsx`
        - `apps/web/src/viewmodels/message-body/GalleryBodyViewModel.ts`, `.test.ts`
        - `apps/web/src/components/views/messages/MGalleryBody.tsx`, `MGalleryBody.test.tsx`,
          `MImageReplyBody.test.tsx`
        - `apps/web/src/stores/message-preview/previews/MessageEventPreview.ts`, `.test.ts`
        - `apps/web/src/TextForEvent.tsx`, `TextForEvent.test.tsx`
        - `apps/web/src/i18n/strings/en_EN.json`
        - any co-located `__snapshots__` of these tests
        - only if knip requires it: `apps/web/src/components/views/dialogs/UploadConfirmDialog.tsx` and its test/snapshot
    - shared-components:
        - `packages/shared-components/src/room/composer/MediaUploadDialogView/*`
        - `packages/shared-components/src/room/timeline/event-tile/body/MGalleryBodyView/*`
        - `packages/shared-components/src/i18n/strings/en_EN.json`
        - baselines under `packages/shared-components/__vis__/linux/__baselines__/room/composer/MediaUploadDialogView/`
          and `…/room/timeline/event-tile/body/MGalleryBodyView/`
    - Playwright:
        - new `apps/web/playwright/e2e/file-upload/mixed-file-gallery.spec.ts`
        - `apps/web/playwright/e2e/file-upload/media-caption.spec.ts` (rewrite the "Only images and videos…" Add step and
          the "Mixed selection confirms media first then legacy audio" step to the one-gallery behaviour; `Selected
          media` → `Selected files`)
        - `apps/web/playwright/e2e/file-upload/image-upload.spec.ts` (locators only, if needed)
        - `apps/web/playwright/e2e/modules/composer.spec.ts` (`Upload` → `Send`)
        - new `apps/web/playwright/sample-files/multi-upload-module.js` (test module: an uploader option `Example multi
          uploader` that calls `api.composer.openFileUploadConfirmation([testfile.txt, notes.md], view)`; header
          `Copyright 2026 sinkerine`)
        - `apps/web/playwright/pages/ElementAppPage.ts` (only if a helper needs it; its `/^(Send|Upload)$/` already fits)
    - Docs: `docs/features/composer.md` (DOC1), `AGENTS.md` (DOC2), and this plan (status notes only).
- **Consumes:** `BaseViewModel`, `useViewModel`, `HiddenMediaPlaceholder`, `FileDownloader`, `MediaEventHelper`,
  `ErrorDialog`, `uploadFile`, `infoFor{Image,Audio,Video}File`, compound icons.
- **Produces:** the interfaces in [Exact interfaces](#exact-interfaces).
- **Dependencies:** environment setup S1–S3 and the capability probe [C0](#capability-probe-c0-before-implementation)
  must pass before T1's product edits. C0 creates `mixed-file-gallery.spec.ts` containing only J0 and J1; T1 then
  owns and extends that file.
- **Order inside T1:** shared views and strings → the shared-components build (Nx `^build`) → apps/web code → i18n →
  tests → Playwright → docs. apps/web typechecks only after the shared build that contains the new snapshot fields.
- **Unit command (targeted, after S1–S3):** U1 + U2 + U3 from [Commands](#commands).
- **Gates before handoff:** U1–U3, G-types, G-i18n, G-lint (oxlint/oxfmt on owned files, stylelint, knip), V1 (with
  reviewed baselines), and `$P exec tsc --noEmit --project apps/web/playwright`.

Review: one consolidated feature review after T1, before the full gates and E2E. No early review: the interfaces are
pinned above and everything is owned by one task. External dependencies: none required; E1 is optional and out of
scope. Everything here can run locally in this worktree.

## Test and verification

### Environment

```sh
W=/home/sinkerine/.paseo/worktrees/0w88rorz/melodic-fireant
LOCK=/home/sinkerine/dev/element-web/.git/e2e-feature-build.lock      # = $(git rev-parse --git-common-dir)/e2e-feature-build.lock
RUN=/home/sinkerine/dev/element-web/.git/worktrees/melodic-fireant/e2e-feature/mixed-file-gallery
SCRATCH=${XDG_CACHE_HOME:-$HOME/.cache}/dev-scratch/element-web/melodic-fireant
P="pnpm --config.verifyDepsBeforeRun=false"
PWS=ghcr.io/element-hq/element-web/playwright-server@sha256:94c53013f64a536b739cdcbda282b81bf2cb857f380b3a70eed5e6b374c9026d
cd "$W" && nix develop        # Corepack pnpm + Node 24 + Chromium LD_LIBRARY_PATH (flake.nix); host agent-job stays on PATH
export NX_DAEMON=false npm_config_verify_deps_before_run=false NX_CACHE_DIRECTORY="$SCRATCH/nx-cache"
mkdir -p "$SCRATCH/playwright" "$SCRATCH/nx-cache" "$RUN/evidence"
```

Prerequisites: Docker (29.9.2 verified by the orchestrator), host Chromium in `~/.cache/ms-playwright` (1208/1248
present; the installed Playwright version decides which), and the pinned `playwright-server` image for screenshot
comparisons. `command -v agent-job` must succeed inside the shell. The main checkout stays read-only; never symlink its
`node_modules`.

Locks and queue: every expensive command is `flock --close "$LOCK" agent-job run <profile> …`, which takes the lock
before qex admission and keeps it until the job ends. Never wrap `agent-job submit` in `flock`. Never nest
`agent-job`. Never call `nix run .#test-unit` under an outer `flock` (it takes `$LOCK` itself). Read-only checks
(`oxlint`, `oxfmt --check`, `git diff --check`, `rg`) run directly.

### Setup (once, serialized)

| ID  | Command                                                                                                                                                                    | Notes                                                                                                                                            |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| S1  | `flock --close $LOCK agent-job run heavy --cwd $W --timeout 30m -- $P install --frozen-lockfile --offline`                                                                 | If the offline store misses a package, record the error in `$RUN` and rerun without `--offline` (a network side effect, recorded as a ruling).   |
| S2  | `flock --close $LOCK agent-job run heavy --cwd $W --timeout 30m -- $P exec nx run-many -t test:unit:prepare lint:prepare -p element-web @element-hq/web-shared-components` | Builds the `^build` producers (shared-components, shared-utils, module-api, …). Rerun after every shared-components edit before apps/web checks. |
| S3  | `flock --close $LOCK agent-job run medium --cwd $W --timeout 15m -- $P exec nx run @element-hq/web-shared-components:typedoc`                                              | Storybook project prerequisite.                                                                                                                  |

Runner discovery (record in `$RUN/verification.md`): apps/web projects are `unit` (`src/**/*.test.{ts,tsx}`, happy-dom)
and `browser` (`src/**/*.test.browser.{ts,tsx}`); shared-components projects are `unit` and `storybook` (browser mode).
The root config aggregates `{apps,modules,packages}/*/vitest.config.ts`. Before trusting a targeted run, list its files
with `vitest list --filesOnly` using the same `--project` and paths. Empty output or "No test files found" is a
failure. No targeted file here is jest (`apps/web/test/` is not touched).

### Commands

| ID       | Purpose                                                | Command                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| -------- | ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| U1       | apps/web targeted unit                                 | `flock --close $LOCK agent-job run medium --cwd $W/apps/web --timeout 30m -- $P exec vitest run --project=unit --maxWorkers=2 src/utils/MediaCaptionContent.test.ts src/utils/MediaCaption.test.ts src/utils/MediaEventHelper.test.ts src/ContentMessages.test.ts src/viewmodels/room/MediaUploadDialogViewModel.test.ts src/components/views/dialogs/MediaUploadDialog.test.tsx src/components/views/dialogs/UploadConfirmDialog.test.tsx src/viewmodels/room/RoomUploadViewModel.test.tsx src/viewmodels/message-body/GalleryBodyViewModel.test.ts src/components/views/messages/MGalleryBody.test.tsx src/components/views/messages/MImageReplyBody.test.tsx src/stores/message-preview/previews/MessageEventPreview.test.ts src/TextForEvent.test.tsx src/viewmodels/room/EventTileActionBarViewModel.test.ts src/components/views/rooms/EditMessageComposer.test.tsx` |
| U2       | shared-components targeted unit                        | `flock --close $LOCK agent-job run medium --cwd $W/packages/shared-components --timeout 20m -- $P exec vitest run --project=unit --maxWorkers=2 src/room/composer/MediaUploadDialogView src/room/timeline/event-tile/body/MGalleryBodyView`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| U3 / V1  | Storybook stories plus vis baselines for the two views | `flock --close $LOCK agent-job run heavy --cwd $W/packages/shared-components --timeout 30m -- bash -c 'set -euo pipefail; c=$(docker run --rm -d --shm-size=1g -p 127.0.0.1::3000 -e PORT=3000 '"$PWS"'); trap "docker stop $c >/dev/null" EXIT; b=$(docker port $c 3000/tcp); export CI=1 PW_TEST_CONNECT_WS_ENDPOINT=http://127.0.0.1:${b##*:}; pnpm --config.verifyDepsBeforeRun=false --dir ../playwright-common exec wait-on $PW_TEST_CONNECT_WS_ENDPOINT --timeout 30000; pnpm --config.verifyDepsBeforeRun=false exec vitest run --project=storybook --maxWorkers=2 src/room/composer/MediaUploadDialogView src/room/timeline/event-tile/body/MGalleryBodyView'`                                                                                                                                                                                                    |
| V-update | Generate new/changed baselines                         | `flock --close $LOCK agent-job run heavy --cwd $W --timeout 45m -- $P --filter @element-hq/web-shared-components test:storybook:update` (Docker `playwright-screenshots`; rewrites PNGs; see [Visual baselines](#visual-baselines))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| G-types  | Types (every consumer)                                 | `flock --close $LOCK agent-job run medium --cwd $W --timeout 30m -- $P -r --workspace-concurrency=1 lint:types` (covers element-web app, browser-test and playwright tsconfigs, shared-components, modules and the other packages)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| G-i18n   | i18n generation is stable (rewrites both `en_EN.json`) | `flock --close $LOCK agent-job run small --cwd $W --timeout 10m -- $P i18n && git diff --exit-code -- apps/web/src/i18n/strings/en_EN.json packages/shared-components/src/i18n/strings/en_EN.json` (run once to apply, then again on the committed tree; the second run must produce no diff)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| G-lint   | Full lint                                              | `flock --close $LOCK agent-job run heavy --cwd $W --timeout 30m -- $P lint` (types, `oxfmt --check`, `oxlint` after `lint:prepare`, stylelint, workflows, knip)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| G-build  | Production build                                       | `flock --close $LOCK agent-job run heavy --cwd $W/apps/web --timeout 40m -- $P build` (writes `apps/web/webapp`; never while the E2E dev server runs)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| G-all    | Every unit/storybook/browser project, unfiltered       | `flock --close $LOCK agent-job run heavy --heavy-io --cwd $W --timeout 120m -- bash -c 'set -euo pipefail; c=$(docker run --rm -d --shm-size=1g -p 127.0.0.1::3000 -e PORT=3000 '"$PWS"'); trap "docker stop $c >/dev/null" EXIT; b=$(docker port $c 3000/tcp); export CI=1 PW_TEST_CONNECT_WS_ENDPOINT=http://127.0.0.1:${b##*:}; pnpm --config.verifyDepsBeforeRun=false --dir packages/playwright-common exec wait-on $PW_TEST_CONNECT_WS_ENDPOINT --timeout 30000; rm -f coverage/lcov.info apps/web/coverage/lcov.info packages/shared-components/coverage/lcov.info; pnpm --config.verifyDepsBeforeRun=false test:unit --coverage --maxWorkers=4'` (mirrors `flake.nix` `testUnit` without its inner lock)                                                                                                                                                           |
| G-cov    | Diff coverage ≥ 80%                                    | Fresh `coverage/lcov.info` from G-all, then `nix shell nixpkgs#python3Packages.diff-cover -c $P coverage:diff --fail-under=80` (compares with `origin/develop` per `diff-cover.toml`). If G-all's root lcov lacks per-workspace data, also run `(cd apps/web && $P exec vitest run --project=unit --coverage --maxWorkers=4)` and `(cd packages/shared-components && $P coverage -- --maxWorkers=4)` under the same lock/qex `heavy --heavy-io` claim, deleting stale lcov files first.                                                                                                                                                                                                                                                                                                                                                                                    |
| G-ws     | Whitespace                                             | `git diff --check origin/develop...HEAD`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |

Reuse: a passing G-all with coverage covers U1–U3 (they are subsets) for the same tree fingerprint. Targeted runs do
not replace G-all. G-lint includes G-types; a separate G-types receipt is only needed before T1's handoff.

### Visual baselines

- **Configured visual projects:** shared-components `storybook` (all stories, vis baselines) and apps/web `browser`
  (`*.test.browser.tsx`; none touch galleries or uploads, but they run in G-all), plus the Playwright `@screenshot`
  specs in the E2E list (`image-upload.spec.ts` `image-upload-preview.png`, timeline specs). None are excluded.
- **Expected new PNGs:** `MediaUploadDialogView.stories.tsx/single-file-auto.png`, `mixed-with-files-auto.png`,
  `MGalleryBodyView.stories.tsx/files-only-auto.png`, `mixed-hidden-auto.png`, `downloading-auto.png`.
- **Expected changed PNG:** `MGalleryBodyView.stories.tsx/mixed-auto.png` (the two file tiles become `Files` rows).
- **Must stay byte-identical:** every other baseline, including the six existing `MediaUploadDialogView` PNGs and
  `image-upload-preview-linux.png`. After V-update, `git status --porcelain -- '*.png'` must list exactly the files
  above. Any other change counts as a regression until explained, and is not committed.
- **Review:** open each new or changed PNG and confirm the file icon, name, size and Download/Remove controls are
  present, the grid is unchanged, the theme is right, and no loading or untranslated placeholder is captured. T1
  records this per file in `$RUN/verification.md`, and the consolidated review re-checks it. Never regenerate baselines to make a failing comparison pass. Do not run
  `test:playwright:screenshots`.

### Capability checks (before E2E; observation must work even if feature assertions still fail)

| Target                   | Check                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit/storybook browser   | U2 and U3 against the docker `playwright-server`: at least one test executes per project and a baseline comparison reports pass or fail (not "browser connection failed").                                                                                                                                                                                                                          |
| Browser E2E (web-chrome) | C0 below, before implementation. After T1, rerun only `mixed-file-gallery.spec.ts` once before the full E2E list.                                                                                                                                                                                                                                                                                   |
| Screenshot comparisons   | `image-upload.spec.ts` (`@screenshot`) must compare against the committed Linux baseline. If a host-Chromium diff appears that the feature did not cause, rerun that spec with `PW_TEST_CONNECT_WS_ENDPOINT` pointing at the pinned `playwright-server` container (as in G-all) and `PW_TEST_CONNECT_EXPOSE_NETWORK='<loopback>'`. Record which mode passed. Do not skip it or update the baseline. |

### Capability probe C0 (before implementation)

This proves the E2E stack can observe the feature on the **unchanged** baseline. The only change allowed beforehand is
the smallest harness addition: creating `apps/web/playwright/e2e/file-upload/mixed-file-gallery.spec.ts` with exactly
two tests, J0 and J1 (as specified in the [E2E journey](#e2e-journey)). No product, helper or other spec file changes.
Any further harness change needs an orchestrator ruling recorded in `$RUN`.

- **Prerequisites:** S1–S3; `agent-job estimates --cwd $W` lists `web-chrome`; `lsof -ti:8080` is empty;
  `apps/web/config.json` exists (`cp apps/web/config.sample.json apps/web/config.json` if missing; gitignored).
- **Real entry:** the [E2E command](#e2e-command) with the spec list replaced by
  `playwright/e2e/file-upload/mixed-file-gallery.spec.ts`.
- **Authoritative readiness:**
    - Playwright `webServer` receives HTTP 200 from `http://localhost:8080/config.json`;
    - the Synapse testcontainer fixture starts and `app.client.createRoom` resolves;
    - `bot.joinRoom` resolves;
    - `page.getByTestId("timeline")` is visible.
- **Representative action (J0, existing behaviour):** a timeline drop of `riot.png` + `5secvid.webm`, then `Send`.
- **Actual observation (J0 must pass):**
    - exactly one `dm.filament.gallery` event with itemtypes `[m.image riot.png, m.video 5secvid.webm]` and `mxc://`
      urls;
    - the bot receives exactly one equal event, attached as `bot-gallery-capability.json`;
    - clicking the `riot.png` tile opens the lightbox, and `Download` fires a `download` with
      `suggestedFilename() === "riot.png"` whose bytes equal the sample file (13,818 bytes, same SHA-256).
- **Expected red (J1 must fail, and only at the feature assertion):** on the baseline, J1's first feature assertion
  `expect(dialog).toHaveAccessibleName("5 items selected")` fails with received `Send an image`, because the baseline
  splits off the non-media files. The probe also fails if J1 errors in fixtures or readiness, or passes.
- **Precision and evidence:** one run. Record in `$RUN/capability.md`: the qex job ID, the readiness lines, J0's pass
  with the bot JSON and download SHA-256, and J1's failure message.

### E2E command

```sh
flock --close "$LOCK" agent-job run --e2e web-chrome --cwd "$W" -- \
    env NX_DAEMON=false npm_config_verify_deps_before_run=false NX_CACHE_DIRECTORY="$SCRATCH/nx-cache" \
    pnpm --config.verifyDepsBeforeRun=false --dir apps/web test:playwright \
        playwright/e2e/file-upload playwright/e2e/modules/composer.spec.ts playwright/e2e/threads/threads.spec.ts \
        playwright/e2e/composer/CIDER.spec.ts playwright/e2e/composer/RTE.spec.ts \
        playwright/e2e/audio-player/audio-player.spec.ts playwright/e2e/right-panel/file-panel.spec.ts \
        playwright/e2e/timeline/timeline.spec.ts playwright/e2e/timeline/media-preview-settings.spec.ts \
        --project=Chrome --workers=1 --reporter=list --output="$SCRATCH/playwright/test-results"
```

- The qex claim (4 CPU, 16 GiB, 60 min) covers the `nx start` dev server (Playwright `webServer`, which it starts and
  stops), Chromium, the Synapse testcontainers and teardown. The lock is held throughout because `nx start` rebuilds
  shared outputs.
- Copy `$SCRATCH/playwright/test-results/**` attachments (bot JSON, traces) to `$RUN/evidence/`, then
  `rm -rf "$SCRATCH/playwright/test-results"`. `--output` keeps the untracked default `apps/web/playwright/test-results`
  (not gitignored) out of the tree.
- E2E policy: this E2E runs now because the feature is being added, including repairs and reruns. Future pushes and
  deployments do not rerun it. Existing unit tests must still run.

### Repair ownership

- T1 repairs its owned files. Failures in unowned specs from the E2E list that are caused by the D1 dialog change
  (button `Upload` → `Send`, the `Upload files` dialog no longer appearing) are repaired within T1's Playwright
  ownership. Extending ownership to another spec needs an orchestrator ruling recorded in `$RUN`.
- Protected: `/home/sinkerine/dev/element-web` (read-only), `/home/sinkerine/dev/hermes-agent` (read-only, nothing
  run there), other worktrees, shared qex budgets, other workspaces' jobs, and the live deployment.
- Infrastructure failures (port binding, Docker, qex rejection) are recorded as blockers, not as test failures, and
  never trigger an unqueued fallback.

## E2E journey

`apps/web/playwright/e2e/file-upload/mixed-file-gallery.spec.ts` sets `test.setTimeout(240_000)` per test and loads
`/modules/multi-upload-module.js` at file level (route plus `config.modules`, as in `modules/composer.spec.ts`). The bot
is invited and joined. The event list helper filters to the sender's server-echoed `m.room.message` events
(`event.status === null`, ID starts with `$`). Assertions use `mxc://` URLs, not `blob:`. Locators are by role and name.
Multi-file drops and pastes use spec-local `DataTransfer` helpers (the pattern in `media-caption.spec.ts`), because the
shared single-file helpers auto-confirm.

| #   | Test                                                                              | Steps                                                 | Expected       |
| --- | --------------------------------------------------------------------------------- | ----------------------------------------------------- | -------------- |
| J0  | `capability: image and video gallery round trip` (kept as a permanent regression) | See [C0](#capability-probe-c0-before-implementation). | See C0 (AC13). |

### Entry-path matrix

The intended matrix covers every named entry path in both contexts. The entry path decides only how `File` objects
reach `RoomUploadViewModel.sendFiles`, and the thread context decides the relation. Encryption is applied in
`uploadFile` and the rendering/download code, which every path shares, so it gets one cell per context instead of the
full cross product.

Each cell uses the same assertions:

1. Type the caption draft `M<n>` (or `E<n>`) in the context's composer.
2. Trigger the path with selection S (`riot.png` + `report.pdf`, in that order); the module cells use S′
   (`testfile.txt` + `notes.md`).
3. Dialog title `2 items selected` (S) or `2 files selected` (S′); `Selected files` has 2 items; `Group items` is
   checked; `page.getByRole("dialog", { name: "Upload files" })` has count 0 before and after Send.
4. Click `Send`. Exactly one new gallery event with `body` equal to the caption. Itemtypes are
   `[m.image riot.png, m.file report.pdf]` (S) or `[m.file testfile.txt, m.file notes.md]` (S′), all with `mxc://`
   urls (or `file` in encrypted cells).
5. Room cells have no `m.thread` relation. Thread cells have `m.relates_to` `{rel_type: "m.thread", event_id: <root>}`.
6. The context's timeline (main timeline or `right-panel` thread view) shows the tile with a `Files` row for the first
   non-media name.

| Cell | Context          | Path                                                                                      | Test                                |
| ---- | ---------------- | ----------------------------------------------------------------------------------------- | ----------------------------------- |
| M1   | Room             | Timeline drop on `getByTestId("timeline")`                                                | `entry paths in the room (CIDER)`   |
| M2   | Room             | Composer drop on `region "Message composer"`                                              | same                                |
| M3   | Room             | CIDER paste (`ClipboardEvent` on `app.getComposerField()`)                                | same                                |
| M4   | Room             | Attach picker (`app.setComposerInputFiles("room", …)`)                                    | same                                |
| M5   | Room             | Module `ComposerFileInsert`: `Attachment` menu → `Example multi uploader` (S′)            | same                                |
| M6   | Room             | WYSIWYG paste (`labsFlags: ["feature_wysiwyg_composer"]`, `contenteditable=true` awaited) | `entry paths in the room (WYSIWYG)` |
| M7   | Thread           | Thread timeline drop (thread view's timeline area inside `.mx_ThreadPanel`)               | `entry paths in a thread (CIDER)`   |
| M8   | Thread           | Thread composer drop (`app.getComposer(true)`)                                            | same                                |
| M9   | Thread           | CIDER paste in the thread composer (`app.getComposerField(true)`)                         | same                                |
| M10  | Thread           | Attach picker (`app.setComposerInputFiles("thread", …)`)                                  | same                                |
| M11  | Thread           | Module `ComposerFileInsert` from the thread composer's `Attachment` menu (S′)             | same                                |
| M12  | Thread           | WYSIWYG paste in the thread composer                                                      | `entry paths in a thread (WYSIWYG)` |
| E1   | Encrypted room   | Timeline drop (J9)                                                                        | `encrypted mixed gallery`           |
| E2   | Encrypted thread | Thread composer drop on J9's gallery root, caption `E2`                                   | same                                |

Thread cells start from a root text message `root` posted by the user, opened with `Reply in thread`. E1 is J9 itself
and uses J9's selection, caption `secret` and expectations instead of steps 1–4 above. E2 uses selection S with
caption `E2` and steps 1–6, with `file` instead of `url` on every item.

### Behaviour journey

| #   | Room / path                                                              | Steps                                                                                                                                                                                                                                                                          | Expected                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| --- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| J1  | Plaintext room "Files", timeline drop                                    | Composer draft `Q3 **docs**`. Drop `riot.png`, `report.pdf`, `1sec.ogg`, `notes.txt`, `noext` on `getByTestId("timeline")`. Press Enter in Caption.                                                                                                                            | Dialog `5 items selected`. `Selected files` has 5 items in order (img, audio, 3 file rows). `Group items` is checked and Caption is focused with the draft. No `Upload files` dialog. Exactly **one** new event, `dm.filament.gallery`, body `Q3 **docs**`, `formatted_body` `Q3 <strong>docs</strong>`, with `itemtypes` `[m.image riot.png, m.file report.pdf (info.mimetype application/pdf, info.size = buffer length), m.audio 1sec.ogg (info.duration number), m.file notes.txt, m.file noext (no info.mimetype)]`, each with an `mxc://` url. The composer is empty. The **bot** sees exactly one event from the user, equal to that content; it is attached as `bot-gallery-plaintext.json` (AC1, AC2, AC3, AC12). |
| J2  | Same tile                                                                | Start a request listener before J1's Send. Inspect the tile. Click `Download report.pdf`, `Download noext`, `Download 1sec.ogg`. Click the `1sec.ogg` name.                                                                                                                    | The grid shows `riot.png`. List `Files` has 4 rows with sizes. No media download request for report.pdf/notes.txt/noext/1sec.ogg before their clicks. Each `download` has the original `suggestedFilename` and bytes equal to the source Buffer or sample file. The lightbox shows an `audio` labelled `1sec.ogg` and `3 of 5` (AC8, AC9).                                                                                                                                                                                                                                                                                                                                                                                 |
| J3  | Same tile, media hidden                                                  | Open the tile's options and choose `Hide`.                                                                                                                                                                                                                                     | The grid becomes `Show media`. The `Files` rows stay visible and `Download report.pdf` still downloads the original bytes (AC8).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| J4  | Composer drop + Add + remove                                             | Drop `report.pdf` on the `Message composer` region. Add `notes.txt` via filechooser. Remove `notes.txt`. Caption `solo`, Send.                                                                                                                                                 | Titles go `Send a file` → `2 files selected` (no alert) → `Send a file`, and `Group items` is hidden at 1 item. One `m.file` with `filename: "report.pdf"`, `body: "solo"` and an `mxc://` url (AC1, AC4, AC5).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| J5  | CIDER paste, ungrouped                                                   | Paste a `ClipboardEvent` with `notes.txt` and `riot.png` into the composer. Uncheck `Group items`, Caption `last only`, Send.                                                                                                                                                  | `2 items selected`, with the note `The caption is sent with the last file`. Two events in order: `m.file notes.txt` (`body` = name) and `m.image riot.png` with `filename` and `body: "last only"` (AC1, AC4).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| J6  | Attach picker, files only, uncaptioned                                   | `setComposerInputFiles("room", [report.pdf, 1sec.ogg])`. Clear Caption, Send. Open the tile's options menu.                                                                                                                                                                    | `2 files selected`. One gallery with `body: ""` and itemtypes `[m.file, m.audio]`. The tile has no grid and no `Show media`, only 2 rows. The options menu has no `Hide` (AC1, AC8).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| J7  | Failure and retry                                                        | Route the 2nd `POST …/media/…/upload` to HTTP 500. Draft `fail me`, drop `riot.png` + `report.pdf`, Send. Unroute, drop the same files again, Send.                                                                                                                            | `Upload Failed` dialog; no new gallery; the composer shows `fail me`. After the retry, exactly one gallery with both items (AC6).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| J8  | Thread                                                                   | `Reply in thread` on J1's gallery. Drop `report.pdf` + `riot.png` on the thread composer, Caption `in thread`, Enter.                                                                                                                                                          | One gallery with `m.relates_to` `{rel_type: "m.thread", event_id: <J1 id>}` and both items. The thread tile shows a `Files` row `report.pdf` (AC1, AC3).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| J9  | Encrypted room with bot (matrix E1, then E2)                             | Create the room with `m.room.encryption`, bot joined (pattern from the existing encrypted test in `media-caption.spec.ts`). Drop `riot.png`, `report.pdf`, `1sec.ogg`, Caption `secret`, Send. Reload. Click `Download report.pdf`. Then run matrix cell E2.                   | The wire event is `m.room.encrypted`. The decrypted content is one gallery, every item has `file` {url, key, iv, hashes} and no `url`. The bot decrypts exactly one equal event, attached as `bot-gallery-encrypted.json`. After reload, no request for report.pdf's media before the click, and the download matches the original bytes (AC3, AC7, AC9, AC12).                                                                                                                                                                                                                                                                                                                                                            |
| J10 | Encrypted caption edit                                                   | Edit the J9 caption to `secret v2`.                                                                                                                                                                                                                                            | `m.replace` with decrypted `m.new_content.itemtypes` deep-equal to J9's items. The tile shows `secret v2` and the same rows (AC11).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| J11 | Image/video regression (`media-caption.spec.ts`, `image-upload.spec.ts`) | Existing journeys, updated for `Selected files`. Add with `upload-first.ogg` now appends it (`3 items selected`, no alert). The mixed `riot.png` + `upload-first.ogg` step now expects one gallery `[m.image, m.audio]` with the caption.                                      | Image/video galleries, single sends, size rejection, encrypted edits and `image-upload-preview` screenshot all pass unchanged in behaviour (AC13).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| J12 | Regression specs                                                         | `composer/RTE.spec.ts`, `composer/CIDER.spec.ts`, `modules/composer.spec.ts` (single `testfile.txt`, now `Send`), `threads`, `audio-player`, `right-panel/file-panel`, `timeline`, `media-preview-settings`. These are regressions, not the AC1 evidence (that is the matrix). | All pass. The single-file module upload opens a dialog named `Send a file`, and the timeline shows the `testfile.txt` tile with `Download` (AC4, AC13).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |

Backend compatibility evidence comes from J1 and J9: a real Synapse accepted the events, and the bot client received
exactly one event per send. After the final run, the orchestrator inspects the attached JSON on the host against the
literal AC12 tables, which map to the [Hermes field mapping](#hermes-field-mapping). No live Hermes or deployment is
involved.
