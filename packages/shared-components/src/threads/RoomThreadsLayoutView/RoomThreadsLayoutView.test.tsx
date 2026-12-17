/*
Copyright 2026 sinkerine

SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE in the repository root for full details.
*/

import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@test-utils";
import { describe, expect, it, vi } from "vitest";

import { BaseViewModel } from "../../core/viewmodel/BaseViewModel";
import {
    ROOM_THREADS_RAIL_DEFAULT_WIDTH,
    ROOM_THREADS_RAIL_MAX_WIDTH,
    ROOM_THREADS_RAIL_MIN_WIDTH,
    RoomThreadsLayoutView,
    type RoomThreadsLayoutSnapshot,
} from "./RoomThreadsLayoutView";

class TestViewModel extends BaseViewModel<RoomThreadsLayoutSnapshot, undefined> {
    public constructor(initial: RoomThreadsLayoutSnapshot) {
        super(undefined, initial);
    }
    public update = (state: Partial<RoomThreadsLayoutSnapshot>): void => this.snapshot.merge(state);
    public selectThread = vi.fn();
    public showList = vi.fn();
    public startNewThread = vi.fn();
    public setNarrow = vi.fn();
    public setRailWidth = vi.fn();
}

const initial: RoomThreadsLayoutSnapshot = {
    loading: false,
    rows: [],
    selectedThreadId: null,
    canStartThread: true,
    narrow: false,
    narrowPane: "main",
    railWidth: ROOM_THREADS_RAIL_DEFAULT_WIDTH,
};

function mount(vm: TestViewModel): void {
    render(
        <RoomThreadsLayoutView
            vm={vm}
            renderThread={(id) => <div>Thread {id}</div>}
            renderNewThreadComposer={() => <textarea aria-label="Composer" />}
        />,
    );
}

describe("RoomThreadsLayoutView", () => {
    it("shows the empty state, hint and composer", () => {
        const vm = new TestViewModel(initial);
        mount(vm);
        expect(screen.getByRole("status")).toHaveTextContent("No threads yet");
        expect(screen.getByText("Start the first thread in this room.")).toBeVisible();
        expect(screen.getByRole("textbox", { name: "Composer" })).toBeVisible();
        fireEvent.click(screen.getByRole("button", { name: "New thread" }));
        expect(vm.startNewThread).toHaveBeenCalledOnce();
    });

    it("uses single-pane layout at 719px but not at 720px", async () => {
        const vm = new TestViewModel(initial);
        const { getByTestId } = render(
            <div data-testid="container" style={{ width: 719, display: "flex" }}>
                <RoomThreadsLayoutView vm={vm} renderThread={() => null} renderNewThreadComposer={() => null} />
            </div>,
        );
        await waitFor(() => expect(vm.setNarrow).toHaveBeenLastCalledWith(true));
        getByTestId("container").style.width = "720px";
        await waitFor(() => expect(vm.setNarrow).toHaveBeenLastCalledWith(false));
    });

    it("exposes the selected row, disables New thread and renders one pane at a time when narrow", () => {
        const row = {
            id: "a",
            root: "Root",
            latest: "Latest reply",
            replyCount: 3,
            time: "now",
            avatar: null,
            decoration: null,
            unread: true,
        };
        const vm = new TestViewModel({ ...initial, rows: [row], selectedThreadId: row.id, canStartThread: false });
        mount(vm);
        const selected = screen.getByRole("button", { name: /Root/ });
        expect(selected).toHaveAttribute("aria-current", "true");
        expect(selected).toHaveAttribute("data-unread", "true");
        expect(screen.getByRole("button", { name: "New thread" })).toBeDisabled();
        fireEvent.click(selected);
        expect(vm.selectThread).toHaveBeenCalledWith("a");
        act(() => vm.update({ narrow: true }));
        expect(screen.queryByRole("region", { name: "Room threads" })).toBeNull();
        expect(screen.queryByRole("separator", { name: "Resize threads list" })).toBeNull();
        expect(screen.getByText("Thread a")).toBeVisible();
        fireEvent.click(screen.getByRole("button", { name: "Back to threads" }));
        expect(vm.showList).toHaveBeenCalledOnce();
        act(() => vm.update({ narrowPane: "list" }));
        expect(screen.queryByText("Thread a")).toBeNull();
        expect(screen.queryByRole("separator", { name: "Resize threads list" })).toBeNull();
        expect(screen.getByRole("region", { name: "Room threads" })).toBeVisible();
    });

    it("resizes the thread rail by dragging and clamps to bounds", () => {
        const vm = new TestViewModel(initial);
        mount(vm);
        const rail = screen.getByRole("region", { name: "Room threads" });
        const separator = screen.getByRole("separator", { name: "Resize threads list" });

        expect(rail).toHaveStyle({ flexBasis: `${ROOM_THREADS_RAIL_DEFAULT_WIDTH}px` });
        expect(separator).toHaveAttribute("aria-valuenow", String(ROOM_THREADS_RAIL_DEFAULT_WIDTH));

        fireEvent.pointerDown(separator, { button: 0, clientX: 300, pointerId: 1 });
        expect(separator).toHaveAttribute("data-resizing", "true");

        fireEvent.pointerMove(window, { clientX: 420 });
        expect(rail).toHaveStyle({ flexBasis: "420px" });
        expect(vm.setRailWidth).not.toHaveBeenCalled();

        fireEvent.pointerUp(window);
        expect(separator).not.toHaveAttribute("data-resizing");
        expect(vm.setRailWidth).toHaveBeenLastCalledWith(420);

        // Clamps above max and below min.
        fireEvent.pointerDown(separator, { button: 0, clientX: 300, pointerId: 2 });
        fireEvent.pointerMove(window, { clientX: 1200 });
        fireEvent.pointerUp(window);
        expect(vm.setRailWidth).toHaveBeenLastCalledWith(ROOM_THREADS_RAIL_MAX_WIDTH);

        fireEvent.pointerDown(separator, { button: 0, clientX: 300, pointerId: 3 });
        fireEvent.pointerMove(window, { clientX: 10 });
        fireEvent.pointerUp(window);
        expect(vm.setRailWidth).toHaveBeenLastCalledWith(ROOM_THREADS_RAIL_MIN_WIDTH);
    });

    it("supports keyboard resizing and double-click reset on the separator", () => {
        const vm = new TestViewModel({ ...initial, railWidth: 320 });
        mount(vm);
        const separator = screen.getByRole("separator", { name: "Resize threads list" });

        fireEvent.keyDown(separator, { key: "ArrowRight" });
        expect(vm.setRailWidth).toHaveBeenLastCalledWith(336);

        fireEvent.keyDown(separator, { key: "ArrowLeft", shiftKey: true });
        expect(vm.setRailWidth).toHaveBeenLastCalledWith(272);

        fireEvent.keyDown(separator, { key: "Home" });
        expect(vm.setRailWidth).toHaveBeenLastCalledWith(ROOM_THREADS_RAIL_MIN_WIDTH);

        fireEvent.keyDown(separator, { key: "End" });
        expect(vm.setRailWidth).toHaveBeenLastCalledWith(ROOM_THREADS_RAIL_MAX_WIDTH);

        fireEvent.doubleClick(separator);
        expect(vm.setRailWidth).toHaveBeenLastCalledWith(ROOM_THREADS_RAIL_DEFAULT_WIDTH);
    });
});
