# Room Threads Layout (`threads-layout`) — Plan

Status: **APPROVED by the user (revision v2, 2026-12-14T22:38:33-08:00 PST).**

- Worktree: `/home/sinkerine/.paseo/worktrees/0w88rorz/tall-anaconda` (branch `tall-anaconda`, workspace `wks_84f49f750350a81b`)
- Base: `develop` @ `5e53071048a1302ae04d42a4ea68ecccf7437543`
- Run dir: `/home/sinkerine/dev/element-web/.git/worktrees/tall-anaconda/e2e-feature/threads-layout`
- Reference mockup: `https://artifacts.sachi.m.mado.moe/preview/8ca3a818-3420-48a2-b316-ac4851d9bbf7/2/App.tsx` (Option B)

## Problem

With a thread expanded (`full-page-thread` / `MainSplitContentType.Thread`), the room timeline and right panel are hidden, so starting a new thread requires collapsing the thread, finding or posting a timeline message, and clicking "Reply in thread". Users need a room-level Threads layout placing a thread rail beside the open thread or a large new-thread composer, with a per-room header switch back to Timeline — superseding and removing the old thread expand (`full-page-thread`) feature.

## Scope and exclusions

**In scope:**

- Global Labs flag `feature_threads_layout` ("Threads layout", Labs → Messaging), default `true`, live-reactive without reload.
- Per-room browser-local mode setting `RoomView.mode` (`SettingLevel.ROOM_DEVICE` / `localStorage`, never account-synced). Unswitched rooms start in Threads mode when the flag is on.
- Room header segmented switch (`Threads | Timeline`) on eligible rooms when the flag is on.
- Room-scoped Threads layout (`MainSplitContentType.ThreadsLayout`):
    - Left rail listing the room's threads ordered by latest activity descending, with existing per-thread unread markers (`NotificationDecoration`), reply count, root/latest preview, humanized time, and a full-width "New thread" button pinned at the top.
    - Main area showing the selected thread (`ThreadView` with `fullWindow={true}` — no right-panel header/close chrome) or a large new-thread composer (≥6 lines minimum height, grows as typed; empty-room hint when no threads exist).
    - Opening a room in Threads mode starts on the new-thread composer.
    - Sending from the new-thread composer posts a normal room message (Matrix thread-root semantics), opens it immediately as the selected thread, and places it at the top of the rail.
    - Narrow container mode (`< 720px`) displays list or main pane one at a time with a Back button.
- **Complete removal of the thread expand (`full-page-thread`) feature** across both modes: remove the Expand/Collapse thread button, `fullPage` prop/scroll-anchor/focus-handoff code in `ThreadView`, `MainSplitContentType.Thread` and full-page thread loading in `RoomView`, `fullPageThreadId` in `RoomViewStore` / `ViewRoomPayload`, `#/room/<room>/thread/<rootId>` URL routing in `MatrixChat`, obsolete helper files (`fullPageThread.ts`, `fullPageThreadPath.ts`, `threadScrollAnchors.ts` + tests), CSS rules, unused i18n keys, and `full-page-thread.spec.ts`.
- Timeline mode stays identical to today's UI aside from removing the obsolete Expand/Collapse thread button.
- MVVM views in `packages/shared-components/src/threads/`, ViewModel in `apps/web/src/viewmodels/threads/`, unit tests, Storybook stories, i18n, and Playwright E2E spec.

**Exclusions:**

- Account-synced per-room view preference (`SettingLevel.ACCOUNT` / Matrix account data).
- Changes to the cross-room Threads view (`ThreadsPane` / `ThreadsListView`) or `ThreadOwnMessagesView` (`thread-prev`).
- Changes to Timeline mode's right-panel `ThreadPanel` or non-expand `ThreadView` behavior.
- Custom Matrix events or server changes: per Matrix `/threads` semantics, a newly posted root message with 0 replies is a normal `m.room.message` (kept at the top of the rail in-session; returned by homeserver `/threads` once it has an `m.thread` reply).
- Applying Threads layout to Spaces, `LocalRoom`, peeking/invite/knock/loading views, Calls / video rooms, maximised widgets, or active in-room search.

## Behaviour and design decisions

