/*
Copyright 2026 sinkerine

SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE in the repository root for full details.
*/

// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from "vitest";
import { stubClient } from "test-utils";

import { RoomViewMode } from "../settings/enums/RoomViewMode";
import SettingsStore from "../settings/SettingsStore";
import { SettingLevel } from "../settings/SettingLevel";
import { getEffectiveRoomViewMode, setRoomViewMode } from "./roomThreadsLayout";

describe("roomThreadsLayout", () => {
    afterEach(() => {
        localStorage.clear();
        SettingsStore.reset();
        vi.restoreAllMocks();
    });

    it("stores a room's choice only on-device and preserves it while the global flag is off", async () => {
        const client = stubClient();
        const accountData = vi.spyOn(client, "setAccountData");
        const roomAccountData = vi.spyOn(client, "setRoomAccountData");
        const roomA = "!a:test";
        const roomB = "!b:test";
        expect(getEffectiveRoomViewMode(roomA)).toBe(RoomViewMode.Threads);
        await setRoomViewMode(roomA, RoomViewMode.Timeline);
        await setRoomViewMode(roomB, RoomViewMode.Threads);
        expect(localStorage.getItem(`mx_setting_RoomView.mode_${roomA}`)).toBe('{"value":"timeline"}');
        await SettingsStore.setValue("feature_threads_layout", null, SettingLevel.DEVICE, false);
        expect(getEffectiveRoomViewMode(roomB)).toBe(RoomViewMode.Timeline);
        expect(SettingsStore.getValue("RoomView.mode", roomB)).toBe(RoomViewMode.Threads);
        await SettingsStore.setValue("feature_threads_layout", null, SettingLevel.DEVICE, true);
        expect(getEffectiveRoomViewMode(roomB)).toBe(RoomViewMode.Threads);
        expect(getEffectiveRoomViewMode(roomA)).toBe(RoomViewMode.Timeline);
        expect(accountData).not.toHaveBeenCalled();
        expect(roomAccountData).not.toHaveBeenCalled();
    });
});
