/*
Copyright 2026 sinkerine

SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE in the repository root for full details.
*/

import React, { type JSX, type ReactNode, useLayoutEffect, useState } from "react";
import { RoomThreadsLayoutView } from "@element-hq/web-shared-components";
import { type MatrixClient, type Room } from "matrix-js-sdk/src/matrix";

import { type RoomViewStore } from "../../stores/RoomViewStore";
import { _t } from "../../languageHandler";
import { type E2EStatus } from "../../utils/ShieldUtils";
import { type RoomPermalinkCreator } from "../../utils/permalinks/Permalinks";
import type ResizeNotifier from "../../utils/ResizeNotifier";
import { RoomThreadsLayoutViewModel } from "../../viewmodels/threads/RoomThreadsLayoutViewModel";
import { RoomUploadContextProvider } from "../../viewmodels/room/RoomUploadViewModel";
import MessageComposer from "../views/rooms/MessageComposer";
import FileDropTarget from "./FileDropTarget";
import ThreadView from "./ThreadView";

interface Props {
    client: MatrixClient;
    roomViewStore: RoomViewStore;
    room: Room;
    resizeNotifier: ResizeNotifier;
    permalinkCreator?: RoomPermalinkCreator;
    e2eStatus?: E2EStatus;
    hideComposer: boolean;
    dropTarget?: HTMLElement | null;
    composerStatus?: ReactNode;
}

/** Hosts the room's Threads layout and its existing timeline and composer components. */
export function RoomThreadsLayoutPane({
    client,
    room,
    roomViewStore,
    resizeNotifier,
    permalinkCreator,
    e2eStatus,
    hideComposer,
    dropTarget,
    composerStatus,
}: Props): JSX.Element | null {
    const [vm, setViewModel] = useState<RoomThreadsLayoutViewModel>();
    useLayoutEffect(() => {
        // The model subscribes to room events in its constructor. Only create it for a committed pane.
        const viewModel = new RoomThreadsLayoutViewModel({ client, room, resizeNotifier });
        const unregister = roomViewStore.registerThreadsLayout(room.roomId);
        setViewModel(viewModel);
        return () => {
            unregister();
            viewModel.dispose();
        };
    }, [client, room, roomViewStore, resizeNotifier]);
    if (!vm) return null;
    return (
        <RoomThreadsLayoutView
            vm={vm}
            renderThread={(threadId) => {
                const { thread, jump } = vm.getSelectedThread();
                if (!thread?.rootEvent) return null;
                return (
                    <ThreadView
                        key={threadId}
                        fullWindow
                        room={room}
                        mxEvent={thread.rootEvent}
                        resizeNotifier={resizeNotifier}
                        permalinkCreator={permalinkCreator}
                        e2eStatus={e2eStatus}
                        initialEvent={jump?.initialEvent}
                        isInitialEventHighlighted={jump?.highlighted}
                        initialEventScrollIntoView={jump?.scrollIntoView}
                        onClose={vm.startNewThread}
                    />
                );
            }}
            renderNewThreadComposer={() =>
                hideComposer ? null : (
                    <RoomUploadContextProvider onMessageSent={vm.onNewThreadRootSent}>
                        <FileDropTarget parent={dropTarget ?? null} />
                        {composerStatus}
                        <div className="mx_RoomThreadsLayout_newComposer">
                            <MessageComposer
                                room={room}
                                resizeNotifier={resizeNotifier}
                                permalinkCreator={permalinkCreator}
                                e2eStatus={e2eStatus}
                                placeholder={_t("threads_layout|start_composing")}
                                onMessageSent={vm.onNewThreadRootSent}
                            />
                        </div>
                    </RoomUploadContextProvider>
                )
            }
        />
    );
}
