/*
Copyright 2026 sinkerine

SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE in the repository root for full details.
*/

import { type Meta, type StoryObj } from "@storybook/react-vite";
import { expect, fn } from "storybook/test";

import { RoomModeSwitchView } from "./RoomModeSwitchView";

const meta = {
    title: "Threads/Room mode switch",
    component: RoomModeSwitchView,
    tags: ["!snapshot"],
    args: { onChange: fn() },
} satisfies Meta<typeof RoomModeSwitchView>;
// Storybook requires a default metadata export.
export default meta;

/** The default room mode. */
export const Threads: StoryObj<typeof meta> = {
    args: { mode: "threads" },
    play: async ({ canvas, userEvent, args }) => {
        await expect(canvas.getByRole("button", { name: "Threads", pressed: true })).toBeVisible();
        await userEvent.click(canvas.getByRole("button", { name: "Timeline" }));
        await expect(args.onChange).toHaveBeenCalledWith("timeline");
    },
};

/** A room switched to Timeline. */
export const Timeline: StoryObj<typeof meta> = {
    args: { mode: "timeline" },
    play: async ({ canvas }) => {
        await expect(canvas.getByRole("button", { name: "Timeline", pressed: true })).toBeVisible();
    },
};
