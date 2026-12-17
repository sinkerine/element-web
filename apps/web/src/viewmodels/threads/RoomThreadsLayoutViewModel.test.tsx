/*
Copyright 2026 sinkerine

SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE in the repository root for full details.
*/

// @vitest-environment happy-dom

import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
    ContentHelpers,
    EventStatus,
    EventType,
    M_BEACON_INFO,
    MsgType,
    Room,
    RoomEvent,
    ThreadEvent,
} from "matrix-js-sdk/src/matrix";
import { mkEvent, mkMessage, stubClient } from "test-utils";
import { mkThread } from "test-utils/threads";
import { render, waitFor } from "test-utils-rtl";

import {
    ROOM_THREADS_RAIL_DEFAULT_WIDTH,
    ROOM_THREADS_RAIL_MAX_WIDTH,
    ROOM_THREADS_RAIL_MIN_WIDTH,
} from "@element-hq/web-shared-components";

import { RoomThreadsLayoutViewModel } from "./RoomThreadsLayoutViewModel";
import { Action } from "../../dispatcher/actions";
import dis from "../../dispatcher/dispatcher";
import { type ShowThreadPayload } from "../../dispatcher/payloads/ShowThreadPayload";
import { NotificationLevel } from "../../stores/notifications/NotificationLevel";
import * as unread from "../../components/views/spaces/threads-activity-centre/useUnreadThreadRooms";
import { SettingLevel } from "../../settings/SettingLevel";
import SettingsStore from "../../settings/SettingsStore";
import ResizeNotifier from "../../utils/ResizeNotifier";