| #   | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Rationale / Source                                                                                                                                                         |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | Labs flag `feature_threads_layout` (`LabGroup.Messaging`, `default: true`, `LEVELS_DEVICE_ONLY_SETTINGS_WITH_CONFIG_PRIORITISED`, `supportedLevelsAreOrdered: true`).                                                                                                                                                                                                                                                                                                                                           | Agreed #1 + `AGENTS.md` default-on rule; matches `feature_interactive_ui` / `feature_latex_maths`. Overridable via `config.json` `features.feature_threads_layout: false`. |
| D2  | Per-room setting `RoomView.mode` (`"threads" \| "timeline" \| null`, `supportedLevels: [SettingLevel.ROOM_DEVICE]`, `default: null`). Unswitched rooms resolve to `"threads"` when flag is on, `"timeline"` when off. Turning flag off leaves `localStorage` values intact.                                                                                                                                                                                                                                     | Agreed #2, #6; `RoomDeviceSettingsHandler` persists per-room in browser `localStorage` (`mx_setting_RoomView.mode_<roomId>`), never synced to Matrix account data.         |
| D3  | `RoomHeader` renders `RoomModeSwitchView` (`Threads \| Timeline`) when flag is on and the room is an eligible joined room (not `LocalRoom`, video room, Call, or maximised widget). Right-panel `Threads` icon button is hidden in `ThreadsLayout` and unchanged in `Timeline`.                                                                                                                                                                                                                                 | Agreed #2, #3, #4 ("No thread panel/expand button in this mode").                                                                                                          |
| D4  | Opening a room in Threads mode initializes `selectedThreadId = null` (new-thread composer). Clicking "New thread" returns to `selectedThreadId = null`.                                                                                                                                                                                                                                                                                                                                                         | Agreed #5 (user's explicit choice) and #3.                                                                                                                                 |
| D5  | New-thread composer reuses `MessageComposer` (`relation={undefined}`), preserving E2E, Markdown/LaTeX, mentions, uploads, voice, slash commands, WYSIWYG, and permission/tombstone states. Styled with `line-height: 1.5; min-height: 9em` (≥6 lines) growing up to `45vh`. Shows an empty-room hint when no threads exist.                                                                                                                                                                                     | Agreed #6, #7; avoids duplicating Matrix send/encryption code.                                                                                                             |
| D6  | On send from new-thread composer (`onMessageSent(eventId)` from `SendMessageComposer` / WYSIWYG `sendMessage`, plus `RoomEvent.LocalEchoUpdated` fallback for non-text sends while composing), model ensures a local `Thread` via `room.createThread(...)`, records `eventId` in session `createdThreadIds`, opens it immediately, and puts it at index 0. Pending-to-synced echo (`status !== null` → `null`) is reconciled without duplicating pending events in `ThreadView`.                                | Agreed #3, #7; respects `ThreadView.tsx` pending-event invariant (`if (mxEv.status === null) events.push(mxEv)`).                                                          |
| D7  | Rail fetches via `room.createThreadsTimelineSets().then(() => room.fetchRoomThreads())`, collects `room.getThreads()` (with `rootEvent` and `length > 0`, `replyToEvent`, `createdThreadIds.has(id)`, or `id === selectedThreadId`), sorts by `Math.max(getThreadLatestEvent(t)?.getTs() ?? 0, t.rootEvent?.getTs() ?? 0)` desc, and displays unread markers via `evaluateThreadUnread` + `threadDecorationProps` + `NotificationDecoration`.                                                                   | Agreed #6; reuses existing unread evaluation and badge primitives from `useUnreadThreadRooms.ts`.                                                                          |
| D8  | Narrow breakpoint at `720px` container width (300px rail + 420px min main). Below `720px`, renders `"list"` or `"main"` one at a time, starting on `"main"` with a Back button to `"list"`. Non-thread right-panel cards (`RoomSummary`, `MemberList`, etc.) remain usable; `ThreadPanel`/`ThreadView` right-panel cards are suppressed in Threads mode, and `Action.ShowThread` for the active room selects the thread inside Threads layout.                                                                  | Agreed #3, #6; avoids duplicate thread panels and broken narrow layouts.                                                                                                   |
| D9  | Remove the thread expand (`full-page-thread`) feature completely (clean cutover, no shims): delete `fullPageThread*`, `threadScrollAnchors*`, `full-page-thread.spec.ts`; remove `MainSplitContentType.Thread`, `fullPage` prop & Expand/Collapse button in `ThreadView`, `fullPageThreadId` in `RoomViewStore`/`ViewRoomPayload`, `#/room/<room>/thread/<rootId>` routing in `MatrixChat`, CSS rules, and unused i18n keys. Preserve `ThreadView.fullWindow` and `ThreadOwnMessagesView` (`onTimelineScroll`). | Explicit user instruction (2026-12-14): "remove the thread expand feature".                                                                                                |

## Protected state and side-effect boundaries

1. **No account-data writes:** `RoomView.mode` uses only `[SettingLevel.ROOM_DEVICE]`; never calls `setAccountData` or `setRoomAccountData`.
2. **Saved choices survive flag off/on:** Disabling `feature_threads_layout` never deletes or mutates `mx_setting_RoomView.mode_<roomId>` in `localStorage`; re-enabling restores each room's choice.
3. **Timeline mode preserved (minus removed thread expand):** When flag is off or room mode is `"timeline"`, `MainSplitContentType.Timeline` renders today's `TimelinePanel`, `MessageComposer`, `RightPanel`, `ThreadPanel`, `ThreadView` (with no Expand/Collapse button), and `RoomHeader` `Threads` button.
4. **Precedence & non-immersive semantics:** `Call`, `MaximisedWidget`, `SpaceRoomView`, `LocalRoomView`, `RoomPreviewBar` (peeking/invite/knock/loading), and `state.search` keep precedence over `ThreadsLayout`. `ThreadsLayout` is a chat mode (never sets `mx_RoomView_immersive`, never auto-opens `RightPanelPhases.Timeline`, never uses `sizeKey="wide"` / `defaultSize=420`).
5. **RightPanel & cross-room Threads isolation:** Threads mode does not push `ThreadPanel`/`ThreadView` to `RightPanelStore`, and `RoomView` suppresses rendering `RightPanel` when the room's persisted right-panel card phase is `ThreadPanel` or `ThreadView`. Removing `fullPage` in `ThreadView` must NOT break `ThreadView`'s `fullWindow` prop (used by `ThreadsPane` and `RoomThreadsLayoutPane`) or `ThreadOwnMessagesView` (`onTimelineScroll` → `ownMessagesVm?.onTimelineScrolled()`).
6. **Legacy test isolation without weakening production defaults:**
    - `Settings.tsx` ships `feature_threads_layout.default = true` (`apps/web/config.sample.json` keeps `"features": {}`).
    - Legacy Timeline-mode describe blocks in `RoomView.test.tsx` and `RoomHeader.test.tsx` explicitly set `feature_threads_layout: false` so existing Timeline assertions and snapshots stay intact; new describe blocks run with the real `true` default.
    - `packages/playwright-common/src/index.ts` adds `feature_threads_layout: false` to `CONFIG_JSON.features` (next to `feature_release_announcement: false`) so unrelated legacy E2E specs stay in Timeline mode; `threads-layout.spec.ts` passes `config: { features: { feature_release_announcement: false } }` (omitting `feature_threads_layout`) so E2E proves the real `Settings.tsx` `default: true`.

