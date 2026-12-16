/*
Copyright 2026 sinkerine

SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE in the repository root for full details.
*/

import React from "react";
import { fireEvent, render, screen, within } from "@test-utils";
import { describe, expect, it, vi } from "vitest";

import { RoomModeSwitchView } from "./RoomModeSwitchView";

describe("RoomModeSwitchView", () => {
    it("shows the selected mode and asks the host to change it", () => {
        const onChange = vi.fn();
        const { rerender } = render(<RoomModeSwitchView mode="threads" onChange={onChange} />);
        const group = within(screen.getByRole("group", { name: "Room layout" }));
        expect(group.getByRole("button", { name: "Threads", pressed: true })).toBeVisible();
        fireEvent.click(group.getByRole("button", { name: "Timeline", pressed: false }));
        expect(onChange).toHaveBeenCalledWith("timeline");
        rerender(<RoomModeSwitchView mode="timeline" onChange={onChange} />);
        expect(group.getByRole("button", { name: "Timeline", pressed: true })).toBeVisible();
    });
});