describe("RoomThreadsLayoutViewModel", () => {
    let vm: RoomThreadsLayoutViewModel;
    afterEach(async () => {
        vm?.dispose();
        await SettingsStore.setValue("RoomView.threadsRailWidth", null, SettingLevel.DEVICE, null);
        vi.restoreAllMocks();
    });

    function setup(): { room: Room; client: ReturnType<typeof stubClient> } {
        const client = stubClient();
        vi.spyOn(client, "supportsThreads").mockReturnValue(true);
        const room = new Room("!room:test", client, client.getSafeUserId());
        vi.spyOn(room, "createThreadsTimelineSets").mockResolvedValue(null);
        vi.spyOn(room, "fetchRoomThreads").mockResolvedValue();
        vi.spyOn(room, "maySendMessage").mockReturnValue(true);
        vm = new RoomThreadsLayoutViewModel({ room, client });
        return { room, client };
    }

    it("keeps loaded rows when fetching fails and disables New thread in a tombstoned room", async () => {
        const { room, client } = setup();
        vi.mocked(room.fetchRoomThreads).mockRejectedValueOnce(new Error("Offline"));
        mkThread({ room, client, authorId: client.getSafeUserId(), participantUserIds: ["@alice:test"] });
        room.currentState.setStateEvents([
            mkEvent({
                event: true,
                room: room.roomId,
                user: client.getSafeUserId(),
                type: EventType.RoomTombstone,
                skey: "",
                content: { replacement_room: "!new:test" },
            }),
        ]);
        await waitFor(() => expect(vm.getSnapshot()).toMatchObject({ loading: false, canStartThread: false }));
        expect(vm.getSnapshot().rows).toHaveLength(1);
    });

    it("starts with a composer and keeps selection when switching panes", async () => {
        const { room, client } = setup();
        await waitFor(() =>
            expect(vm.getSnapshot()).toMatchObject({ loading: false, rows: [], selectedThreadId: null }),
        );
        const { rootEvent, events } = mkThread({
            room,
            client,
            authorId: client.getSafeUserId(),
            participantUserIds: ["@alice:test"],
        });
        dis.dispatch<ShowThreadPayload>(
            { action: Action.ShowThread, rootEvent, initialEvent: events[1], scrollIntoView: true },
            true,
        );
        expect(vm.getSelectedThread().jump?.initialEvent).toBe(events[1]);
        vm.setNarrow(true);
        expect(vm.getSnapshot()).toMatchObject({ narrow: true, narrowPane: "main" });
        vm.showList();
        expect(vm.getSnapshot()).toMatchObject({ selectedThreadId: rootEvent.getId(), narrowPane: "list" });
        vm.setNarrow(false);
        expect(vm.getSnapshot()).toMatchObject({ selectedThreadId: rootEvent.getId(), narrow: false });
        vm.startNewThread();
        expect(vm.getSnapshot().selectedThreadId).toBeNull();
    });

    it("opens a pending root, inserts its synced echo once and does not steal a later selection", () => {
        const { room, client } = setup();
        const old = mkThread({
            room,
            client,
            authorId: client.getSafeUserId(),
            participantUserIds: ["@alice:test"],
            ts: 10,
        });
        const root = mkMessage({
            event: true,
            room: room.roomId,
            user: client.getSafeUserId(),
            msg: "New root",
            ts: 100,
        });
        const id = root.getId()!;
        const lookup = vi.spyOn(room, "getPendingEvent").mockReturnValue(root);
        root.setStatus(EventStatus.SENT);
        vm.onNewThreadRootSent(id);
        expect(vm.getSnapshot().selectedThreadId).toBe(id);
        expect(vm.getSnapshot().rows[0]).toMatchObject({ id, root: "New root", replyCount: 0 });
        const thread = vm.getSelectedThread().thread!;
        expect(thread.events).not.toContain(root);
        vm.selectThread(old.thread.id);
        root.setStatus(null);
        lookup.mockReturnValue(null);
        room.emit(RoomEvent.LocalEchoUpdated, root, room, id, EventStatus.SENT);
        room.emit(RoomEvent.LocalEchoUpdated, root, room, id, EventStatus.SENT);
        expect(thread.events.filter((event) => event.getId() === id)).toHaveLength(1);
        expect(vm.getSnapshot().selectedThreadId).toBe(old.thread.id);
    });

    it("ignores a Timeline upload that completes after switching to Threads", () => {
        const { room, client } = setup();
        const event = mkEvent({
            event: true,
            room: room.roomId,
            user: client.getSafeUserId(),
            type: EventType.RoomMessage,
            content: { msgtype: MsgType.File, body: "notes.txt", url: "mxc://example.org/file" },
        });
        event.setStatus(EventStatus.SENT);
        room.emit(RoomEvent.LocalEchoUpdated, event, room);
        expect(vm.getSnapshot()).toMatchObject({ selectedThreadId: null, rows: [] });
    });

    it("registers a confirmed root without leaving the narrow rail", () => {
        const { room, client } = setup();
        const root = mkMessage({ event: true, room: room.roomId, user: client.getSafeUserId() });
        vm.setNarrow(true);
        vm.showList();
        vm.onNewThreadRootSent(root.getId()!);
        room.emit(RoomEvent.Timeline, root, room, false, false, { liveEvent: true, timeline: room.getLiveTimeline() });
        expect(vm.getSnapshot()).toMatchObject({ selectedThreadId: null, narrowPane: "list" });
        expect(vm.getSnapshot().rows[0]?.id).toBe(root.getId());
    });

    it("does not open a confirmed root after leaving and returning to a new composer", () => {
        const { room, client } = setup();
        const root = mkMessage({ event: true, room: room.roomId, user: client.getSafeUserId() });
        const confirmSend = vm.onNewThreadRootSent;
        vm.setNarrow(true);
        vm.showList();
        vm.startNewThread();
        confirmSend(root.getId()!);
        room.emit(RoomEvent.Timeline, root, room, false, false, { liveEvent: true, timeline: room.getLiveTimeline() });
        expect(vm.getSnapshot()).toMatchObject({ selectedThreadId: null, narrowPane: "main" });
        expect(vm.getSnapshot().rows[0]?.id).toBe(root.getId());
    });

    it.each([true, false])("registers confirmed live location state (sync first: %s)", (syncFirst) => {
        const { room, client } = setup();
        const userId = client.getSafeUserId();
        const event = mkEvent({
            event: true,
            room: room.roomId,
            user: userId,
            type: M_BEACON_INFO.name,
            skey: userId,
            content: ContentHelpers.makeBeaconInfoContent(60_000, true),
        });
        if (syncFirst) room.currentState.setStateEvents([event]);
        vm.onNewThreadRootSent(event.getId()!);
        if (!syncFirst) room.currentState.setStateEvents([event]);
        expect(vm.getSnapshot().selectedThreadId).toBe(event.getId());
        expect(vm.getSnapshot().rows[0]?.id).toBe(event.getId());
    });

    it("ignores ShowThread actions for other rooms", () => {
        const { client } = setup();
        const rootEvent = mkMessage({ event: true, room: "!other:test", user: client.getSafeUserId() });
        dis.dispatch<ShowThreadPayload>({ action: Action.ShowThread, rootEvent }, true);
        expect(vm.getSnapshot().selectedThreadId).toBeNull();
        expect(vm.getSnapshot().rows).toEqual([]);
    });

    it("reorders on activity, refreshes unread on receipt, and reacts to posting permissions", async () => {
        const { room, client } = setup();
        const threadAt = (ts: number) =>
            mkThread({ room, client, authorId: client.getSafeUserId(), participantUserIds: ["@alice:test"], ts })
                .thread;
        const first = threadAt(10);
        const second = threadAt(20);
        await waitFor(() => expect(vm.getSnapshot().rows.map((row) => row.id)).toEqual([second.id, first.id]));
        vi.spyOn(unread, "evaluateThreadUnread").mockImplementation((_client, _room, thread) =>
            thread === first
                ? {
                      notificationLevel: NotificationLevel.Activity,
                      notificationCount: 0,
                      hasServerNotifs: false,
                      isRelevantToMe: true,
                  }
                : null,
        );
        const latest = mkMessage({ event: true, room: room.roomId, user: "@alice:test", msg: "Latest", ts: 100 });
        vi.spyOn(unread, "getThreadLatestEvent").mockImplementation((thread) =>
            thread === first ? latest : thread.events.at(-1),
        );
        room.emit(ThreadEvent.Update, first);
        expect(vm.getSnapshot().rows[0]).toMatchObject({ id: first.id, latest: "Latest", unread: true });
        const decoration = render(<>{vm.getSnapshot().rows[0].decoration}</>);
        expect(decoration.container).not.toBeEmptyDOMElement();
        vi.mocked(unread.evaluateThreadUnread).mockReturnValue(null);
        room.emit(RoomEvent.Receipt, latest, room);
        expect(vm.getSnapshot().rows[0]).toMatchObject({ unread: false, decoration: null });
        vi.mocked(room.maySendMessage).mockReturnValue(false);
        room.emit(RoomEvent.MyMembership, room, room.getMyMembership());
        expect(vm.getSnapshot().canStartThread).toBe(false);
    });

    it("restores, clamps, persists on device, and notifies on rail width changes", async () => {
        const resizeNotifier = new ResizeNotifier();
        const notifySpy = vi.spyOn(resizeNotifier, "notifyLeftHandleResized");
        const client = stubClient();
        vi.spyOn(client, "supportsThreads").mockReturnValue(true);
        const room = new Room("!room:test", client, client.getSafeUserId());
        vi.spyOn(room, "createThreadsTimelineSets").mockResolvedValue(null);
        vi.spyOn(room, "fetchRoomThreads").mockResolvedValue();
        vi.spyOn(room, "maySendMessage").mockReturnValue(true);

        vm = new RoomThreadsLayoutViewModel({ room, client, resizeNotifier });
        expect(vm.getSnapshot().railWidth).toBe(ROOM_THREADS_RAIL_DEFAULT_WIDTH);

        vm.setRailWidth(410);
        expect(vm.getSnapshot().railWidth).toBe(410);
        expect(SettingsStore.getValue("RoomView.threadsRailWidth")).toBe(410);
        expect(notifySpy).toHaveBeenCalledTimes(1);

        // Recreating the view model restores the device-remembered width.
        vm.dispose();
        vm = new RoomThreadsLayoutViewModel({ room, client, resizeNotifier });
        expect(vm.getSnapshot().railWidth).toBe(410);

        // Clamps out-of-range inputs and stored values.
        vm.setRailWidth(9999);
        expect(vm.getSnapshot().railWidth).toBe(ROOM_THREADS_RAIL_MAX_WIDTH);
        expect(SettingsStore.getValue("RoomView.threadsRailWidth")).toBe(ROOM_THREADS_RAIL_MAX_WIDTH);

        await SettingsStore.setValue("RoomView.threadsRailWidth", null, SettingLevel.DEVICE, 50);
        expect(vm.getSnapshot().railWidth).toBe(ROOM_THREADS_RAIL_MIN_WIDTH);
    });
});