## Acceptance

- **AC1 (Labs flag default on):** `feature_threads_layout` is registered in `Settings.tsx` (`LabGroup.Messaging`, `isFeature: true`, `default: true`, `LEVELS_DEVICE_ONLY_SETTINGS_WITH_CONFIG_PRIORITISED`). With no `config.json` override and no `localStorage` entry, `SettingsStore.getValue("feature_threads_layout")` is `true` and an unswitched joined room opens in `MainSplitContentType.ThreadsLayout`.
- **AC2 (Per-room header switch & local persistence):** When flag is on, `RoomHeader` renders `Threads | Timeline` (`role="group"` with `aria-pressed` buttons). Switching a room to Timeline writes `"timeline"` to `SettingLevel.ROOM_DEVICE`, switches immediately, leaves other rooms in Threads mode, survives reload, and performs zero Matrix account-data writes.
- **AC3 (Flag off preserves saved choices):** Turning `feature_threads_layout` off immediately returns all rooms to Timeline mode, hides the switch, restores the right-panel `Threads` header button, and preserves saved `ROOM_DEVICE` entries. Turning it back on restores each room's saved mode.
- **AC4 (Initial state & empty room):** Opening a joined room in Threads mode displays the left rail (with full-width "New thread" button at top) beside the new-thread composer (`selectedThreadId === null`). An empty room shows the rail empty state and empty-room hint above the composer.
- **AC5 (Composer height & growth):** Empty new-thread composer input renders at `>= 6 * lineHeight` (≥110px) and grows taller as multi-line text is typed.
- **AC6 (Send new thread → opens & listed at top):** Sending from the new-thread composer posts a normal `m.room.message` (no `m.thread` relation), opens it immediately in `ThreadView`, and shows it first in the left rail. Replying inside that thread posts an `m.thread` reply and updates the rail row's count and latest preview.
- **AC7 (Select existing thread, ordering & unread markers):** Rail lists room threads ordered by latest activity descending. Clicking a row opens it (`aria-current="true"`) for reading and replying. Incoming peer replies update preview/time, reorder to top, and show existing unread markers (`NotificationDecoration`), which clear when opened/read.
- **AC8 (No thread panel in Threads mode):** In Threads mode, `RoomHeader` omits the right-panel `Threads` icon button, `ThreadView` omits right-panel header buttons (`fullWindow`), and persisted `ThreadPanel`/`ThreadView` right-panel cards are suppressed while non-thread cards (`RoomSummary`, `MemberList`) still work.
- **AC9 (Timeline mode preserved):** In Timeline mode (per-room switch or flag off), room timeline, bottom composer, right-panel `Threads` button, `ThreadPanel`, and right-panel `ThreadView` work as before (with no Expand/Collapse button per AC13).
- **AC10 (Narrow viewport single-pane mode):** Below `720px` width, only one pane is visible at a time. Main pane shows a "Back to threads" button returning to the list; picking a thread or "New thread" switches to main; widening to `>= 720px` restores side-by-side layout preserving selection.
- **AC11 (Protected views & external actions):** Call/video rooms, maximised widgets, active search, Spaces, `LocalRoom`, and peeking/invite views keep precedence. Read-only/tombstoned rooms disable "New thread" and show composer notices. `Action.ShowThread` for the active room in Threads mode selects that thread in-place.
- **AC12 (MVVM, i18n, lint, Storybook & coverage):** Shared-components MVVM views use CSS Modules + Compound tokens with co-located unit tests and stories; `pnpm i18n` is stable; `lint:types`, `pnpm lint`, Storybook tests, and unit tests pass; diff coverage `>= 80%`.
- **AC13 (Thread expand feature completely removed):** No Expand/Collapse thread button exists in `ThreadView` in any mode; `MainSplitContentType.Thread`, `fullPageThread*`, `full_page_thread_id`, `threadScrollAnchors*`, `full-page-thread.spec.ts`, `.mx_MainSplit_thread`, `.mx_RoomView_threadError`, and the four unused i18n keys (`threads.expand_thread`, `threads.collapse_thread`, `threads.full_page_load_error`, `threads.back_to_room`) are deleted with zero remaining code references in `apps/`, `packages/`, and `modules/`. `ThreadView.fullWindow` and `ThreadOwnMessagesView` remain working.

## Real entry paths

