/*
Copyright 2026 sinkerine

SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE in the repository root for full details.
*/

import React from "react";
import {
    BaseViewModel,
    clampRoomThreadsRailWidth,
    humanizeTime,
    NotificationDecoration,
    ROOM_THREADS_RAIL_DEFAULT_WIDTH,
    type RoomThreadsLayoutSnapshot,
    type RoomThreadsLayoutViewModel as Contract,
} from "@element-hq/web-shared-components";
import {
    EventType,
    M_BEACON_INFO,
    MatrixEventEvent,
    RoomEvent,
    RoomStateEvent,
    ThreadEvent,
    type MatrixClient,
    MatrixEvent,
    type Room,
    type Thread,
} from "matrix-js-sdk/src/matrix";
import { logger } from "matrix-js-sdk/src/logger";

import { type ActionPayload } from "../../dispatcher/payloads";
import { Action } from "../../dispatcher/actions";
import dis from "../../dispatcher/dispatcher";
import { type ShowThreadPayload } from "../../dispatcher/payloads/ShowThreadPayload";
import MemberAvatar from "../../components/views/avatars/MemberAvatar";
import {
    getThreadLatestEvent,
    evaluateThreadUnread,
    threadDecorationProps,
} from "../../components/views/spaces/threads-activity-centre/useUnreadThreadRooms";
import { MessagePreviewStore } from "../../stores/message-preview/MessagePreviewStore";
import { getRoomNotifsState, RoomNotifState } from "../../RoomNotifs";
import { SettingLevel } from "../../settings/SettingLevel";
import SettingsStore from "../../settings/SettingsStore";
import type ResizeNotifier from "../../utils/ResizeNotifier";

interface Props {
    client: MatrixClient;
    room: Room;
    resizeNotifier?: ResizeNotifier;
}

function readSavedRailWidth(): number {
    const stored = SettingsStore.getValue("RoomView.threadsRailWidth");
    return typeof stored === "number" ? clampRoomThreadsRailWidth(stored) : ROOM_THREADS_RAIL_DEFAULT_WIDTH;
}

/** Owns thread selection, root echo reconciliation and the room's live thread rail. */
export class RoomThreadsLayoutViewModel extends BaseViewModel<RoomThreadsLayoutSnapshot, Props> implements Contract {
    private readonly createdThreadIds = new Set<string>();
    private readonly pendingRootIds = new Set<string>();
    private readonly sentRootVisits = new Map<string, number>();
    private rootComposerVisit = 0;
    private confirmRoot = this.createRootConfirmation();
    private jump?: ShowThreadPayload;

    public constructor(props: Props) {
        super(props, {
            rows: [],
            loading: true,
            selectedThreadId: null,
            canStartThread: false,
            narrow: false,
            narrowPane: "main",
            railWidth: readSavedRailWidth(),
        });
        const { client, room } = props;
        const railWidthWatcherRef = SettingsStore.watchSetting(
            "RoomView.threadsRailWidth",
            null,
            this.onRailWidthSettingChanged,
        );
        this.disposables.track(() => SettingsStore.unwatchSetting(railWidthWatcherRef));
        this.disposables.trackListener(room, ThreadEvent.New, this.refresh);
        this.disposables.trackListener(room, ThreadEvent.Update, this.refresh);
        this.disposables.trackListener(room, ThreadEvent.NewReply, this.refresh);
        this.disposables.trackListener(room, RoomEvent.Timeline, this.onRoomEvent);
        this.disposables.trackListener(room, RoomEvent.Receipt, this.refresh);
        this.disposables.trackListener(room, RoomEvent.UnreadNotifications, this.refresh);
        this.disposables.trackListener(room, RoomEvent.Redaction, this.refresh);
        this.disposables.trackListener(room, RoomEvent.MyMembership, this.refresh);
        this.disposables.trackListener(room, RoomEvent.LocalEchoUpdated, this.onRoomEvent);
        this.disposables.trackListener(room.currentState, RoomStateEvent.Events, this.onRoomEvent);
        this.disposables.trackListener(client, MatrixEventEvent.Decrypted, this.onRoomEvent);
        const dispatcherRef = dis.register(this.onAction);
        this.disposables.track(() => dis.unregister(dispatcherRef));
        this.refresh();
        void this.loadThreads();
    }

    private async loadThreads(): Promise<void> {
        try {
            await this.props.room.createThreadsTimelineSets();
            if (!this.isDisposed) await this.props.room.fetchRoomThreads();
        } catch (error) {
            logger.warn("Couldn't load room threads", error);
        } finally {
            if (!this.isDisposed) {
                this.snapshot.merge({ loading: false });
                this.refresh();
            }
        }
    }

