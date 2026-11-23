/*
Copyright 2026 sinkerine

SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

import { useCallback, useEffect, useState } from "react";
import {
    ClientEvent,
    type MatrixEvent,
    MatrixEventEvent,
    type Room,
    RoomEvent,
    type Thread,
    ThreadEvent,
} from "matrix-js-sdk/src/matrix";
import { throttle } from "lodash";
import { humanizeTime, type NotificationDecorationData } from "@element-hq/web-shared-components";

import { MatrixClientPeg } from "../../MatrixClientPeg";
import { NotificationLevel } from "../../stores/notifications/NotificationLevel";
import { isRoomVisible } from "../../stores/room-list-v3/isRoomVisible";
import { getRoomNotifsState, RoomNotifState } from "../../RoomNotifs";
import { MessagePreviewStore } from "../../stores/message-preview/MessagePreviewStore";
import { getSenderName } from "../../stores/message-preview/previews/utils";
import {
    evaluateThreadUnread,
    getThreadLatestEvent,
    getThreadsViewList,
    type ThreadData,
    threadDecorationProps,
} from "../../components/views/spaces/threads-activity-centre/useUnreadThreadRooms";
import SettingsStore from "../../settings/SettingsStore";

export const EMPTY_THREADS_INITIAL_LIMIT = 5;
export const EMPTY_THREADS_MAX_LIMIT = 20;
const THREAD_REFRESH_THROTTLE_MS = 250;

export interface SpotlightThreadItem {
    thread: Thread;
    room: Room;
    latestEvent?: MatrixEvent;
    rootEvent?: MatrixEvent;
    unread: boolean;
    rootPreview: string;
    latestPreview: string;
    timeLabel: string;
    decoration: NotificationDecorationData | null;
}

export interface SpotlightThreadsState {
    threads: SpotlightThreadItem[];
    unreadCount: number;
}

function collectSpotlightThreads(): SpotlightThreadsState {
    const cli = MatrixClientPeg.safeGet();
    const dynamicPredecessors = SettingsStore.getValue("feature_dynamic_room_predecessors");
    const visibleRooms = cli.getVisibleRooms(dynamicPredecessors).filter(isRoomVisible);

    const threadDataList: ThreadData[] = [];
    const unreadIds = new Set<string>();

    for (const room of visibleRooms) {
        const muted = getRoomNotifsState(cli, room.roomId) === RoomNotifState.Mute;
        for (const thread of room.getThreads()) {
            const unreadInfo = evaluateThreadUnread(cli, room, thread);
            if (unreadInfo) {
                unreadIds.add(thread.id);
            }
            threadDataList.push({
                thread,
                room,
                notificationLevel: unreadInfo?.notificationLevel ?? NotificationLevel.None,
                notificationCount: unreadInfo?.notificationCount ?? 0,
                muted,
            });
        }
    }

    const sorted = getThreadsViewList(threadDataList, unreadIds);
    // Deterministic tie-break by thread.id when two threads share the same latest timestamp & unread rank
    sorted.sort((a, b) => {
        const aUnread = unreadIds.has(a.thread.id) ? 0 : 1;
        const bUnread = unreadIds.has(b.thread.id) ? 0 : 1;
        if (aUnread !== bUnread) return aUnread - bUnread;
        const aTs = getThreadLatestEvent(a.thread)?.getTs() ?? 0;
        const bTs = getThreadLatestEvent(b.thread)?.getTs() ?? 0;
        if (aTs !== bTs) return bTs - aTs;
        return a.thread.id.localeCompare(b.thread.id);
    });

    const limited = sorted.slice(0, EMPTY_THREADS_MAX_LIMIT);
    const items: SpotlightThreadItem[] = limited.map((data) => {
        const latestEvent = getThreadLatestEvent(data.thread);
        const rootEvent = data.thread.rootEvent;
        const unread = unreadIds.has(data.thread.id);

        const rawRootPreview = rootEvent ? MessagePreviewStore.instance.generatePreviewForEvent(rootEvent) : "";
        const isDistinctRoot = Boolean(rootEvent && latestEvent && rootEvent.getId() !== latestEvent.getId());
        const rootPreview = isDistinctRoot ? rawRootPreview : "";

        const rawLatestPreview = latestEvent ? MessagePreviewStore.instance.generatePreviewForEvent(latestEvent) : "";
        const latestPreview = latestEvent ? `${getSenderName(latestEvent)}: ${rawLatestPreview}` : "";
        const timeLabel = latestEvent ? humanizeTime(Math.min(latestEvent.getTs(), Date.now())) : "";

        return {
            thread: data.thread,
            room: data.room,
            latestEvent,
            rootEvent,
            unread,
            rootPreview,
            latestPreview,
            timeLabel,
            decoration: unread
                ? threadDecorationProps(data.notificationLevel, data.notificationCount, data.muted)
                : null,
        };
    });

    return {
        threads: items,
        unreadCount: items.filter((item) => item.unread).length,
    };
}

/**
 * Collects threads across visible joined rooms for Spotlight's empty-input Threads section,
 * ordered unread-first then read by most recent reply timestamp descending.
 */
export function useSpotlightThreads(enabled: boolean): SpotlightThreadsState {
    const cli = MatrixClientPeg.safeGet();
    const [state, setState] = useState<SpotlightThreadsState>(() =>
        enabled ? collectSpotlightThreads() : { threads: [], unreadCount: 0 },
    );

    const refresh = useCallback(() => {
        if (!enabled) return;
        setState(collectSpotlightThreads());
    }, [enabled]);

    useEffect(() => {
        if (!enabled) {
            setState({ threads: [], unreadCount: 0 });
            return;
        }
        setState(collectSpotlightThreads());

        const throttledRefresh = throttle(refresh, THREAD_REFRESH_THROTTLE_MS, { leading: true, trailing: true });
        cli.on(ClientEvent.Sync, throttledRefresh);
        cli.on(MatrixEventEvent.Decrypted, throttledRefresh);
        cli.on(RoomEvent.Receipt, throttledRefresh);
        // ThreadEvent is emitted on MatrixClient at runtime even though its TS overload omits it
        cli.on(ThreadEvent.Update as unknown as ClientEvent, throttledRefresh);
        cli.on(ThreadEvent.New as unknown as ClientEvent, throttledRefresh);

        return () => {
            throttledRefresh.cancel();
            cli.off(ClientEvent.Sync, throttledRefresh);
            cli.off(MatrixEventEvent.Decrypted, throttledRefresh);
            cli.off(RoomEvent.Receipt, throttledRefresh);
            cli.off(ThreadEvent.Update as unknown as ClientEvent, throttledRefresh);
            cli.off(ThreadEvent.New as unknown as ClientEvent, throttledRefresh);
        };
    }, [cli, enabled, refresh]);

    return state;
}