| Entry path                               | Trigger                                                              | Outcome                                                                                       |
| ---------------------------------------- | -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Open unswitched joined room              | Room list click / `#/room/<roomId>`                                  | Opens in `ThreadsLayout` on new-thread composer.                                              |
| Switch to Timeline / Threads             | `RoomHeader` segmented switch                                        | Persists `ROOM_DEVICE`; switches immediately; survives reload.                                |
| Start new thread                         | Type in new-thread composer (on open or after "New thread") and send | Posts normal `m.room.message`, opens `ThreadView`, lists at top of rail.                      |
| Select & reply in thread                 | Click rail row, reply in thread composer                             | Sends `m.thread` reply, updates rail preview/count/order, clears unread.                      |
| Live incoming thread/reply               | Peer sends reply/thread over sync                                    | Reorders to top, updates preview/time, shows unread `NotificationDecoration`.                 |
| Labs flag toggle off / on                | Settings → Labs → Messaging → "Threads layout"                       | Off: all rooms return to Timeline, `localStorage` kept. On: saved modes restored.             |
| Narrow resize                            | Viewport/container `< 720px` ↔ `>= 720px`                            | Single-pane with Back button ↔ side-by-side preserving selection.                             |
| External `Action.ShowThread`             | Notification/spotlight thread jump in active room                    | Selects thread (and `initialEvent`) inside `ThreadsLayout`.                                   |
| Right-panel `ThreadView` (Timeline mode) | Open thread summary or right-panel `ThreadPanel`                     | Opens right-panel `ThreadView` with thread options (`⋯`), Back, and Close — no Expand button. |
| Protected views                          | Call/video room, search, Space, invite/peek                          | Precedence keeps existing views intact.                                                       |

## State and lifecycle transitions

| Transition                  | From → Trigger                                                                                                                                          | To & Invariants / Failure Recovery                                                                                                                                                                                                                                                                   |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Labs flag off/on            | `feature=true` (A=`"timeline"`, B=`null`) → flag `false` → flag `true`                                                                                  | Both render `Timeline` while off (`localStorage` untouched); re-enabling restores A=`Timeline`, B=`ThreadsLayout`. Live-watched; no reload.                                                                                                                                                          |
| Mode switch                 | `ThreadsLayout` (thread T) → click `Timeline` → click `Threads`                                                                                         | `Timeline` unmounts & disposes `RoomThreadsLayoutViewModel`; switching back mounts fresh model with `selectedThreadId=null` and suppresses stale thread right-panel cards.                                                                                                                           |
| Room switch                 | Room A → Room B                                                                                                                                         | `<RoomView key={roomB}>` disposes Room A model/watchers, mounts Room B model (`selectedThreadId=null` if Threads mode, or `Timeline` if B saved `"timeline"`).                                                                                                                                       |
| Initial fetch               | `loading=true, threads=[]` → `createThreadsTimelineSets()` + `fetchRoomThreads()` settles                                                               | `loading=false`, sorted rows published. On fetch rejection, `loading` still clears in `finally` and cached `room.getThreads()` stay usable. Guarded by `this.isDisposed`.                                                                                                                            |
| Thread select / New thread  | `selectedThreadId=null\|T1` → click `T2` / click "New thread"                                                                                           | Sets `selectedThreadId=T2` (or `null`) and `narrowPane="main"`. `ThreadView` sends receipts on mount, clearing unread on `RoomEvent.Receipt`.                                                                                                                                                        |
| Send new thread (echo race) | `selectedThreadId=null` → `onMessageSent(eventId)` (or `LocalEchoUpdated` for non-text send)                                                            | Adds `eventId` to `createdThreadIds`, ensures `room.createThread(...)`, selects `eventId` (unless user already selected another thread before resolve). If `rootEvent.status !== null`, tracks `pendingRootId` until synced `status === null` arrives so `ThreadView` never duplicates pending echo. |
| Thread arrives / updates    | Any `ThreadsLayout` state → `ThreadEvent.New/Update/NewReply`, `RoomEvent.Timeline/Receipt/UnreadNotifications/Redaction`, `MatrixEventEvent.Decrypted` | Rail re-sorts descending by latest ts and refreshes preview/count/unread marker; `selectedThreadId` remains pinned.                                                                                                                                                                                  |
| Narrow resize               | `narrow=false` ↔ `< 720px`                                                                                                                              | Crossing `< 720px` sets `narrow=true, narrowPane="main"` (keeps active thread/composer). Back sets `narrowPane="list"`; row / "New thread" sets `"main"`. Crossing `>= 720px` restores both panes.                                                                                                   |

## Implementing surfaces

### 1. Settings, utilities & hook (`apps/web/src/`)

- **`settings/enums/RoomViewMode.ts`** (new): `enum RoomViewMode { Threads = "threads", Timeline = "timeline" }`.
- **`settings/Settings.tsx`** (edit): Add `"feature_threads_layout": IFeature` (`default: true`, `LabGroup.Messaging`, `LEVELS_DEVICE_ONLY_SETTINGS_WITH_CONFIG_PRIORITISED`, `supportedLevelsAreOrdered: true`) and `"RoomView.mode": IBaseSetting<RoomViewMode | null>` (`[SettingLevel.ROOM_DEVICE]`, `default: null`).
- **`utils/roomThreadsLayout.ts`** + `.test.ts` (new): `isThreadsLayoutFeatureEnabled`, `getEffectiveRoomViewMode(roomId)`, `setRoomViewMode(roomId, mode)`, `isRoomEligibleForThreadsLayout(room)`, `isChatMainSplitContentType(type)`.
- **`hooks/room/useRoomViewMode.ts`** + `.test.ts` (new): Watches `feature_threads_layout` (`null`) and `RoomView.mode` (`roomId`), re-syncing state on `roomId` changes; returns `{ featureEnabled, mode, setMode }`.

