/*
Copyright 2026 sinkerine

SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE in the repository root for full details.
*/

// @vitest-environment happy-dom

import { afterEach, describe, expect, it } from "vitest";
import { act, renderHook } from "test-utils-rtl";

import { RoomViewMode } from "../../settings/enums/RoomViewMode";
import SettingsStore from "../../settings/SettingsStore";
import { SettingLevel } from "../../settings/SettingLevel";
import { useRoomViewMode } from "./useRoomViewMode";

describe("useRoomViewMode", () => {
    afterEach(() => {
        localStorage.clear();
        SettingsStore.reset();
    });

    it("observes the current room and reapplies its preference when the flag is re-enabled", async () => {
        const { result, rerender } = renderHook(useRoomViewMode, { initialProps: "!a:test" });
        expect(result.current).toMatchObject({ featureEnabled: true, mode: RoomViewMode.Threads });
        await act(() => result.current.setMode(RoomViewMode.Timeline));
        expect(result.current.mode).toBe(RoomViewMode.Timeline);
        rerender("!b:test");
        expect(result.current.mode).toBe(RoomViewMode.Threads);
        await act(() => SettingsStore.setValue("feature_threads_layout", null, SettingLevel.DEVICE, false));
        expect(result.current).toMatchObject({ featureEnabled: false, mode: RoomViewMode.Timeline });
        await act(() => SettingsStore.setValue("feature_threads_layout", null, SettingLevel.DEVICE, true));
        expect(result.current.mode).toBe(RoomViewMode.Threads);
        rerender("!a:test");
        expect(result.current.mode).toBe(RoomViewMode.Timeline);
    });
});
