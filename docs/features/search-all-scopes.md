# Search Default Across All Scopes & Empty-Input Threads

## Overview

Spotlight search (`Ctrl/Cmd+K` or the Room List **Search** button) now searches across all scopes by default whenever no explicit filter chip is selected:

- **Joined rooms, DMs, spaces, and active-space rooms** (filtered synchronously)
- **Messages** across all searchable rooms (via `useMessageSearch` / `Searching.ts`)
- **People** (shared-room members, homeserver user directory, and exact MXID profile lookup)
- **Public rooms** and **Public spaces** (fetched in a single `/publicRooms` request when the homeserver supports MSC3827 and split by `room_type === "m.space"`, with already-joined rooms deduplicated in unfiltered mode)

In unfiltered mode, discovery and message sections are capped at 4 rows (`UNFILTERED_SECTION_LIMIT = 4`) and provide a **See all** button to drill into the dedicated filter (`Filter.Messages`, `Filter.People`, `Filter.PublicRooms`, or `Filter.PublicSpaces`) with the query preserved. `Filter.Messages` supports **Load more** pagination via `searchPagination`.

## Empty-Input Threads

Opening Spotlight with an empty query and no filter displays a **Threads** section at the top of the dialog (above _Recently viewed_, _Recent searches_, and _Search for_) whenever visible joined rooms have loaded threads:

- Ordered **unread first**, then **read**, each sorted by **most recent reply timestamp descending**.
- Displays explicit `Unread (N)` and `Read · Recent replies` group dividers, room avatar, room name, relative timestamp, unread `NotificationDecoration`, thread-root context snippet (when distinct from the latest reply), and latest message preview.
- Initially capped at 5 rows with a **Show all (N)** / **Show less** toggle up to 20 rows.
- Activating a thread row closes Spotlight and opens the thread in its room via `Action.ViewRoom` + deferred `Action.ShowThread`.
- Zero remote requests are fired and no read receipts are mutated while viewing or navigating the list.

The redundant **Threads** icon button in the left `SpacePanel` rail has been removed; the `#/threads` route, `Alt+Shift+T` (`KeyBindingAction.ThreadsView`) shortcut, and per-room `RoomHeader` Threads panel remain intact.

## Web vs. Desktop Encrypted-Room Search & Outline Exclusion

- **Web:** Homeserver `/search` only indexes unencrypted rooms. When `EventIndexPeg.get() === null` and the user has at least one encrypted room, Spotlight displays a concise notice that encrypted rooms are not searched in the browser.
- **Desktop:** Continues to run combined server + local Seshat `EventIndexPeg` search.
- **Outline exclusion:** Both `RoomSearchView` (`TextualBodyFactory` with `highlightLink`) and Spotlight plain-text message/thread previews exclude `AnswerNavigationView` / message outline UI.