### 2. Shared-components MVVM views (`packages/shared-components/src/threads/`)

- **`RoomModeSwitchView/`** (new: `.tsx`, `.module.css`, `.test.tsx`, `.stories.tsx`, `index.ts`): Dumb segmented switch `{ mode: "threads" | "timeline"; onChange: (mode: "threads" | "timeline") => void }`, `role="group"`, `aria-pressed` buttons, Compound tokens.
- **`RoomThreadsLayoutView/`** (new: `.tsx`, `.module.css`, `.test.tsx`, `.stories.tsx`, `index.ts`):
    - Exports `RoomThreadsLayoutPane`, `RoomThreadListItem`, `RoomThreadsLayoutSnapshot`, `RoomThreadsLayoutActions`, `RoomThreadsLayoutViewModel`, `ROOM_THREADS_NARROW_BREAKPOINT = 720`, `RoomThreadsLayoutView`.
    - Uses `useViewModel(vm)` + guarded `ResizeObserver` calling `vm.setNarrow(width < 720)`.
    - Left rail: full-width Compound `Button` ("New thread", `disabled={!s.canStartThread}`), scrollable rows (`aria-current="true"`, `data-unread`, avatar, root/latest preview, reply count, time, `decoration`), loading & empty states.
    - Main area: narrow-mode header bar with Back button (`ChevronLeftIcon`), then `renderThread(s.selectedThreadId)` or new-thread stage (heading, empty-room or standard hint, `renderNewThreadComposer()`).
- **`packages/shared-components/src/index.ts`** (edit): Export both views and contracts.

### 3. Application ViewModel, room integration & thread-expand removal (`apps/web/src/`)

- **`viewmodels/threads/RoomThreadsLayoutViewModel.tsx`** + `.test.tsx` (new):
    - Extends `BaseViewModel<RoomThreadsLayoutSnapshot, { client: MatrixClient; room: Room }>` implementing `RoomThreadsLayoutViewModel`.
    - Tracks room/client listeners (`ThreadEvent.New/Update/NewReply`, `RoomEvent.Timeline/Receipt/UnreadNotifications/Redaction/LocalEchoUpdated/MyMembership`, `MatrixEventEvent.Decrypted`) and `dis.register` (`Action.ShowThread`) via `this.disposables`.
    - Arrow actions `selectThread`, `startNewThread`, `showList`, `setNarrow`; host helpers `onNewThreadRootSent(eventId)` and `getSelectedThread()`.
    - Builds rows with `MessagePreviewStore`, `MemberAvatar`, `humanizeTime`, `evaluateThreadUnread`, `threadDecorationProps`, `NotificationDecoration`.
- **`components/structures/RoomThreadsLayoutPane.tsx`** + `.test.tsx` (new): Creates/disposes `RoomThreadsLayoutViewModel` via `useCreateAutoDisposedViewModel`; mounts `ThreadView` (`fullWindow`, `key={threadId}`) for selected thread and `<div className="mx_RoomThreadsLayout_newComposer"><MessageComposer ... onMessageSent={vm.onNewThreadRootSent} /></div>` for new-thread mode.
- **`contexts/RoomContext.ts`** (edit): Remove `MainSplitContentType.Thread`; add `MainSplitContentType.ThreadsLayout`.
- **`components/views/rooms/MessageComposer.tsx`** & **`SendMessageComposer.tsx`** (edit): Optional `placeholder?: string` and `onMessageSent?: (eventId: string) => void` wired on both classic and WYSIWYG send paths.
- **`components/views/rooms/RoomHeader/RoomHeader.tsx`** (edit): Render `RoomModeSwitchView` when eligible; hide right-panel `Threads` `IconButton` when `mainSplitContentType === MainSplitContentType.ThreadsLayout`.
- **`components/structures/RoomView.tsx`** & **`.test.tsx`** (edit):
    - Remove all `fullPageThread*` state, refs, methods (`getFullPageThreadCardSnapshot`, `showFullPageThread`, `onFullPageThreadClose`, `onFullPageThreadBackToRoom`), `case MainSplitContentType.Thread`, and their unit tests.
    - Watch `feature_threads_layout` + room-scoped `RoomView.mode` (unwatching prior room ref on room change); return `MainSplitContentType.ThreadsLayout` in `getMainSplitContentType`; use `isChatMainSplitContentType` (`Timeline | ThreadsLayout`) for non-immersive checks; suppress `RightPanel` when its active card is `ThreadPanel`/`ThreadView` in `ThreadsLayout`; render `RoomThreadsLayoutPane`.
- **`components/structures/ThreadView.tsx`** & **`.test.tsx`** (edit):
    - Remove `fullPage` prop, `ExpandIcon`/`CollapseIcon` button, `onToggleFullPage`, `pendingFocus`, `prepareFocusHandoff`, `scrollAnchor`/`getScrollAnchor`, `threadScrollAnchors` & `getFullPageThreadCard` imports, and full-page unit tests.
    - Keep `fullWindow` and `onTimelineScroll` (`ownMessagesVm?.onTimelineScrolled()`).
