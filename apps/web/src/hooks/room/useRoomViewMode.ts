/*
Copyright 2026 sinkerine

SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE in the repository root for full details.
*/

import { useCallback, useSyncExternalStore } from "react";

import { type RoomViewMode } from "../../settings/enums/RoomViewMode";
import SettingsStore from "../../settings/SettingsStore";
import {
    getEffectiveRoomViewMode,
    isThreadsLayoutFeatureEnabled,
    setRoomViewMode,
} from "../../utils/roomThreadsLayout";

/** Observe the Labs flag and the local preference for the currently rendered room. */
export function useRoomViewMode(roomId: string): {
    featureEnabled: boolean;
    mode: RoomViewMode;
    setMode: (mode: RoomViewMode) => Promise<void>;
} {
    const subscribe = useCallback(
        (update: () => void) => {
            const flag = SettingsStore.watchSetting("feature_threads_layout", null, update);
            const mode = SettingsStore.watchSetting("RoomView.mode", roomId, update);
            return () => {
                SettingsStore.unwatchSetting(flag);
                SettingsStore.unwatchSetting(mode);
            };
        },
        [roomId],
    );
    return {
        featureEnabled: useSyncExternalStore(subscribe, isThreadsLayoutFeatureEnabled),
        mode: useSyncExternalStore(subscribe, () => getEffectiveRoomViewMode(roomId)),
        setMode: useCallback((mode: RoomViewMode) => setRoomViewMode(roomId, mode), [roomId]),
    };
}
