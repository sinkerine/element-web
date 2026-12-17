/*
Copyright 2026 sinkerine

SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE in the repository root for full details.
*/

import React, { type JSX } from "react";
import { type Meta, type StoryObj } from "@storybook/react-vite";
import { expect, fn } from "storybook/test";

import { useMockedViewModel } from "../../core/viewmodel";
import {
    ROOM_THREADS_RAIL_DEFAULT_WIDTH,
    RoomThreadsLayoutView,
    type RoomThreadsLayoutSnapshot,
} from "./RoomThreadsLayoutView";

function Example({ empty = false }: { empty?: boolean }): JSX.Element {
    const vm = useMockedViewModel<RoomThreadsLayoutSnapshot, typeof actions>(
        {
            rows: empty
                ? []
                : [
                      {
                          id: "one",
                          root: "Review the next release",
                          latest: "Ready for feedback",
                          time: "2 minutes ago",
                          replyCount: 1,
                          unread: true,
                          avatar: null,
                          decoration: null,
                      },
                  ],
            loading: false,
            canStartThread: true,
            selectedThreadId: null,
            narrow: false,
            narrowPane: "main",
            railWidth: ROOM_THREADS_RAIL_DEFAULT_WIDTH,
        },
        actions,
    );
    return (
        <RoomThreadsLayoutView
            vm={vm}
            renderThread={(id) => <div>{id}</div>}
            renderNewThreadComposer={() => <textarea aria-label="New thread composer" />}
        />
    );
}
const actions = { selectThread: fn(), startNewThread: fn(), showList: fn(), setNarrow: fn(), setRailWidth: fn() };
const meta = { title: "Threads/Room layout", component: Example, tags: ["!snapshot"] } satisfies Meta<typeof Example>;
// Storybook requires a default metadata export.
export default meta;

/** Room with an existing thread. */
export const Default: StoryObj<typeof meta> = {
    play: async ({ canvas, userEvent }) => {
        await userEvent.click(canvas.getByRole("button", { name: /Review the next release/ }));
        await expect(actions.selectThread).toHaveBeenCalledWith("one");
    },
};

/** Room in which nobody has started a thread. */
export const Empty: StoryObj<typeof meta> = {
    args: { empty: true },
    play: async ({ canvas }) => {
        await expect(canvas.getByRole("status")).toHaveTextContent("No threads yet");
        await expect(canvas.getByRole("textbox", { name: "New thread composer" })).toBeVisible();
    },
};