- **`components/structures/MatrixChat.tsx`** & **`.test.tsx`** (edit):
    - Remove `fullPageThreadPath` imports, `currentFullPageThreadPath`, `#/room/<room>/thread/<rootId>` parsing/formatting, and full-page URL tests.
    - In `case Action.ShowThread:`, skip `RightPanelStore` push when the active room is currently in `ThreadsLayout`.
- **`stores/RoomViewStore.tsx`** & **`.test.ts`** and **`dispatcher/payloads/ViewRoomPayload.ts`** (edit): Remove `fullPageThreadId`, `getFullPageThreadId()`, `full_page_thread_id`, and their unit tests.
- **Delete obsolete files:**
    - `apps/web/src/utils/fullPageThread.ts` & `.test.ts`
    - `apps/web/src/utils/fullPageThreadPath.ts` & `.test.ts`
    - `apps/web/src/utils/threadScrollAnchors.ts` & `.test.ts`
    - `apps/web/playwright/e2e/threads/full-page-thread.spec.ts`
- **Styles:**
    - New `apps/web/res/css/structures/_RoomThreadsLayoutPane.pcss` (imported in `_components.pcss`) styling `.mx_MainSplit_threadsLayout` and `.mx_RoomThreadsLayout_newComposer` (`line-height: 1.5; min-height: 9em; max-height: 45vh; margin: 0; overflow-y: auto` on `.mx_BasicMessageComposer_input` and WYSIWYG editor; `align-items: flex-end` on `.mx_MessageComposer_row`).
    - Remove `.mx_MainSplit_thread .mx_ThreadView` and `.mx_RoomView_threadError` from `apps/web/res/css/structures/_RoomView.pcss`.
    - Minor `flex-shrink: 0` tweak in `_RoomHeader.pcss`.
- **i18n:** Add `labs.threads_layout*` and `threads_layout.*` keys in `apps/web/src/i18n/strings/en_EN.json` and `packages/shared-components/src/i18n/strings/en_EN.json`; remove `threads.expand_thread`, `threads.collapse_thread`, `threads.full_page_load_error`, `threads.back_to_room` from `apps/web/src/i18n/strings/en_EN.json`; run `pnpm i18n`.

## Criterion to test and evidence map

| Criterion / Decision | Test / evidence exercising real code                                                                                                                                                                                                                                                                                                                                                                   |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| AC1, D1              | `SettingsStore.test.ts` (default `true`, `config.json` `false` override); `RoomView.test.tsx` (unswitched room → `ThreadsLayout`); `threads-layout.spec.ts` (omits `feature_threads_layout` from `config.json`, opens in Threads mode).                                                                                                                                                                |
| AC2, D2, D3          | `roomThreadsLayout.test.ts`, `useRoomViewMode.test.ts` (`ROOM_DEVICE` only, zero account-data calls); `RoomHeader.test.tsx` (switch + `aria-pressed`); `RoomView.test.tsx` (per-room isolation); `threads-layout.spec.ts` (switch → reload persists, other room stays Threads).                                                                                                                        |
| AC3, D2              | `roomThreadsLayout.test.ts`, `RoomView.test.tsx`, `threads-layout.spec.ts` (flag off → Timeline for all rooms, `localStorage` preserved; flag on → saved modes restored).                                                                                                                                                                                                                              |
| AC4, D4              | `RoomThreadsLayoutView.test.tsx` (empty state + empty-room hint + "New thread"); `RoomThreadsLayoutViewModel.test.tsx` (`selectedThreadId === null`); `threads-layout.spec.ts` (empty room composer + hint).                                                                                                                                                                                           |
| AC5, D5              | `threads-layout.spec.ts` (`boundingBox().height` ≥ `6 * lineHeight` / ≥110px when empty, grows after 8+ `Shift+Enter` lines).                                                                                                                                                                                                                                                                          |
| AC6, D5, D6          | `SendMessageComposer.test.tsx`, `MessageComposer.test.tsx` (`onMessageSent(event_id)`); `RoomThreadsLayoutViewModel.test.tsx` (creates/opens thread at index 0, pending→synced echo reconciliation); `threads-layout.spec.ts` (send root → opens & listed at top → reply updates rail & visible in Timeline).                                                                                          |
| AC7, D7              | `RoomThreadsLayoutViewModel.test.tsx` (latest-ts desc sort, live update reorder, unread `NotificationDecoration` + clear on receipt); `RoomThreadsLayoutView.test.tsx` (`aria-current="true"`, row select); `threads-layout.spec.ts` (bot reply reorders + unread badge → open & reply clears badge).                                                                                                  |
| AC8, D3, D8          | `RoomHeader.test.tsx` (Threads icon hidden in `ThreadsLayout`); `RoomThreadsLayoutPane.test.tsx` (`fullWindow` `ThreadView`); `RoomView.test.tsx` (suppresses `ThreadPanel`/`ThreadView` right-panel cards, allows `RoomSummary`); `threads-layout.spec.ts` (no Threads icon or Expand button in Threads mode).                                                                                        |
| AC9                  | Existing `RoomView.test.tsx` & `RoomHeader.test.tsx` Timeline suites/snapshots intact; `threads-layout.spec.ts` (Timeline mode shows timeline, composer, Threads icon, right-panel thread).                                                                                                                                                                                                            |
| AC10, D8             | `RoomThreadsLayoutView.test.tsx`, `RoomThreadsLayoutViewModel.test.tsx` (narrow toggle, Back button, selection preserved); `threads-layout.spec.ts` (`600x800` Back → list → thread → `1280x800` side-by-side).                                                                                                                                                                                        |
| AC11                 | `RoomView.test.tsx` (Call/MaximisedWidget/Search/Peek/`forceTimeline` precedence, non-immersive); `RoomThreadsLayoutViewModel.test.tsx` (`Action.ShowThread`, `canStartThread=false` read-only/tombstone).                                                                                                                                                                                             |
| AC12                 | `lint:types`, `pnpm lint`, `pnpm i18n` clean diff, `shared-components` + `apps/web` unit tests, Storybook tests, `pnpm coverage:diff` (`>= 80%`).                                                                                                                                                                                                                                                      |
| AC13, D9             | `ThreadView.test.tsx` (asserts no Expand/Collapse button in right-panel or `fullWindow` mode, `ownMessagesVm` still works); `RoomViewStore.test.ts`, `MatrixChat.test.tsx`, `RoomView.test.tsx` pass after removal; `git grep` zero-match check on removed symbols across `apps/ packages/ modules/`; `threads-layout.spec.ts` asserts right-panel `ThreadView` in Timeline mode has no Expand button. |