    private refresh = (): void => {
        const { client, room } = this.props;
        const selected = this.getSnapshot().selectedThreadId;
        const latestTs = (t: Thread): number =>
            Math.max(getThreadLatestEvent(t)?.getTs() ?? 0, t.rootEvent?.getTs() ?? 0);
        const muted = getRoomNotifsState(client, room.roomId) === RoomNotifState.Mute;
        const preview = (event: MatrixEvent): string => MessagePreviewStore.instance.generatePreviewForEvent(event);
        const rows = room
            .getThreads()
            .filter(
                (t) =>
                    t.rootEvent && (t.length || t.replyToEvent || this.createdThreadIds.has(t.id) || t.id === selected),
            )
            .sort((a, b) => latestTs(b) - latestTs(a))
            .map((thread) => {
                const root = thread.rootEvent!;
                const latest = getThreadLatestEvent(thread);
                const unread = evaluateThreadUnread(client, room, thread);
                const sender = root.getSender();
                return {
                    id: thread.id,
                    root: preview(root),
                    latest: latest && latest.getId() !== thread.id ? preview(latest) : "",
                    replyCount: thread.length,
                    time: humanizeTime(Math.min(latestTs(thread), Date.now())),
                    avatar: (
                        <MemberAvatar
                            member={sender ? room.getMember(sender) : null}
                            size="32px"
                            fallbackUserId={sender}
                            hideTitle
                        />
                    ),
                    decoration: unread ? (
                        <NotificationDecoration
                            {...threadDecorationProps(unread.notificationLevel, unread.notificationCount, muted)}
                        />
                    ) : null,
                    unread: !!unread,
                };
            });
        this.snapshot.merge({
            rows,
            canStartThread: room.maySendMessage() && !room.currentState.getStateEvents(EventType.RoomTombstone, ""),
        });
    };

    /** Show a thread from the rail. */
    public selectThread = (threadId: string): void => {
        this.leaveRootComposer();
        this.jump = undefined;
        this.snapshot.merge({ selectedThreadId: threadId, narrowPane: "main" });
        this.refresh();
    };

    /** Return to the root composer. */
    public startNewThread = (): void => {
        if (!this.getSnapshot().canStartThread) return;
        this.jump = undefined;
        this.snapshot.merge({ selectedThreadId: null, narrowPane: "main" });
        this.refresh();
    };

    /** Return to the rail in single-pane mode. */
    public showList = (): void => {
        this.leaveRootComposer();
        this.snapshot.merge({ narrowPane: "list" });
    };

    /** Enter narrow mode on the current thread or root composer. */
    public setNarrow = (narrow: boolean): void => {
        if (narrow !== this.getSnapshot().narrow) this.snapshot.merge({ narrow, narrowPane: "main" });
    };

    /** Update and persist the thread rail width on this device. */
    public setRailWidth = (width: number): void => {
        const clamped = clampRoomThreadsRailWidth(width);
        this.snapshot.merge({ railWidth: clamped });
        void SettingsStore.setValue("RoomView.threadsRailWidth", null, SettingLevel.DEVICE, clamped);
        this.props.resizeNotifier?.notifyLeftHandleResized();
    };

    private onRailWidthSettingChanged = (): void => {
        this.snapshot.merge({ railWidth: readSavedRailWidth() });
    };

    /** Confirmation callback bound to the visit that rendered the root composer. */
    public get onNewThreadRootSent(): (eventId: string) => void {
        return this.confirmRoot;
    }

    private leaveRootComposer(): void {
        ++this.rootComposerVisit;
        this.confirmRoot = this.createRootConfirmation();
    }

    private createRootConfirmation(): (eventId: string) => void {
        const visit = this.rootComposerVisit;
        return (eventId) => {
            if (this.isDisposed || this.createdThreadIds.has(eventId)) return;
            const { room } = this.props;
            const event =
                room.findEventById(eventId) ??
                room.getPendingEvent(eventId) ??
                M_BEACON_INFO.names
                    .flatMap((type) => room.currentState.getStateEvents(type))
                    .find((event) => event.getId() === eventId);
            if (event) this.addRoot(event, visit);
            else this.sentRootVisits.set(eventId, visit);
        };
    }

    private addRoot(event: MatrixEvent, visit: number): void {
        const id = event.getId()!;
        if (this.createdThreadIds.has(id)) return;
        this.createdThreadIds.add(id);
        if (event.status !== null) this.pendingRootIds.add(id);
        this.props.room.createThread(id, event, event.status === null ? [event] : [], true);
        const { selectedThreadId, narrowPane } = this.getSnapshot();
        if (visit === this.rootComposerVisit && selectedThreadId === null && narrowPane === "main")
            this.selectThread(id);
        else this.refresh();
    }

    private onRoomEvent = (event: unknown): void => {
        if (!(event instanceof MatrixEvent) || event.getRoomId() !== this.props.room.roomId) return;
        const id = event.getId();
        const visit = id ? this.sentRootVisits.get(id) : undefined;
        if (id && visit !== undefined) {
            this.sentRootVisits.delete(id);
            this.addRoot(event, visit);
        }
        if (id && event.status === null && this.pendingRootIds.delete(id)) {
            const thread = this.props.room.getThread(id);
            if (thread && !thread.findEventById(id)) thread.addEvent(event, true, false);
        }
        this.refresh();
    };

    private onAction = (action: ActionPayload): void => {
        if (action.action !== Action.ShowThread) return;
        const payload = action as ShowThreadPayload;
        if (payload.rootEvent.getRoomId() !== this.props.room.roomId) return;
        const id = payload.rootEvent.getId();
        if (!id) return;
        this.leaveRootComposer();
        this.jump = payload;
        const root = payload.rootEvent;
        this.props.room.createThread(id, root, root.status === null ? [root] : [], true);
        this.snapshot.merge({ selectedThreadId: id, narrowPane: "main" });
        this.refresh();
    };

    /** The selected thread and any externally requested permalink target. */
    public getSelectedThread(): { thread?: Thread; jump?: ShowThreadPayload } {
        const id = this.getSnapshot().selectedThreadId;
        return { thread: id ? (this.props.room.getThread(id) ?? undefined) : undefined, jump: this.jump };
    }
}
