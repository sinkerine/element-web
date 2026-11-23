# Search default across all scopes & empty-state threads — design plan

Feature id `search-all-scopes` · branch `make-search-default-all-scopes` · worktree
`/home/sinkerine/.paseo/worktrees/0w88rorz/ragged-gorilla` · base `origin/develop` @
`8cebe7cd01614859933c00d037973c686c5eaac1` (`8cebe7cd01`) · run dir
`/home/sinkerine/dev/element-web/.git/worktrees/ragged-gorilla/e2e-feature/search-all-scopes` · planned on kazuki,
2026-11-22 (PST, UTC−08:00).

Status: **final (revision 3)** — approved by the user (2026-11-22, §6).

Interactive options showcases:

1. Unified search layout:
   [Element Web Spotlight — Unified All-Scopes Search Options](https://artifacts.kazuki.m.mado.moe/a/5be95a58-7488-4fd5-a30c-98f1c2da14f5?revision=1)
   — user selected **Option A: Sectioned groups + "See all"** and requested empty-input threads ordered unread-first, then read by most recent reply time.
2. Empty-input Threads layout:
   [Spotlight Empty-Input Threads Section (AC7–AC9) — Options Showcase](https://artifacts.kazuki.m.mado.moe/a/15babc2c-de02-4e9b-ae33-64f226028681?revision=1)
   — user selected **Option T3: Threads-first + root context + Unread/Read split**.
3. SpacePanel Threads button removal: user requested removing `<ThreadsActivityCentre>` from the SpacePanel rail above Settings (leaving SpacePanel clean, with no replacement button there, while keeping the `#/threads` route and keyboard shortcut intact).

---

## 0. Problem and Investigation

### 0.1 Problem statement

Opening Element Web's Spotlight search dialog (`apps/web/src/components/views/dialogs/spotlight/SpotlightDialog.tsx`)
and typing a query such as `"bf16"` currently displays **"No results found"** whenever no already-joined room, DM, or
space name matches. The user must manually select a scope under _"Use 'bf16' to search"_ (`Public spaces`,
`Public rooms`, `People`, or `Messages`) to get results — and clicking `Messages` only works when a room is currently
open (dispatching `Action.FocusMessageSearch`, which defaults to searching only the active room).

Additionally, when Spotlight is opened with **no input**, it shows only _Recently viewed_ rooms, _Recent searches_,
and category shortcuts — giving no visibility into active threads or unread thread replies.

### 0.2 Codebase findings

1. **Unfiltered Spotlight (`filter === null`) skips all remote scopes (`SpotlightDialog.tsx:356-380`, `820-878`):**
    - `useDebouncedCallback` enables `searchPublicRooms` only for `filter === Filter.PublicRooms || filter === Filter.PublicSpaces`,
      and enables `searchPeople` / `searchProfileInfo` only for `filter === Filter.People`.
    - Even locally cached shared-room members (`Section.Suggestions`) are hidden unless `filter === Filter.People`
      (`SpotlightDialog.tsx:825`).
    - Message search is never executed inside Spotlight; clicking `Messages` dispatches `Action.FocusMessageSearch`,
      which opens the right panel in `RoomView` (`RoomView.tsx:1553`) with `SearchScope.Room` (current room only) and
      does nothing on `#/home` or a Space overview.
2. **Public rooms and spaces can be fetched together (`usePublicRoomDirectory.ts:93-112`, `SpotlightDialog.tsx:114-121`):**
    - `getRoomTypes(filter)` currently populates `Set([null])` for `Filter.PublicRooms` and `Set([RoomType.Space])` for
      `Filter.PublicSpaces`.
    - When unfiltered (`filter === null`), passing `new Set([null, RoomType.Space])` sends
      `filter.room_types = [null, "m.space"]` on MSC3827-capable servers (and omits `room_types` otherwise), retrieving
      both public rooms and public spaces in **one** `/publicRooms` request. Results can be split client-side by
      `publicRoom.room_type === RoomType.Space`.
    - Existing E2E test `spotlight.spec.ts` ("should find joined rooms") searches a joined public room (`"247"`)
      unfiltered and asserts `expect(spotlight.results).toHaveCount(1)`, while "should find known public rooms" filters
      to `Filter.PublicRooms` and asserts finding that same room with `"View"`. Deduplicating already-joined rooms out
      of unfiltered public directory sections while keeping them under explicit `Filter.PublicRooms` /
      `Filter.PublicSpaces` both avoids duplicate rows in unified search and preserves existing tests.
3. **All-rooms message search already exists (`apps/web/src/Searching.ts`):**
    - `eventSearch(client, term, undefined, abortSignal)` searches all unencrypted rooms via `client.search({ body }, abortSignal)`
      on Web, and runs `combinedSearch` (merging server results + local Seshat encrypted index via `EventIndexPeg.get()`)
      on Element Desktop. `searchPagination(client, searchResults)` paginates results.
    - Because `client.search` accepts `AbortSignal`, in-flight requests can be aborted cleanly on query change or dialog
      unmount.
    - Navigating directly to any matched message works from any screen via `Action.ViewRoom` with
      `{ room_id, event_id, highlighted: true, scroll_into_view: true }` (`ViewRoomPayload.ts:24-26`).
    - **Browser E2EE limitation:** When `EventIndexPeg.get() === null` (browser), encrypted rooms cannot be searched by
      the homeserver. `SearchWarning.tsx` already implements the exact check for `EventIndexPeg.get()`,
      `EventIndexPeg.error`, and `index.crawlingRooms()` (partial index).
4. **Empty-input threads already have authoritative helpers (`useUnreadThreadRooms.ts`, `ThreadsListViewModel.tsx`):**
    - `evaluateThreadUnread(client, room, thread)` determines unread status, preferring homeserver notification counts
      with local timeline fallback and respecting explicit read receipts (`hasReadThroughLatestEvent`).
    - `getThreadLatestEvent(thread)` returns `thread.replyToEvent ?? thread.events.at(-1)`.
    - `getThreadsViewList(threads, unreadIds)` sorts **unread threads first, then read threads, each ordered by most
      recent reply timestamp descending**.
    - `MessagePreviewStore.instance.generatePreviewForEvent(event)` + `getSenderName(event)` produce clean plain-text
      previews (stripping reply fallbacks and never rendering outline UI).
    - `MatrixChat.tsx:783-788` executes `ViewRoomPayload.deferred_action` after switching rooms, so dispatching
      `Action.ViewRoom` with `room_id` and `deferred_action: { action: Action.ShowThread, rootEvent, initialEvent, highlighted: true, scrollIntoView: true }`
      reliably opens a thread in the current room, a different room, or from `#/home`.
5. **Outline exclusion in room search (`TextualBodyFactory.tsx:79-83`):**
    - `AnswerNavigationView` (message outline) is disabled whenever `props.highlightLink` is set (as in
      `SearchResultTile.tsx:125` inside `RoomSearchView`). Spotlight renders compact plain-text message/thread
      snippets and never mounts `AnswerNavigationView`, keeping outline content excluded from both room search and
      Spotlight search.
6. **WCAG AA contrast rules (`_SpotlightDialog.pcss` & `spotlight.spec.ts`):**
    - `spotlight.spec.ts` runs `axe` across `.mx_SpotlightDialog_option` in `light`, `dark`, and `light-high-contrast`
      themes. Small (12px) secondary text must use `$secondary-content` at rest (≥4.5:1) and step up to
      `$primary-content` on `:hover` / `&[aria-selected="true"]`.

---

## 1. Scope, Decisions, Acceptance Criteria and Documentation

### 1.1 Scope and exclusions

**In scope:**

- Default (unfiltered, `filter === null`) Spotlight search simultaneously queries all scopes for any non-empty trimmed
  query: joined rooms/DMs/spaces/active-space rooms (instant), **Messages** (all rooms), **People** (shared-room
  members + user directory + exact MXID profile lookup), **Public rooms**, and **Public spaces**.
- Option A layout: compact stacked sections capped at `UNFILTERED_SECTION_LIMIT = 4` per discovery/message section
  with a **"See all"** action that drills into the corresponding dedicated filter (`Filter.Messages`, `Filter.People`,
  `Filter.PublicRooms`, `Filter.PublicSpaces`) preserving the query.
- New `Filter.Messages` in-Spotlight filter with filter chip, up to `SECTION_LIMIT = 50` results, "Load more"
  pagination (`searchPagination`), and Web-vs-Desktop E2EE / Seshat status notice.
- Empty-input (`!trimmedQuery && filter === null`) **Threads** section displaying threads across visible joined rooms
  with each thread's **latest message**, ordered **unread first, then read by most recent reply time descending**,
  and opening the selected thread on click/Enter.
- Removal of the SpacePanel **Threads** icon button (`<ThreadsActivityCentre>`) above the Settings gear, leaving
  SpacePanel clean and removing its dead button code/CSS/spec while keeping `#/threads` route, `ThreadsListView` /
  `ThreadsPane`, `KeyBindingAction.ThreadsView` shortcut, and per-room Room Header Threads panel intact.
- Enabled by default for all users (no labs flag, per repo `AGENTS.md`).

**Exclusions (not in scope):**

- **Outline content remains excluded** from room search (`RoomSearchView` / `TextualBodyFactory`) and from Spotlight
  message/thread snippets.
- No Matrix homeserver or backend API changes.
- No client-side browser indexing of encrypted rooms (browser message search remains unencrypted-only; Desktop
  continues to use Seshat `combinedSearch`).
- No change to `Ctrl+F` in-room search (`RoomSearchView` / `RoomSearchAuxPanel`), room list previews, the `#/threads`
  route/shortcut (`ThreadsPane` / `ThreadsListView` / `ThreadsListViewModel`), or the per-room Room Header Threads
  button/right panel.
- No extra button added to SpacePanel in place of the removed Threads button.
- No full rewrite of legacy `SpotlightDialog` into `packages/shared-components` (see D11).

### 1.2 Design decisions

- **D1 — Layout choice (user-selected Option A).** Chosen from interactive showcase revision 1: stacked sections in a
  fixed, predictable order when unfiltered (`filter === null`) and query is non-empty:
    1. Joined results (instant, 0ms): `People` (existing DMs), `Rooms`, `Spaces`, `Other rooms in <activeSpace>`
    2. `Messages` (all rooms, capped at 4 with _"See all"_ → `Filter.Messages`)
    3. `People` / `Suggestions` (shared-room members + `searchUserDirectory` + `getProfileInfo`, capped at 4 with
       _"See all"_ → `Filter.People`)
    4. `Public rooms` (`room_type !== RoomType.Space`, capped at 4 with _"See all"_ → `Filter.PublicRooms`)
    5. `Public spaces` (`room_type === RoomType.Space`, capped at 4 with _"See all"_ → `Filter.PublicSpaces`, shown when
       `supportsSpaceFiltering` or space results exist)
    6. `Join #alias:server` (when query is an unjoined room alias) + _"Use '<query>' to search"_ filter shortcuts.
- **D2 — Empty-input Threads section (user-selected Option T3).** When `!trimmedQuery && filter === null`, Spotlight
  promotes a `Threads` section (`#mx_SpotlightDialog_section_threads`) to the **very top** of the dialog (above
  `Recently viewed`, `Recent searches`, and `Search for`) whenever at least one visible joined room (`isRoomVisible`)
  has loaded threads.
    - **Ordering & explicit split:** Uses `evaluateThreadUnread` + `getThreadsViewList` to order **unread threads first**
      and **read threads second**, each group sorted by **most recent reply timestamp descending**
      (`getThreadLatestEvent(thread)?.getTs() ?? 0`, deterministic tie-break by `thread.id`), with explicit non-interactive
      sub-headers (`Unread (N)` and `Read · Recent replies`, each shown only when its group is non-empty).
    - **Row anatomy (root context + latest message):** Each row renders: (1) room avatar (`DecoratedRoomAvatar` `24px`),
      room name (bold when unread), relative timestamp (`humanizeTime`), and `NotificationDecoration`
      (`threadDecorationProps`) when unread; (2) a single-line thread-root context snippet (`↳ <rootPreview>` from
      `thread.rootEvent`, omitted if `rootEvent` is absent or identical to `latestEvent`) to disambiguate multiple
      threads in the same room; and (3) the **latest message preview** (`<Sender>: <preview>` from `getThreadLatestEvent`
        - `MessagePreviewStore.instance.generatePreviewForEvent`).
    - **Initial cap & expansion:** Shows up to `EMPTY_THREADS_INITIAL_LIMIT = 5` rows initially with a `"Show all (N)"` /
      `"Show less"` button in the section header expanding up to `EMPTY_THREADS_MAX_LIMIT = 20` so `Recently viewed` and
      `Search for` stay easy to reach.
    - **Zero-thread omission & roving navigation:** If no visible joined room has threads, the section is omitted so
      empty-account keyboard expectations remain unchanged. Existing `nodeIsForRecentlyViewed` `←`/`→` horizontal arrow
      behavior continues to work whenever focus moves into `Recently viewed` below `Threads`.
- **D3 — Opening a thread from Spotlight.** Activating a thread row closes Spotlight and dispatches `Action.ViewRoom`
  with `{ room_id: room.roomId, metricsTrigger: "WebUnifiedSearch", metricsViaKeyboard, deferred_action: { action: Action.ShowThread, rootEvent, initialEvent: latestEvent, highlighted: true, scrollIntoView: true } }`
  (falling back to `event_id: latestEvent.getId(), highlighted: true, scroll_into_view: true` if `thread.rootEvent` is
  unavailable). This opens the thread reliably whether the user is already in that room, in another room, or on
  `#/home`.
- **D4 — Single combined `/publicRooms` request when unfiltered.** When `filter === null` and `trimmedQuery` is
  non-empty, `getRoomTypes(null)` returns `new Set([null, RoomType.Space])` so `usePublicRoomDirectory` executes one
  `/publicRooms` request fetching both public rooms and public spaces, then `SpotlightDialog` splits results by
  `publicRoom.room_type === RoomType.Space`. When explicitly filtered (`Filter.PublicRooms` or `Filter.PublicSpaces`),
  `getRoomTypes` keeps its single-type filter (`Set([null])` or `Set([RoomType.Space])`).
- **D5 — Deduplication rules.**
    - Unfiltered (`filter === null`): Public rooms and public spaces omit any room whose `room_id` is already present in
      joined/invited `visibleRooms` (preventing duplicate rows for joined public rooms and preserving existing
      `spotlight.spec.ts` expectations). People suggestions continue deduplicating 1:1 DM users via `alreadyAddedUserIds`.
    - Explicitly filtered (`Filter.PublicRooms` / `Filter.PublicSpaces`): Keep all public directory matches including
      already-joined rooms (showing the `"View"` button) to preserve directory browsing and existing tests.
- **D6 — Dedicated `Filter.Messages` and message navigation.** Add `Filter.Messages` to `Filter.ts`. Both clicking
  _"See all"_ on the Messages section and clicking _"Messages"_ in `otherSearchesSection` activate `Filter.Messages`
  inside Spotlight (keeping the user's query, showing up to `SECTION_LIMIT` results with a _"Load more"_ action when
  `next_batch` exists). Clicking any message result dispatches
  `Action.ViewRoom({ room_id, event_id, highlighted: true, scroll_into_view: true, metricsTrigger: "WebUnifiedSearch", metricsViaKeyboard })`
  and closes Spotlight. When a room is currently open and `Filter.Messages` is active, an optional secondary action
  _"Search in current room"_ may dispatch `Action.FocusMessageSearch` without breaking no-room (`#/home`) usage.
- **D7 — Debounce, cancellation, stale-response and pending-state discipline.**
    - Local joined rooms/DMs/spaces/active-space rooms filter synchronously (0ms).
    - Remote searches (`publicRooms`, `userDirectory`, `profileInfo`, `messages`) debounce at `REMOTE_SEARCH_DEBOUNCE_MS = 250` ms
      (300 ms for `eventSearch` to match `RoomView.tsx:2150` and avoid unnecessary Postgres `/search` load while typing).
    - `useMessageSearch` aborts any in-flight `eventSearch` request via `AbortController` whenever the query changes, the
      hook becomes disabled, or Spotlight unmounts, and guards state updates with a monotonic request ID so stale
      responses or late rejections never overwrite newer state.
    - Remote hooks report a `pending` state (covering both the debounce window and in-flight network time for the current
      `trimmedQuery`). `"No results found"` is rendered **only** after all enabled remote scopes for the current query
      have settled with zero hits — eliminating any premature `"No results found"` flash during typing/debounce.
- **D8 — Focus stability during progressive arrival.** Local results stay anchored at the top. Roving focus resets to
  the first option when `trimmedQuery` or `filter` changes, or when the first remote result arrives _only if_ there
  were previously no selectable results (e.g., `"No results found"` / loading placeholder) and the user has not
  manually moved focus with `ArrowUp`/`ArrowDown`. Appending remote sections below already-shown local results never
  steals or shifts the user's selection.
- **D9 — Per-scope error isolation & guest/E2EE handling.**
    - An error from `eventSearch`, `publicRooms`, `searchUserDirectory`, or `getProfileInfo` is isolated to its own
      section (rendering a compact inline error note inside that section without suppressing other scopes).
    - Guest users (`cli.isGuest()`): Homeserver `/search` is unavailable for guests; `useMessageSearch` skips `/search`
      when `cli.isGuest()` is true and treats messages as unavailable without showing an error banner.
    - E2EE / Seshat notice: When `EventIndexPeg.get() === null` (browser) and the user has at least one encrypted room
      (`visibleRooms.some(r => cli.isRoomEncrypted(r.roomId))`), render a compact inline notice in the Messages section
      (when messages are displayed or in `Filter.Messages` or when unfiltered search yields 0 results) explaining that
      encrypted rooms cannot be searched in the browser. On Desktop with Seshat, reuse `SearchWarning` / `crawlingRooms`
      status if the local index is incomplete or errored.
- **D10 — Preserve outline exclusion.** Spotlight message snippets and empty-state thread previews render plain-text
  strings (stripped of reply fallbacks via `MessagePreviewStore.instance.generatePreviewForEvent` / `stripPlainReply`),
  never mounting `TextualBodyFactory` or `AnswerNavigationView`. `RoomSearchView` / `SearchResultTile` /
  `TextualBodyFactory` remain unmodified, keeping outline content excluded from room search.
- **D11 — Architecture (extending existing SpotlightDialog + extracted hooks/components).** `SpotlightDialog` is an
  existing legacy `apps/web` dialog with tightly coupled `RovingTabIndexProvider`, PostCSS styling
  (`_SpotlightDialog.pcss`), and Playwright `@screenshot` / `axe` baselines in `spotlight.spec.ts`. To avoid a risky
  full-dialog rewrite while honoring separation of concerns, state/search/thread logic is extracted into focused
  hooks and pure helpers (`apps/web/src/hooks/spotlight/useMessageSearch.ts`,
  `apps/web/src/hooks/spotlight/useSpotlightThreads.ts`, `apps/web/src/components/views/dialogs/spotlight/spotlightUtils.ts`),
  and compact dumb row components (`MessageResultDetails.tsx`, `ThreadResultDetails.tsx`). No `packages/shared-components`
  views or Storybook visual baselines are changed. New files use copyright holder `sinkerine` and year `2026`.
- **D12 — WCAG AA contrast across all themes.** New CSS classes in `_SpotlightDialog.pcss` (message snippet rows,
  thread rows, section _"See all"_ buttons, inline loading/error/E2EE notices) use Compound design tokens and
  `$secondary-content` for small text at rest, stepping up to `$primary-content` on `:hover` and
  `&[aria-selected="true"]` so `light`, `dark`, and `light-high-contrast` pass `axe` with zero contrast violations.
- **D13 — Enabled by default, zero new settings.** No labs flag or toggle is introduced; unified default search and
  empty-input threads are active immediately.
- **D14 — Remove only the SpacePanel Threads button (keep `#/threads` route & shortcut).** Remove
  `<ThreadsActivityCentre displayButtonLabel={!isPanelCollapsed} />` from `SpacePanel.tsx`, leaving the rail clean
  directly above `<QuickSettingsButton>`. Move `threadDecorationProps` into `useUnreadThreadRooms.ts` (or a sibling
  helper) so `ThreadsListViewModel` and `useSpotlightThreads` keep using it, and remove the now-unused
  `ThreadsActivityCentre.tsx`, `ThreadsActivityCentreButton.tsx`, `threads-activity-centre/index.ts`,
  `_ThreadsActivityCentre.pcss` (plus its `@import` and `.mx_ThreadsActivityCentreButton` rule in `_ThreadsPane.pcss`),
  and the button-only E2E spec `threadsActivityCentre.spec.ts` so `knip` (`pnpm lint`) stays clean. Keep
  `useUnreadThreadRooms.ts` helpers (`computeUnreadThreadRooms`, `evaluateThreadUnread`, `getThreadLatestEvent`,
  `getThreadsViewList`, etc.) and update `useUnreadThreadRooms.test.tsx` (removing any dead hook export if flagged by
  `knip` while preserving all unread/sorting unit tests). Update `threads-view.spec.ts` and
  `thread-own-messages.spec.ts` to navigate to `#/threads` directly via URL/shortcut rather than clicking the removed
  SpacePanel button. The per-room Threads button in `RoomHeader` and the `#/threads` full-window route/shortcut stay
  intact.

### 1.3 Protected state and side-effect boundaries

- **Read receipts & unread counts:** Displaying threads in Spotlight is strictly read-only; opening Spotlight or
  highlighting a thread row with arrows must **never** send read receipts or mutate unread counts. Receipts are only
  sent by existing `ThreadView` after the user actually activates a thread.
- **Recent searches & directory config:** `SpotlightSearch.recentSearches` account data is updated only when activating
  a room/public room result (existing behavior); activating a message or thread does not corrupt `recentSearches`.
  `mx_last_room_directory_server` / `mx_last_room_directory_instance` localStorage behavior in `usePublicRoomDirectory`
  remains unchanged.
- **Existing `RoomSearchView` & outline exclusion:** `RoomSearchView.tsx`, `SearchResultTile.tsx`, `Searching.ts` core
  search/pagination semantics, and `TextualBodyFactory.tsx` outline exclusion (`!props.highlightLink`) remain untouched.
- **Request hygiene:** Every in-flight `/search` request is aborted on query change, filter clearing to empty, or
  unmount; every MatrixClient listener registered by `useSpotlightThreads` is removed on unmount.
- **Workspace boundary:** Main checkout `/home/sinkerine/dev/element-web` is read-only; all installs and edits stay
  inside `/home/sinkerine/.paseo/worktrees/0w88rorz/ragged-gorilla`.

### 1.4 Acceptance criteria

- **AC1 (Default unified search across all 4 scopes):** Opening Spotlight via `Ctrl/Cmd+K` or the Room List search
  button without choosing a filter and typing a non-empty query (e.g., `"bf16"`) automatically searches and displays
  matching results across joined rooms/DMs/spaces, **Messages**, **People** (shared-room + user directory + exact MXID),
  **Public rooms**, and **Public spaces** in sectioned groups, without showing `"No results found"` when any remote
  scope has matches.
- **AC2 (Section caps & "See all" drill-down):** In unfiltered mode (`filter === null`), Messages, People suggestions,
  Public rooms, and Public spaces each show at most 4 rows (`UNFILTERED_SECTION_LIMIT = 4`) and expose a _"See all"_
  action in the section header that switches Spotlight to the matching filter (`Filter.Messages`, `Filter.People`,
  `Filter.PublicRooms`, `Filter.PublicSpaces`) while preserving the query and displaying up to `SECTION_LIMIT` (50)
  results.
- **AC3 (Single combined public directory query & split):** Unfiltered search executes a single `/publicRooms` call
  covering both regular public rooms (`null`) and public spaces (`RoomType.Space`) when the server supports MSC3827,
  and renders public spaces (`room_type === RoomType.Space`) under _Public spaces_ and other public rooms under
  _Public rooms_.
- **AC4 (Unfiltered deduplication vs explicit directory preservation):** In unfiltered mode, already-joined rooms and
  spaces are omitted from _Public rooms_ / _Public spaces_ (and existing 1:1 DM users from _People_ suggestions) so
  results do not duplicate. Under explicit `Filter.PublicRooms` / `Filter.PublicSpaces`, already-joined public rooms
  still appear with the `"View"` button.
- **AC5 (Message result display & direct event jump):** Each message result displays room avatar, sender name, room
  name, relative timestamp, and plain-text highlighted message snippet (excluding reply fallbacks and outline UI).
  Activating a message result (click or Enter) closes Spotlight and dispatches `Action.ViewRoom` with `room_id`,
  `event_id`, `highlighted: true`, and `scroll_into_view: true` — working both from a room and from `#/home`.
- **AC6 (`Filter.Messages` view & pagination):** Selecting `Filter.Messages` (via _"See all"_ or the _"Messages"_
  shortcut) shows the `Messages` filter chip, supports clearing via chip `×` or `Backspace` on empty input, and renders
  a _"Load more"_ option when `searchResults.next_batch` is present that loads additional results via
  `searchPagination`.
- **AC7 (Empty-input Threads placement, split & ordering — Option T3):** Opening Spotlight with empty input (`""` or
  whitespace) and `filter === null` places the _Threads_ section at the **top** of Spotlight (above _Recently viewed_,
  _Recent searches_, and _Search for_) whenever visible joined rooms have threads, displaying explicit `Unread` and
  `Read` group dividers, ordered **unread first**, then **read**, with each group ordered by **most recent reply
  timestamp descending**, capped at 5 rows initially with a _"Show all (N)"_ / _"Show less"_ toggle up to 20.
- **AC8 (Empty-input Threads content & live updates):** Each thread row renders the room avatar, room name (bold when
  unread), unread badge/decoration when unread, relative timestamp, a single-line thread-root context snippet (when
  distinct from the latest event), and the latest message preview (`Sender: preview`). Threads update reactively if a
  new reply or read receipt arrives while Spotlight is open, without mutating read receipts on display. When no visible
  joined room has threads, the _Threads_ section is omitted.
- **AC9 (Activating a thread row):** Clicking or pressing Enter on a thread row closes Spotlight and dispatches
  `Action.ViewRoom` for the thread's room with a deferred `Action.ShowThread` (`rootEvent`, `initialEvent: latestEvent`,
  `highlighted: true`, `scrollIntoView: true`), opening the thread whether the user starts in the same room, another
  room, or `#/home`.
- **AC10 (Empty-input remote silence):** When `trimmedQuery === ""` and `filter === null`, zero remote API calls
  (`publicRooms`, `searchUserDirectory`, `getProfileInfo`, `search`) are fired.
- **AC11 (Debounce, abort & stale-result protection):** Rapid query edits debounce remote searches, abort any previous
  in-flight `/search` request via `AbortController`, and discard out-of-order responses from slower earlier queries
  across all remote scopes. Unmounting Spotlight aborts in-flight searches and cleans up listeners with no late state
  updates.
- **AC12 (No premature "No results found" flash):** While any enabled remote search for the current `trimmedQuery` is
  debouncing or in flight, Spotlight shows loading feedback instead of `"No results found"`. Once all scopes settle
  with zero matches, `"No results found"` renders as an `aria-disabled="true"` option so `Enter` does not drop into a
  filter.
- **AC13 (Roving focus stability):** Local joined results appear immediately at the top and retain selection as remote
  sections append below (no selection jump). When no local results match and the user has not manually arrowed away,
  focus moves cleanly to the first arriving remote result.
- **AC14 (Per-scope error isolation & guest handling):** Failure of any one remote scope (e.g., `/search` 500/429 or
  `/publicRooms` failure) displays an inline error only for that scope while other scopes render normally. For guest
  sessions (`cli.isGuest()`), message search is skipped without error.
- **AC15 (Web E2EE & Desktop Seshat transparency):** On Web (`EventIndexPeg.get() === null`) when the user has at
  least one encrypted room, the Messages section (and zero-result fallback) shows a concise inline note that encrypted
  rooms are not searched in the browser. On Desktop (`EventIndexPeg.get() !== null`), `eventSearch` runs combined
  server + Seshat search and surfaces partial-index/error warnings when applicable.
- **AC16 (Outline exclusion preserved):** Neither Spotlight message/thread snippets nor `RoomSearchView` include
  `AnswerNavigation` / message outline content.
- **AC17 (Entry paths):** Both `Ctrl/Cmd+K` (`KeyBindingAction.FilterRooms`) and clicking the Room List search button
  (`RoomListSearchViewModel.onSearchClick`) open the updated Spotlight dialog with unified default search and
  empty-input threads.
- **AC18 (Theme contrast & accessibility):** All new Spotlight rows, headers, _"See all"_ buttons, and notices pass
  `axe` contrast checks in `light`, `dark`, and `light-high-contrast` themes, and maintain keyboard navigation
  (`↑`/`↓`/`Enter`/`Escape`/`Backspace`) and ARIA listbox/option semantics.
- **AC19 (Existing Spotlight regressions):** Existing `SpotlightDialog.test.tsx` (updated only where `Filter.Messages`
  replaces `FocusMessageSearch` click expectation and unfiltered remote mocks are present) and existing
  `apps/web/playwright/e2e/spotlight/spotlight.spec.ts` continue to pass.
- **AC20 (SpacePanel Threads button removed cleanly):** The left SpacePanel rail renders no `Threads` button above
  the Settings gear (`QuickSettingsButton`), both collapsed and expanded, with no unused-file/unused-export `knip`
  errors; the `#/threads` route, `KeyBindingAction.ThreadsView` shortcut, and per-room `RoomHeader` Threads button
  continue working intact.

### 1.5 Documentation items

- **DOC1 (`docs/features/search-all-scopes.md`):** Brief user/developer feature note describing default all-scope
  Spotlight search, `Filter.Messages`, Web vs Desktop (Seshat) encrypted-room search behavior, empty-input Threads
  ordering (Option T3), removal of the SpacePanel Threads button (with `#/threads` route/shortcut preserved), and
  outline exclusion.
- **DOC2 (`apps/web/src/i18n/strings/en_EN.json`):** Add all new user-visible strings under `spotlight_dialog` (e.g.
  `see_all`, `load_more`, `threads_section_title`, `threads_unread_heading`, `threads_read_heading`, `show_all_count`,
  `show_less`, `failed_querying_messages`, `no_messages_found`, `encrypted_rooms_not_searched_web`,
  `searching_messages`), verified idempotent via `pnpm i18n`.

---

## 2. Detailed Design

### 2.1 Entry paths

| Entry path                             | Code path                                                                                                  | Behavior                                                                                                                              |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Keyboard shortcut (`Ctrl+K` / `Cmd+K`) | `LoggedInView.tsx:521` → `dis.fire(Action.OpenSpotlight)` → `MatrixChat.tsx:965` → `RovingSpotlightDialog` | Opens Spotlight with `initialFilter = null`, `initialText = ""` → shows empty state (incl. Threads) and searches all scopes on input. |
| Room List search button                | `RoomListSearchViewModel.ts:93` (`onSearchClick`) → `defaultDispatcher.fire(Action.OpenSpotlight)`         | Identical default unfiltered Spotlight dialog.                                                                                        |
| Programmatic / Space menu              | `SpaceCreateMenu.tsx:263` (`OpenSpotlightPayload` with `initialFilter` / `initialText`)                    | Respects passed `initialFilter` and `initialText`; when `initialFilter` is omitted, uses unified default search.                      |

### 2.2 State and lifecycle transitions

| #   | State / Trigger                                                                             | Next state & observable behavior                                                                                                                                                                                                                                                                                                                      | Regression / AC coverage |
| --- | ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| S1  | Dialog opens with `initialText = ""`, `initialFilter = null`                                | Renders `Threads` at the very top (unread first under `Unread` divider, then read under `Read` divider, each sorted by latest reply ts desc; initial cap 5 with `"Show all (N)"` up to 20; omitted if 0 threads), followed by `Recently viewed` (if breadcrumbs), `Recent searches` (if any), and `Search for` shortcuts. Zero remote requests fired. | AC7, AC8, AC10           |
| S2  | User types query (`""` → `"bf16"` or `"bf"` → `"bf16"`) with `filter = null`                | Synchronously updates `query` and filters local DMs/rooms/spaces/active-space rooms (0ms). Marks enabled remote hooks `pending = true`. Aborts previous `/search` `AbortController`. Schedules debounced calls: `publicRooms` (`[null, RoomType.Space]`) + `searchUserDirectory` + `getProfileInfo` (250ms) and `eventSearch` (300ms).                | AC1, AC3, AC11, AC12     |
| S3  | Debounce window in progress (0–300ms) & 0 local hits                                        | Does **not** render `"No results found"`; shows dialog header spinner and compact inline loading indicator.                                                                                                                                                                                                                                           | AC12                     |
| S4  | Slower earlier response resolves after newer query started                                  | `AbortController` rejects aborted `/search` with `AbortError` (silently ignored); `useLatestResult` / request generation ID discards stale `publicRooms`, `userDirectory`, `profileInfo`, and `messages` responses.                                                                                                                                   | AC11                     |
| S5  | Remote scopes resolve progressively while local hits exist                                  | Remote sections (`Messages`, `People`, `Public rooms`, `Public spaces`) render below local hits. Active roving focus stays on the user's current local option (no jump).                                                                                                                                                                              | AC1, AC13                |
| S6  | Remote scopes resolve progressively with 0 local hits & user has not pressed `↑`/`↓`        | First selectable arriving remote result receives roving focus (`aria-selected="true"`). If user already moved focus manually, focus is preserved.                                                                                                                                                                                                     | AC13                     |
| S7  | All scopes settle with 0 matches for non-empty `trimmedQuery`                               | Renders non-actionable `"No results found"` (`aria-disabled="true"`) as first option (and Web E2EE note if user has encrypted rooms). Pressing `Enter` is a no-op (does not enter a filter).                                                                                                                                                          | AC12, AC15               |
| S8  | User clicks _"See all"_ on a section or a bottom scope shortcut                             | Sets `filter` to target `Filter` (`Messages`, `People`, `PublicRooms`, `PublicSpaces`), keeps `trimmedQuery`, scrolls to top, re-focuses input, displays filter chip, expands cap from 4 to 50. For `PublicRooms`/`PublicSpaces`, triggers single-type directory query (and includes joined public rooms).                                            | AC2, AC4, AC6            |
| S9  | User clicks _"Load more"_ inside `Filter.Messages`                                          | Calls `searchPagination(cli, currentSearchResults)` guarded by request ID; appends deduplicated events; updates `hasMore = Boolean(next.next_batch)`; shows inline spinner while paginating; handles error without wiping existing rows.                                                                                                              | AC6, AC11, AC14          |
| S10 | User clears filter (chip `×` button or `Backspace` with empty input)                        | Sets `filter = null`, re-focuses input, scrolls to top. If `trimmedQuery` is non-empty, returns to unified all-scopes results; if empty, returns to empty state (incl. Threads) and aborts in-flight searches.                                                                                                                                        | AC1, AC6, AC10           |
| S11 | User clears query (`"bf16"` → `""` or whitespace) with `filter = null`                      | Aborts in-flight `/search`, clears debounce timers, resets remote message state, returns immediately to empty state (incl. Threads).                                                                                                                                                                                                                  | AC10, AC11               |
| S12 | Single remote scope fails (e.g., `/search` rejects with 500/429 or `/publicRooms` rejects)  | Only the failing section renders its inline error text; all other scopes remain visible and interactive.                                                                                                                                                                                                                                              | AC14                     |
| S13 | Guest user (`cli.isGuest() === true`) types a query                                         | `useMessageSearch` is disabled (no `/search` call, no error); local + public directory results work normally.                                                                                                                                                                                                                                         | AC14                     |
| S14 | New thread reply / decryption / read receipt arrives while Spotlight is open in empty state | `useSpotlightThreads` recomputes via throttled listener and re-sorts threads (e.g., newly read thread moves below unread threads; newly replied thread moves to top of its group).                                                                                                                                                                    | AC7, AC8                 |
| S15 | User activates a message result or empty-state thread row                                   | Message: dispatches `Action.ViewRoom({ room_id, event_id, highlighted: true, scroll_into_view: true, ... })` + `onFinished()`. Thread: dispatches `Action.ViewRoom({ room_id, deferred_action: { action: Action.ShowThread, ... }, ... })` + `onFinished()`.                                                                                          | AC5, AC9                 |
| S16 | Dialog closes (`Escape`, `Ctrl/Cmd+K`, backdrop click, or result activation)                | Unmount cleanup aborts active `AbortController`, clears debounce timers, removes MatrixClient listeners; any late promise settlement is ignored.                                                                                                                                                                                                      | AC11                     |

### 2.3 Implementing surfaces

| File                                                                                                                                                                      | Action              | Responsibility                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/web/src/components/views/dialogs/spotlight/Filter.ts`                                                                                                               | Modify              | Add `Filter.Messages` enum member.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `apps/web/src/hooks/spotlight/useMessageSearch.ts`                                                                                                                        | New                 | Debounced, abortable all-rooms message search hook wrapping `eventSearch` & `searchPagination` (`Searching.ts`). Exposes `{ results, highlights, loading, loadingMore, pending, hasMore, error, loadMore, isEncryptedRoomsOmitted, isSeshatIncomplete, hasSeshatError }`. Handles guest skip, `AbortController`, request generation guard, and cleanup on disable/unmount.                                                                                                                                                                                                                          |
| `apps/web/src/hooks/spotlight/useMessageSearch.test.ts`                                                                                                                   | New                 | Unit tests for debounce, abort on rapid query change/unmount, stale response discard, pagination, error handling, guest skip, Web E2EE flag, and Desktop Seshat combined search.                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `apps/web/src/hooks/spotlight/useSpotlightThreads.ts`                                                                                                                     | New                 | Collects loaded threads from visible joined rooms (`isRoomVisible`), evaluates unread via `evaluateThreadUnread`, sorts via `getThreadsViewList` (unread first, then read by `getThreadLatestEvent(t)?.getTs() ?? 0` desc, tie-break `thread.id`), builds plain-text root-context preview (`thread.rootEvent`) + latest-message preview (`getThreadLatestEvent`) + `humanizeTime` + `threadDecorationProps`, subscribes to Sync/Decrypted/Receipt/Thread events when enabled, returns up to `EMPTY_THREADS_MAX_LIMIT = 20` items + `unreadCount`.                                                   |
| `apps/web/src/hooks/spotlight/useSpotlightThreads.test.ts`                                                                                                                | New                 | Unit tests for unread-first + read-by-most-recent-reply-time ordering, tie-breaking, root-context preview & latest-message preview (reply fallback stripped, no outline, root omitted when identical to latest), zero-thread omission, muted room decoration, live updates on Receipt/ThreadEvent, listener cleanup on unmount, and no read-receipt mutation.                                                                                                                                                                                                                                       |
| `apps/web/src/components/views/dialogs/spotlight/spotlightUtils.ts`                                                                                                       | New                 | Pure helpers: `getRoomTypes(filter)` (returns `Set([null, RoomType.Space])` for `null`), `splitPublicDirectoryResults(publicRooms, joinedRoomIds, deduplicateJoined)` → `{ publicRooms, publicSpaces }`, `extractMessageSnippet(event, client)` (plain text, strips reply fallback, no outline), `buildHighlightParts(text, highlights)` (safe React text/mark splitting without `dangerouslySetInnerHTML`).                                                                                                                                                                                        |
| `apps/web/src/components/views/dialogs/spotlight/spotlightUtils.test.ts`                                                                                                  | New                 | Unit tests for room-type sets, public room vs public space splitting, joined-room deduplication (unfiltered vs filtered), snippet fallback stripping, and safe highlight splitting (XSS-safe text nodes).                                                                                                                                                                                                                                                                                                                                                                                           |
| `apps/web/src/components/views/dialogs/spotlight/MessageResultDetails.tsx`                                                                                                | New                 | Compact multiline message result row content: room name, sender display name, relative time (`humanizeTime`), and 2-line highlighted snippet (`<mark>`).                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `apps/web/src/components/views/dialogs/spotlight/ThreadResultDetails.tsx`                                                                                                 | New                 | Option T3 multiline empty-state thread row content: line 1 (room name bold when unread, relative time, unread `NotificationDecoration`), line 2 (faint thread-root snippet when distinct from latest event), line 3 (`Sender: latest message preview`).                                                                                                                                                                                                                                                                                                                                             |
| `apps/web/src/components/views/dialogs/spotlight/SpotlightDialog.tsx`                                                                                                     | Modify              | Wire unfiltered remote queries (`publicRooms`, `userDirectory`, `profileInfo`, `useMessageSearch`) when `trimmedQuery` is non-empty; split `Section.PublicRooms` and `Section.PublicSpaces`; cap unfiltered sections at 4 with _"See all"_ buttons; implement `Filter.Messages` view + _"Load more"_ + E2EE/Seshat notice; wire `useSpotlightThreads` in empty state (`!trimmedQuery && filter === null`); track remote pending state for `noResultsSection` and preserve roving focus stability; dispatch `ViewRoom` + `event_id` for messages and `ViewRoom` + deferred `ShowThread` for threads. |
| `apps/web/src/hooks/usePublicRoomDirectory.ts`                                                                                                                            | Modify (minimal)    | Expose `reset` or ensure `error`/`publicRooms` don't leak across empty queries, and return `lastQuery` / settled state (or manage settled tracking cleanly in `SpotlightDialog`).                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `apps/web/res/css/views/dialogs/_SpotlightDialog.pcss`                                                                                                                    | Modify              | Styling for message result rows, `<mark>` highlights, thread rows, section header _"See all"_ link, inline loading/error/E2EE notices — strictly adhering to WCAG AA `$secondary-content` at rest and `$primary-content` on hover/selected across all themes.                                                                                                                                                                                                                                                                                                                                       |
| `apps/web/src/i18n/strings/en_EN.json`                                                                                                                                    | Modify              | Add `spotlight_dialog` strings (DOC2).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `apps/web/src/components/views/dialogs/spotlight/SpotlightDialog.test.tsx`                                                                                                | Modify              | Extend unit tests covering AC1–AC16, AC18–AC19; update existing `Messages` shortcut test for `Filter.Messages` and mock `cli.search` in `mockClient`.                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `apps/web/src/components/views/spaces/SpacePanel.tsx`                                                                                                                     | Modify              | Remove `<ThreadsActivityCentre>` import and JSX above `<QuickSettingsButton>`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `apps/web/src/components/views/spaces/threads-activity-centre/useUnreadThreadRooms.ts`                                                                                    | Modify              | Host `threadDecorationProps` (moved from `ThreadsActivityCentre.tsx`); remove unused `useUnreadThreadRooms` React hook export if flagged by `knip` while keeping all thread unread/sorting helpers (`computeUnreadThreadRooms`, `evaluateThreadUnread`, `getThreadLatestEvent`, `getThreadsViewList`, etc.) and preserving full unit test coverage in `useUnreadThreadRooms.test.tsx`.                                                                                                                                                                                                              |
| `apps/web/src/components/views/spaces/threads-activity-centre/ThreadsActivityCentre.tsx`, `ThreadsActivityCentreButton.tsx`, `index.ts`, `ThreadsActivityCentre.test.tsx` | Delete / Move tests | Remove unused SpacePanel Threads button component files; move `threadDecorationProps` unit tests into `useUnreadThreadRooms.test.tsx` (or `threadDecorationProps.test.ts`).                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `apps/web/src/viewmodels/threads/ThreadsListViewModel.tsx`                                                                                                                | Modify              | Update `threadDecorationProps` import path to `useUnreadThreadRooms.ts`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `apps/web/res/css/structures/_ThreadsActivityCentre.pcss`, `_components.pcss`, `_ThreadsPane.pcss`                                                                        | Delete / Modify     | Delete `_ThreadsActivityCentre.pcss`, remove its `@import` in `_components.pcss`, and remove `.mx_ThreadsActivityCentreButton[aria-pressed="true"]` from `_ThreadsPane.pcss`.                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `apps/web/src/components/views/spaces/SpacePanel.test.tsx`                                                                                                                | Modify              | Add assertion confirming SpacePanel renders no `Threads` button above QuickSettingsButton (both collapsed and expanded).                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `apps/web/playwright/e2e/spaces/threads-activity-centre/threadsActivityCentre.spec.ts`                                                                                    | Delete              | Remove E2E spec dedicated to the removed SpacePanel Threads button.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `apps/web/playwright/e2e/threads/threads-view.spec.ts`, `thread-own-messages.spec.ts`                                                                                     | Modify              | Navigate to `#/threads` via `page.goto("/#/threads")` / shortcut instead of clicking the removed SpacePanel Threads button.                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `apps/web/playwright/pages/Spotlight.ts`                                                                                                                                  | Modify (minimal)    | Add optional `Filter.Messages` enum entry and helper locators (`section(name)`, `seeAll(name)`) without breaking existing methods.                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `apps/web/playwright/e2e/spotlight/spotlight-all-scopes.spec.ts`                                                                                                          | New                 | Full E2E journey (§5).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `docs/features/search-all-scopes.md`                                                                                                                                      | New                 | Feature documentation (DOC1).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

### 2.4 Criterion → test map

| Criterion / Transition | Unit test coverage                                                                                                                                                                                                                                                                                                                                                                                                                                                    | E2E / Verification coverage                                                                                                         |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| AC1, S2                | `SpotlightDialog.test.tsx`: unfiltered query `"bf16"` returns Messages + People + Public rooms + Public spaces + joined rooms                                                                                                                                                                                                                                                                                                                                         | `spotlight-all-scopes.spec.ts` J3, J4                                                                                               |
| AC2, S8                | `SpotlightDialog.test.tsx`: unfiltered sections capped at 4; clicking _"See all"_ activates `Filter.Messages` / `People` / `PublicRooms` / `PublicSpaces` with query intact & cap raised to 50                                                                                                                                                                                                                                                                        | `spotlight-all-scopes.spec.ts` J5                                                                                                   |
| AC3                    | `spotlightUtils.test.ts` + `SpotlightDialog.test.tsx`: single `publicRooms` call with `[null, RoomType.Space]`, split into Public rooms & Public spaces                                                                                                                                                                                                                                                                                                               | `spotlight-all-scopes.spec.ts` J3                                                                                                   |
| AC4                    | `spotlightUtils.test.ts` + `SpotlightDialog.test.tsx`: joined public room deduplicated unfiltered, shown with `"View"` under `Filter.PublicRooms`                                                                                                                                                                                                                                                                                                                     | `spotlight-all-scopes.spec.ts` J4 + existing `spotlight.spec.ts`                                                                    |
| AC5, S15               | `spotlightUtils.test.ts` + `SpotlightDialog.test.tsx`: message snippet strips reply fallback, highlights term safely, click/Enter dispatches `Action.ViewRoom` with `room_id`, `event_id`, `highlighted: true`, `scroll_into_view: true`                                                                                                                                                                                                                              | `spotlight-all-scopes.spec.ts` J4, J6                                                                                               |
| AC6, S8, S9, S10       | `useMessageSearch.test.ts` + `SpotlightDialog.test.tsx`: `Filter.Messages` chip, `Backspace`/`×` clearing, _"Load more"_ calls `searchPagination` and appends results                                                                                                                                                                                                                                                                                                 | `spotlight-all-scopes.spec.ts` J5                                                                                                   |
| AC7, AC8, S1, S14      | `useSpotlightThreads.test.ts` + `SpotlightDialog.test.tsx`: Threads section placed first above Recently viewed, explicit Unread/Read dividers, unread threads first (newest reply first) then read threads (newest reply first), root-context snippet + latest message preview, 5-row initial cap + "Show all"/"Show less" toggle up to 20, unread decoration, live re-sort on `RoomEvent.Receipt`/`ThreadEvent.Update`, omitted when 0 threads, no read receipt sent | `spotlight-all-scopes.spec.ts` J1, J2                                                                                               |
| AC9, S15               | `SpotlightDialog.test.tsx`: activating thread row dispatches `Action.ViewRoom` with `room_id` + deferred `Action.ShowThread` (`rootEvent`, `initialEvent`) and closes Spotlight                                                                                                                                                                                                                                                                                       | `spotlight-all-scopes.spec.ts` J2                                                                                                   |
| AC10, S1, S11          | `SpotlightDialog.test.tsx` + `useMessageSearch.test.ts`: empty/whitespace query fires 0 remote calls (`publicRooms`, `searchUserDirectory`, `getProfileInfo`, `search`)                                                                                                                                                                                                                                                                                               | `spotlight-all-scopes.spec.ts` J1                                                                                                   |
| AC11, S4, S11, S16     | `useMessageSearch.test.ts` + `SpotlightDialog.test.tsx`: rapid typing aborts prior `AbortSignal`, discards stale responses, cleans up listeners/timers on unmount                                                                                                                                                                                                                                                                                                     | Covered by unit suite                                                                                                               |
| AC12, S3, S7           | `SpotlightDialog.test.tsx`: no `"No results found"` during debounce/in-flight; renders `aria-disabled="true"` after all scopes settle with 0 hits; `Enter` is no-op                                                                                                                                                                                                                                                                                                   | `spotlight-all-scopes.spec.ts` J7                                                                                                   |
| AC13, S5, S6           | `SpotlightDialog.test.tsx`: local hit stays selected when remote sections arrive; first remote hit gets focus when 0 local hits & no manual arrow nav                                                                                                                                                                                                                                                                                                                 | `spotlight-all-scopes.spec.ts` J4                                                                                                   |
| AC14, S12, S13         | `useMessageSearch.test.ts` + `SpotlightDialog.test.tsx`: `/search` rejection shows message-section error while People/Public rooms still display; `/publicRooms` error isolated; guest skips `/search`                                                                                                                                                                                                                                                                | Covered by unit suite                                                                                                               |
| AC15                   | `useMessageSearch.test.ts` + `SpotlightDialog.test.tsx`: Web encrypted-room notice shown when `EventIndexPeg.get() === null` and encrypted room exists; Desktop Seshat `combinedSearch` + crawling warning                                                                                                                                                                                                                                                            | Covered by unit suite                                                                                                               |
| AC16                   | `spotlightUtils.test.ts` + `SpotlightDialog.test.tsx` (message/thread rows never mount `AnswerNavigationView`) + existing `TextualBodyFactory.test.tsx` / `RoomSearchView.test.tsx`                                                                                                                                                                                                                                                                                   | `spotlight-all-scopes.spec.ts` J6 (verify room search has no outline)                                                               |
| AC17                   | Existing `LoggedInView.test.tsx` + `RoomListSearchViewModel.test.ts`                                                                                                                                                                                                                                                                                                                                                                                                  | `spotlight-all-scopes.spec.ts` J1 (`Ctrl/Cmd+K`) and J3 (Room List search button)                                                   |
| AC18                   | `SpotlightDialog.test.tsx` ARIA roles/keyboard tests                                                                                                                                                                                                                                                                                                                                                                                                                  | `spotlight-all-scopes.spec.ts` J8 (`axe` scan) + existing `spotlight.spec.ts` theme legibility tests                                |
| AC19                   | Full unit suite (`SpotlightDialog.test.tsx` + all repo suites)                                                                                                                                                                                                                                                                                                                                                                                                        | Existing `apps/web/playwright/e2e/spotlight/spotlight.spec.ts`                                                                      |
| AC20                   | `SpacePanel.test.tsx` (no Threads button in SpacePanel), `useUnreadThreadRooms.test.tsx` (retains `threadDecorationProps` + unread helper tests), `pnpm lint` (`knip` clean)                                                                                                                                                                                                                                                                                          | `spotlight-all-scopes.spec.ts` J1 (asserts no SpacePanel `Threads` button) + `threads-view.spec.ts` (`#/threads` route still works) |

---

## 3. Tasks

**T1 — Whole implementation (code + wiring + unit tests + E2E spec + docs)**, owned by a single worker.

- **Goal:** Satisfy AC1–AC20 and DOC1–DOC2 with full unit, lint, typecheck, i18n, build, coverage (≥80% diff), and
  Playwright E2E evidence (§4–§5).
- **Owned files:** All files listed in §2.3 (plus untracked local `apps/web/config.json` copied from
  `config.sample.json`, never committed).
- **Consumed interfaces:** `eventSearch` & `searchPagination` (`Searching.ts`), `EventIndexPeg`,
  `evaluateThreadUnread` / `getThreadLatestEvent` / `getThreadsViewList` (`useUnreadThreadRooms.ts`),
  `threadDecorationProps` (`ThreadsActivityCentre.tsx`), `MessagePreviewStore.instance.generatePreviewForEvent`,
  `getSenderName`, `humanizeTime` & `NotificationDecoration` (`@element-hq/web-shared-components`),
  `usePublicRoomDirectory`, `useUserDirectory`, `useProfileInfo`, `useSpaceResults`, `Action.ViewRoom`,
  `Action.ShowThread`, `RovingTabIndexContext`.
- **Why single task:** All touched files live inside `apps/web` Spotlight + two co-located hooks sharing one dialog
  state machine and i18n dictionary; splitting would introduce unnecessary merge conflicts on `SpotlightDialog.tsx` and
  `en_EN.json`.
- **Waves:**
    1. **W0:** Environment setup and capability checks (§4.2–§4.3; E2E probe runs only after orchestrator confirms
       resource cost with user).
    2. **W1:** Implement `Filter.ts`, `spotlightUtils.ts`, `useMessageSearch.ts`, `useSpotlightThreads.ts`,
       `MessageResultDetails.tsx`, `ThreadResultDetails.tsx`, `SpotlightDialog.tsx`, `_SpotlightDialog.pcss`,
       `en_EN.json`, remove `<ThreadsActivityCentre>` from `SpacePanel.tsx` (with `knip`-clean button/CSS/spec cleanup
       and `threadDecorationProps` move), `docs/features/search-all-scopes.md`, and all unit tests.
    3. **W2 (development proof):** Lint, typecheck, i18n idempotence, production build, full unfiltered unit suite with
       coverage, and ≥80% diff coverage check (§4.4).
    4. **W3 (development proof):** Full E2E session running `spotlight-all-scopes.spec.ts` and regression
       `spotlight.spec.ts` (§4.5, §5).
    5. **Review & independent acceptance:** Sol reviews the diff and runs independent full verification + fresh E2E
       journey (§4.6).

---

## 4. Test, Verification and E2E Resource Proposal

### 4.1 Locks and isolation

Two lock files serialize heavy builds, Docker, and port 8080:

- `LOCK=/home/sinkerine/dev/element-web/.git/worktrees/ragged-gorilla/e2e-feature-build.lock` (worktree lock)
- `COMMON=/home/sinkerine/dev/element-web/.git/e2e-feature-build.lock` (cross-worktree lock for Docker and port 8080)

**Rules:**

- Acquire each lock once at the outermost session level with `flock -o` (`LOCK` before `COMMON` when both are needed).
- Never acquire `LOCK` or `COMMON` inside a command whose outer wrapper already holds it. Note that
  `nix run .#test-unit` acquires `COMMON` internally, so its outer wrapper holds only `LOCK`.
- Every `pnpm` invocation passes `--config.verifyDepsBeforeRun=false`.
- Main checkout `/home/sinkerine/dev/element-web` is strictly read-only; no symlinked `node_modules` into it and no
  `.link-config`.
- Port `8080` must be verified free (`ss -ltnp 'sport = :8080'`) before starting the worktree's dev server so
  Playwright's `reuseExistingServer: true` cannot attach to another worktree's server.

### 4.2 Environment recipe (from worktree root)

```sh
cd /home/sinkerine/.paseo/worktrees/0w88rorz/ragged-gorilla
LOCK=/home/sinkerine/dev/element-web/.git/worktrees/ragged-gorilla/e2e-feature-build.lock
flock -o "$LOCK" nix develop -c bash -euc '
  node --version && pnpm --version
  pnpm install --frozen-lockfile
  [ -e apps/web/config.json ] || cp apps/web/config.sample.json apps/web/config.json
  pnpm --config.verifyDepsBeforeRun=false nx run element-web:test:unit:prepare
  pnpm --config.verifyDepsBeforeRun=false nx run @element-hq/web-shared-components:test:unit:prepare
  pnpm --config.verifyDepsBeforeRun=false --dir apps/web exec playwright install chromium
  docker info --format "{{.ServerVersion}}"
'
```

Verify worktree dependency isolation:

```sh
find node_modules apps/*/node_modules packages/*/node_modules -maxdepth 2 -type l -lname '/home/sinkerine/dev/element-web/*'
```

(must produce empty output).

### 4.3 Resource proposal (`qex-e2e` — for orchestrator confirmation before any E2E probe)

No `qex-e2e` resource declaration exists in `AGENTS.md`. Proposed resource claim and lifecycle scope:

- **Proposed claim:** `4 CPU cores`, `6 GiB RAM`, `~10–15 min` wall time per E2E session (webpack dev server +
  Synapse testcontainer + headless Chromium).
- **Isolation:** Dedicated ephemeral Synapse testcontainer spawned by `apps/web/playwright/plugins/homeserver` with
  per-test homeserver restart/fresh SQLite state, worktree-local webpack dev server on `127.0.0.1:8080` serialized
  under `LOCK` + `COMMON`, Playwright artifacts written under
  `${XDG_CACHE_HOME:-$HOME/.cache}/dev-scratch/element-web/ragged-gorilla-e2e/` (copied to run dir on completion).
- **Setup → test → teardown scope (single script `$RUN/e2e-session.sh` under `flock -o "$LOCK" flock -o "$COMMON"`):**
    1. **Setup:** Verify port 8080 free and Docker reachable; start `apps/web` webpack dev server in background with
       `trap` teardown; poll `http://127.0.0.1:8080/config.json` up to 600s.
    2. **Scope check:** Run `cd apps/web && pnpm --config.verifyDepsBeforeRun=false test:playwright playwright/e2e/spotlight/spotlight-all-scopes.spec.ts --project=Chrome --list`
       (no extra `--`, since the package script already appends `--`) and verify only intended tests are listed.
    3. **Test:** Run `spotlight-all-scopes.spec.ts --project=Chrome` (and regression `spotlight.spec.ts --project=Chrome --ignore-snapshots` or with Linux container baselines matching CI).
    4. **Teardown (`trap ... EXIT`):** Copy screenshots/report to run dir, terminate dev server process group, verify
       port 8080 is free and Synapse testcontainer exited, clean disposable scratch temp files.

### 4.4 Exact verification commands

| Check                                                  | Exact command (run inside `flock -o "$LOCK" nix develop -c bash -euc '...'` except where noted)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Targeted unit tests                                    | `pnpm --config.verifyDepsBeforeRun=false vitest run apps/web/src/components/views/dialogs/spotlight/SpotlightDialog.test.tsx apps/web/src/components/views/dialogs/spotlight/spotlightUtils.test.ts apps/web/src/hooks/spotlight/useMessageSearch.test.ts apps/web/src/hooks/spotlight/useSpotlightThreads.test.ts apps/web/src/components/views/spaces/SpacePanel.test.tsx apps/web/src/components/views/spaces/threads-activity-centre/useUnreadThreadRooms.test.tsx apps/web/src/components/views/messages/TextualBodyFactory.test.tsx apps/web/src/components/structures/RoomSearchView.test.tsx` |
| Typecheck                                              | `pnpm --config.verifyDepsBeforeRun=false -r --workspace-concurrency=1 lint:types`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Full lint (types, format, js, styles, workflows, knip) | `pnpm --config.verifyDepsBeforeRun=false lint`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| i18n idempotence                                       | Capture `S0` hash of `git status --porcelain=v1 --untracked-files=all; git diff --binary`, run `pnpm --config.verifyDepsBeforeRun=false i18n`, capture `S1`, run `pnpm --config.verifyDepsBeforeRun=false i18n` again, capture `S2`; require `S0 = S1 = S2` (and on final clean commit: `pnpm --config.verifyDepsBeforeRun=false i18n && git diff --exit-code && test -z "$(git status --porcelain)"`).                                                                                                                                                                                               |
| Production build                                       | `pnpm --config.verifyDepsBeforeRun=false --filter element-web build` (never concurrent with dev server).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Full unfiltered unit suite + coverage                  | Outer wrapper holds **only** `LOCK`: `flock -o "$LOCK" nix run .#test-unit -- --coverage`. Verify against `pnpm --config.verifyDepsBeforeRun=false vitest list --json` that every configured Vitest project (including `web-browser` and `shared-components` Storybook visual projects) ran unfiltered.                                                                                                                                                                                                                                                                                               |
| Diff coverage ≥ 80%                                    | Delete any stale workspace `lcov.info` before the run; then run `nix shell nixpkgs#python3Packages.diff-cover -c diff-cover --config-file diff-cover.toml coverage/lcov.info --fail-under=80`.                                                                                                                                                                                                                                                                                                                                                                                                        |
| Visual baselines untouched                             | `git status --short -- packages/shared-components/__vis__ apps/web/playwright/snapshots` must be empty.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |

### 4.5 W0 capability probes (before W1)

1. **Unit probe:** Run existing `SpotlightDialog.test.tsx` and confirm passing count (never "No test files found").
2. **E2E probe (after orchestrator confirms §4.3 resource cost):** Run existing
   `playwright/e2e/spotlight/spotlight.spec.ts --project=Chrome -g "should find joined rooms"` inside the single E2E
   session script to verify dev server + Synapse testcontainer + Chromium readiness.

### 4.6 Independent acceptance (after review)

After Sol approves the diff and commits land, independent verification re-runs on the clean accepted commit:

- `pnpm --config.verifyDepsBeforeRun=false i18n` + clean git tree check
- `pnpm --config.verifyDepsBeforeRun=false lint`
- `pnpm --config.verifyDepsBeforeRun=false --filter element-web build`
- Full unfiltered `flock -o "$LOCK" nix run .#test-unit -- --coverage` + `diff-cover --fail-under=80`
- Fresh E2E session running `spotlight-all-scopes.spec.ts` and `spotlight.spec.ts` (capturing journey screenshots for
  manual visual review).

---

## 5. Playwright E2E Journey

New spec: `apps/web/playwright/e2e/spotlight/spotlight-all-scopes.spec.ts` (isolated Synapse homeserver testcontainer
per test, using `app`, `user`, `bot1`, `bot2`).

### Fixtures

- Primary user (`Jim`) + two bots (`bot1`, `bot2`).
- Joined rooms:
    - `roomAlpha` ("Alpha Ops", unencrypted, `bot1` joined) — contains message `"Migrating training to bf16 kernels now"`
      plus a long multi-heading message (`>= 3` headings, `>= 2000` chars) containing `"bf16"` for outline-exclusion verification, plus two threads:
        - **Thread T_read_old**: older reply (`t0`), read by `Jim`.
        - **Thread T_read_new**: newer reply (`t1 > t0`), read by `Jim`.
        - **Thread T_unread_old**: unread reply from `bot1` (`t2`), not read by `Jim`.
    - `roomBeta` ("Beta Lab", unencrypted, `bot1` joined) — contains **Thread T_unread_new** with latest unread reply
      from `bot1` (`t3 > t2`).
- Discovery targets (not joined by `Jim`):
    - Public room `"BF16 Quantization Room"` created by `bot2` (`visibility: "public"`).
    - Public space `"BF16 Open Space"` created by `bot2` (`visibility: "public"`, `creation_content: { type: "m.space" }`).
    - Directory user `bot2` with display name `"Ben BF16 Foster"`.
- Also a joined public room `"BF16 Joined Room"` (`visibility: "public"`, `Jim` joined) to verify deduplication.

### Journey steps

| Step   | Action                                                                                                                                                                                                                 | Observable assertions (ACs)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **J1** | From `#/home`, inspect SpacePanel rail and press `Ctrl/Cmd+K` (`CommandOrControl+KeyK`) without typing.                                                                                                                | SpacePanel (`navigation[aria-label="Spaces"]`) has **no** `Threads` button (AC20). Spotlight opens (`[role=dialog][aria-label="Search Dialog"]`). _Threads_ section appears at the **top** (above _Recently viewed_) with explicit _Unread_ and _Read_ dividers and 4 threads ordered strictly: `T_unread_new`, `T_unread_old`, `T_read_new`, `T_read_old` (unread first newest-to-oldest, then read newest-to-oldest), each showing room name, root-message context snippet, and latest reply text. `T_unread_new` is initially selected (`aria-selected="true"`). Unread threads display unread decoration; read threads do not. Zero `/search` or `/publicRooms` network requests fired. (AC7, AC8, AC10, AC17, AC20) |
| **J2** | Click `T_unread_new` (which belongs to `roomBeta` while user is on `#/home`).                                                                                                                                          | Spotlight closes; app navigates to `roomBeta` and opens the Thread panel showing `T_unread_new`'s latest reply. Re-opening Spotlight with empty input shows `T_unread_new` moved down into the read section (now read). (AC8, AC9)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| **J3** | Close Spotlight, navigate to `#/home`, click the **Room List search button** (`RoomListSearch`), and type `"bf16"` without selecting any filter.                                                                       | Spotlight opens and shows sectioned results simultaneously across: _Rooms_ (`BF16 Joined Room`), _Messages_ (matches from `roomAlpha`), _People_ (`Ben BF16 Foster`), _Public rooms_ (`BF16 Quantization Room`), and _Public spaces_ (`BF16 Open Space`). `"No results found"` is NOT displayed. (AC1, AC3, AC12, AC17)                                                                                                                                                                                                                                                                                                                                                                                                  |
| **J4** | Inspect deduplication and roving focus on the `"bf16"` results.                                                                                                                                                        | `BF16 Joined Room` appears under _Rooms_ and does **not** duplicate under _Public rooms_. Top joined room retains `aria-selected="true"` after remote results settle. (AC4, AC13)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| **J5** | Click _"See all"_ in the _Messages_ section header.                                                                                                                                                                    | Spotlight enters `Filter.Messages` (filter chip shows `"Messages"`), query `"bf16"` is preserved, full message results are shown. Clearing the filter chip restores unified all-scopes results. (AC2, AC6)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| **J6** | Click the message result `"Migrating training to bf16 kernels now"` (from `roomAlpha` while currently on `#/home`). Also verify long multi-heading message snippet has no outline UI (`In this message` / `Sections`). | Spotlight closes, app navigates directly to `roomAlpha` scrolled to/highlighting that event. Neither Spotlight message snippets nor in-room search (`RoomSearchView`) display outline controls. (AC5, AC16)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| **J7** | Re-open Spotlight via `Ctrl/Cmd+K` and type `"zzzz_no_match_999"`.                                                                                                                                                     | After remote searches settle, `"No results found"` renders with `aria-disabled="true"`; pressing `Enter` does not activate a filter chip. (AC12)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| **J8** | Run `axe` accessibility & contrast check on Spotlight empty-state threads and unified `"bf16"` results.                                                                                                                | Zero contrast violations across option rows, headers, _"See all"_ buttons, and notices. (AC18)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

Additionally, run existing `apps/web/playwright/e2e/spotlight/spotlight.spec.ts` as regression proof (AC19).

---

## 6. Approval

- **Reviewed revision:** revision 3 (2026-11-22, PST, UTC−08:00)
- **Options showcase & product choices:**
    - Unified search layout ([showcase](https://artifacts.kazuki.m.mado.moe/a/5be95a58-7488-4fd5-a30c-98f1c2da14f5?revision=1)): **Option A — Sectioned groups + "See all"**
    - Empty-input Threads layout ([showcase](https://artifacts.kazuki.m.mado.moe/a/15babc2c-de02-4e9b-ae33-64f226028681?revision=1)): **Option T3 — Threads-first + root context + Unread/Read split**
    - SpacePanel Threads button: **Remove only the SpacePanel button** (leave SpacePanel clean above Settings; keep `#/threads` route & shortcut and per-room Room Header Threads intact)
- **Final approval question (`ask_user`):** "Approve `docs/features/search-all-scopes-plan.md` (revision 3) for handoff to implementation?"
- **Explicit user answer:** `"Approve plan (revision 3) and hand off"` (2026-11-22).