## Tasks

### T1 — Room Threads Layout end to end & remove thread expand (wave 1)

Single coherent vertical slice delivering Threads layout (settings, MVVM views, ViewModel, room/header/composer/MatrixChat integration, styles, i18n, unit tests, Storybook stories, E2E spec) and cleanly removing the superseded thread expand (`full-page-thread`) feature. _(No split needed: both touch `RoomContext`, `RoomView`, `ThreadView`, `MatrixChat`, and `i18n` together; doing them in one pass avoids intermediate churn.)_

**Owned files:**

- `packages/shared-components/src/threads/{RoomModeSwitchView,RoomThreadsLayoutView}/*` (new), `packages/shared-components/src/index.ts`, `packages/shared-components/src/i18n/strings/en_EN.json`
- `apps/web/src/settings/enums/RoomViewMode.ts` (new), `apps/web/src/settings/Settings.tsx`, `apps/web/src/settings/SettingsStore.test.ts`
- `apps/web/src/utils/roomThreadsLayout.ts` + `.test.ts` (new), `apps/web/src/hooks/room/useRoomViewMode.ts` + `.test.ts` (new)
- `apps/web/src/contexts/RoomContext.ts`, `apps/web/src/dispatcher/payloads/ViewRoomPayload.ts`, `apps/web/src/stores/RoomViewStore.tsx` + `.test.ts`
- `apps/web/src/viewmodels/threads/RoomThreadsLayoutViewModel.tsx` + `.test.tsx` (new)
- `apps/web/src/components/structures/RoomThreadsLayoutPane.tsx` + `.test.tsx` (new), `RoomView.tsx` + `.test.tsx`, `ThreadView.tsx` + `.test.tsx`, `MatrixChat.tsx` + `.test.tsx`
- `apps/web/src/components/views/rooms/RoomHeader/RoomHeader.tsx` + `.test.tsx`, `MessageComposer.tsx` + `.test.tsx`, `SendMessageComposer.tsx` + `.test.tsx`
- `apps/web/res/css/structures/_RoomThreadsLayoutPane.pcss` (new), `_RoomView.pcss`, `_components.pcss`, `views/rooms/_RoomHeader.pcss`
- `apps/web/src/i18n/strings/en_EN.json`
- Delete: `apps/web/src/utils/{fullPageThread,fullPageThreadPath,threadScrollAnchors}.{ts,test.ts}`, `apps/web/playwright/e2e/threads/full-page-thread.spec.ts`
- `packages/playwright-common/src/index.ts`, `apps/web/playwright/e2e/threads/threads-layout.spec.ts` (new)

## Verification commands

Run from `/home/sinkerine/.paseo/worktrees/0w88rorz/tall-anaconda` (serialized under the worktree build lock):

```sh
# 1. i18n generation & idempotency
pnpm i18n
git diff --exit-code -- apps/web/src/i18n/strings/en_EN.json packages/shared-components/src/i18n/strings/en_EN.json  # on a 2nd pnpm i18n run

# 2. Clean cutover check (zero remaining thread-expand references in code)
! git grep -n -E 'fullPageThread|full_page_thread|threadScrollAnchors|MainSplitContentType\.Thread\b|expand_thread|collapse_thread|full_page_load_error|back_to_room|mx_MainSplit_thread|mx_RoomView_threadError' -- apps/ packages/ modules/

# 3. Targeted unit tests (per AGENTS.md table)
(cd packages/shared-components && pnpm test:unit -- src/threads/RoomModeSwitchView/RoomModeSwitchView.test.tsx src/threads/RoomThreadsLayoutView/RoomThreadsLayoutView.test.tsx)
pnpm vitest run \
  apps/web/src/settings/SettingsStore.test.ts \
  apps/web/src/utils/roomThreadsLayout.test.ts \
  apps/web/src/hooks/room/useRoomViewMode.test.ts \
  apps/web/src/viewmodels/threads/RoomThreadsLayoutViewModel.test.tsx \
  apps/web/src/components/structures/RoomThreadsLayoutPane.test.tsx \
  apps/web/src/components/structures/RoomView.test.tsx \
  apps/web/src/components/structures/ThreadView.test.tsx \
  apps/web/src/components/structures/MatrixChat.test.tsx \
  apps/web/src/stores/RoomViewStore.test.ts \
  apps/web/src/components/views/rooms/RoomHeader/RoomHeader.test.tsx \
  apps/web/src/components/views/rooms/MessageComposer.test.tsx \
  apps/web/src/components/views/rooms/SendMessageComposer.test.tsx

# 4. Typecheck, full lint, Storybook tests
pnpm -r --workspace-concurrency=1 lint:types
pnpm lint
(cd packages/shared-components && pnpm test:storybook)

# 5. Fresh diff coverage (>= 80% required)
rm -rf apps/web/coverage packages/shared-components/coverage coverage
(cd packages/shared-components && pnpm test:unit --coverage)
(cd apps/web && pnpm test:unit --coverage)
pnpm coverage:diff

# 6. Isolated Playwright E2E (qex-e2e web-chrome; omit extra `--` before spec path)
lsof -ti:8080 || true
agent-job run --e2e web-chrome --cwd "$PWD" -- \
  pnpm --dir apps/web test:playwright playwright/e2e/threads/threads-layout.spec.ts \
    --project=Chrome --workers=1 --output="$SCRATCH/playwright/test-results"
```

