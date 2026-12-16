/*
Copyright 2026 sinkerine

SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE in the repository root for full details.
*/

import { type Room } from "matrix-js-sdk/src/matrix";
import { KnownMembership } from "matrix-js-sdk/src/types";

import { MainSplitContentType } from "../contexts/RoomContext";
import { LocalRoom } from "../models/LocalRoom";
import { RoomViewMode } from "../settings/enums/RoomViewMode";
import { SettingLevel } from "../settings/SettingLevel";
import SettingsStore from "../settings/SettingsStore";
import { isVideoRoom } from "./video-rooms";

/** Whether joined rooms can use the Threads layout. */
export function isThreadsLayoutFeatureEnabled(): boolean {
    return SettingsStore.getValue("feature_threads_layout");
}

/** Resolve a room's saved mode without mutating it when the feature is disabled. */
export function getEffectiveRoomViewMode(roomId: string): RoomViewMode {
    return isThreadsLayoutFeatureEnabled()
        ? (SettingsStore.getValue("RoomView.mode", roomId) ?? RoomViewMode.Threads)
        : RoomViewMode.Timeline;
}

/** Save the choice on this device only. */
export function setRoomViewMode(roomId: string, mode: RoomViewMode): Promise<void> {
    return SettingsStore.setValue("RoomView.mode", roomId, SettingLevel.ROOM_DEVICE, mode);
}

/** Whether the room is a joined chat room rather than a preview, Space or video room. */
export function isRoomEligibleForThreadsLayout(room: Room): boolean {
    return (
        !(room instanceof LocalRoom) &&
        room.getMyMembership() === KnownMembership.Join &&
        !room.isSpaceRoom() &&
        !isVideoRoom(room)
    );
}

/** Whether the main area shows room chat instead of an immersive view. */
export function isChatMainSplitContentType(type: MainSplitContentType): boolean {
    return type === MainSplitContentType.Timeline || type === MainSplitContentType.ThreadsLayout;
}