_(If `@screenshot` baselines are added, generate Linux baselines exclusively via `pnpm --dir apps/web test:playwright:screenshots playwright/e2e/threads/threads-layout.spec.ts` and visually inspect every `.png` diff.)_

## Environment, setup and teardown

- **Dependencies:** Install locally in this worktree (`pnpm install --frozen-lockfile`); keep `/home/sinkerine/dev/element-web` read-only.
- **Scratch directory (adapted from `AGENTS.md` for `threads-layout`):**
    ```sh
    SCRATCH="${XDG_CACHE_HOME:-$HOME/.cache}/dev-scratch/element-web/threads-layout"
    mkdir -p "$SCRATCH/playwright" "$SCRATCH/nx-cache" "$SCRATCH/e2e-reports"
    export NX_CACHE_DIRECTORY="$SCRATCH/nx-cache"
    ```
- **Pre-E2E checks:** Container runtime running (Synapse testcontainers), port `8080` free (`lsof -ti:8080`), workspace packages built (`pnpm --filter @element-hq/web-shared-components build && pnpm --filter @element-hq/playwright-common build`).
- **Teardown:** Copy evidence to the run dir before cleaning only this run's scratch dir (after verifying no active process uses it):
    ```sh
    RUN="/home/sinkerine/dev/element-web/.git/worktrees/tall-anaconda/e2e-feature/threads-layout"
    mkdir -p "$RUN/evidence"
    cp -a "$SCRATCH/playwright" "$SCRATCH/e2e-reports" "$RUN/evidence/"
    rm -rf "$SCRATCH"
    ```

## E2E journey

Reuses `qex-e2e web-chrome` from `AGENTS.md` (`cpu: 4`, `mem: 16GiB`, `timeout: 60m`, Chrome, `--workers=1`, isolated Synapse testcontainer).

Spec: `apps/web/playwright/e2e/threads/threads-layout.spec.ts` with `config: { force_verification: false, features: { feature_release_announcement: false } }` (omitting `feature_threads_layout` to test real `default: true`).

1. **Default Threads mode & empty room:** Open Room A (Tom + Alice). Verify `Threads` switch active (`aria-pressed="true"`), right-panel `Threads` button absent, rail empty state + "New thread" button, and empty-room hint + new-thread composer.
2. **Composer height & growth:** Assert empty input height `>= 6 * lineHeight` (≥110px); enter 8 lines via `Shift+Enter` and assert height increases.
3. **Send new thread → opens & listed at top:** Send `"Thread One root"`. Verify `ThreadView` opens with no Expand/Collapse button and `"Thread One root"` is first in the rail. Reply `"First reply"` inside the thread and verify rail count/preview update.
4. **Incoming reply, ordering & unread marker:** Click "New thread", send `"Thread Two root"`. Bot Alice replies `"Alice reply on one"` to Thread One. Verify Thread One moves to top with unread marker; click it (`aria-current="true"`), verify unread clears, and send `"Tom follow-up"`.
5. **Switch to Timeline & reload persistence (no Expand button):** Click `Timeline`; verify room timeline shows both roots + thread summaries, right-panel `Threads` button is visible, and opening a thread in the right panel shows `ThreadView` with **no** "Expand thread" button. Reload page: Room A remains Timeline; new Room B opens in Threads mode. Switch Room A back to `Threads` and reload: Room A stays Threads.
6. **Narrow viewport:** Resize to `600x800`; verify single pane + "Back to threads" → list → select Thread One → resize to `1280x800` restores side-by-side.
7. **Labs flag off → Timeline & preserved choices:** Switch Room B to Timeline, disable `feature_threads_layout` (`SettingLevel.DEVICE`): both rooms render Timeline with no switch. Re-enable flag: Room A returns to Threads and Room B returns to Timeline.

## Approval

- **Status:** Approved by the user on `2026-12-14T22:38:33-08:00 PST`.
- **Plan revision:** `v2` (revision history: v1 cancelled by user with instruction `"remove the thread expand feature"`; v2 added D9 and AC13 cleanly removing `full-page-thread`).
- **Question asked (`ask_user`):** `"Do you approve docs/features/threads-layout-plan.md (Draft v2) for implementation handoff?"`
- **User's explicit answer:** `"Approve plan (v2)"`.
