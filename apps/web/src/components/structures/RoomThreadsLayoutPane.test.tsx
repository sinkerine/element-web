/*
Copyright 2026 sinkerine

SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE in the repository root for full details.
*/

// @vitest-environment happy-dom

import React from "react";
import { createClient, EventType, MsgType, PendingEventOrdering, Room } from "matrix-js-sdk/src/matrix";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "test-utils-rtl";
import { getRoomContext, mkEvent, stubClient } from "test-utils";
import { mkThread } from "test-utils/threads";

import MatrixClientContext from "../../contexts/MatrixClientContext";
import { SDKContext } from "../../contexts/SDKContext";
import { SDKContextClass } from "../../contexts/SDKContextClass";
import { ScopedRoomContextProvider } from "../../contexts/ScopedRoomContext";
import ResizeNotifier from "../../utils/ResizeNotifier";
import { RoomThreadsLayoutPane } from "./RoomThreadsLayoutPane";
import { Action } from "../../dispatcher/actions";
import dis from "../../dispatcher/dispatcher";
import { type ShowThreadPayload } from "../../dispatcher/payloads/ShowThreadPayload";
import ThreadView from "./ThreadView";
import Modal from "../../Modal";
import { MediaUploadDialog } from "../views/dialogs/MediaUploadDialog";
import ContentMessages from "../../ContentMessages";
import PollCreateDialog from "../views/elements/PollCreateDialog";

vi.mock("./ThreadView", () => ({
    default: vi.fn((_props: React.ComponentProps<typeof ThreadView>) => <div>Selected thread</div>),
}));

describe("RoomThreadsLayoutPane", () => {
    afterEach(() => vi.restoreAllMocks());

    it.each([true, false])("opens a confirmed attachment with local echo: %s", async (localEcho) => {
        const client = stubClient();
        const sdk = createClient({
            baseUrl: "https://example.org",
            userId: client.getSafeUserId(),
            accessToken: "test",
        });
        const room = new Room("!room:test", client, client.getSafeUserId(), {
            pendingEventOrdering: PendingEventOrdering.Detached,
        });
        if (localEcho) sdk.store.storeRoom(room);
        vi.mocked(client.getRoom).mockReturnValue(room);
        vi.mocked(client.getMediaConfig).mockResolvedValue({});
        vi.mocked(client.uploadContent).mockResolvedValue({ content_uri: "mxc://example.org/file" });
        vi.mocked(client.sendMessage).mockImplementation(sdk.sendMessage.bind(sdk));
        const http = vi.spyOn(sdk.http, "authedRequest").mockResolvedValue({ event_id: "$attachment" });
        vi.spyOn(room, "createThreadsTimelineSets").mockResolvedValue(null);
        vi.spyOn(room, "fetchRoomThreads").mockResolvedValue();
        const file = new File(["notes"], "notes.txt", { type: "text/plain" });
        const messages = new ContentMessages();
        await messages.ensureMediaConfigFetched(client);
        vi.spyOn(ContentMessages, "sharedInstance").mockReturnValue(messages);
        const dialog = vi.spyOn(Modal, "createDialog").mockReturnValue({
            finished: Promise.resolve([true, { files: [file], groupItems: false }]),
            close: vi.fn(),
        });

        render(
            <SDKContext.Provider value={SDKContextClass.instance}>
                <MatrixClientContext.Provider value={client}>
                    <ScopedRoomContextProvider {...getRoomContext(room, { canSendMessages: true })}>
                        <RoomThreadsLayoutPane
                            client={client}
                            room={room}
                            roomViewStore={SDKContextClass.instance.roomViewStore}
                            resizeNotifier={new ResizeNotifier()}
                            hideComposer={false}
                        />
                    </ScopedRoomContextProvider>
                </MatrixClientContext.Provider>
            </SDKContext.Provider>,
            { reactStrictMode: true },
        );
        expect(await screen.findByRole("textbox", { name: "Start a new thread…" })).toBeVisible();
        fireEvent.change(screen.getByTestId("room-upload-context-input"), { target: { files: [file] } });
        await waitFor(() =>
            expect(http.mock.calls.some(([, path]) => path.includes("/send/m.room.message/"))).toBe(true),
        );
        expect(dialog).toHaveBeenCalledWith(MediaUploadDialog, expect.objectContaining({ files: [file] }));
        const content = { msgtype: MsgType.File, body: file.name, url: "mxc://example.org/file" };
        expect(client.sendMessage).toHaveBeenCalledWith(room.roomId, null, expect.objectContaining(content));

        await act(async () => {
            await vi.mocked(client.sendMessage).mock.results[0].value;
        });
        const row = screen.findByRole.bind(screen, "button", { name: /notes.txt/ });
        if (localEcho) await row();
        const txnId = room.getPendingEvent("$attachment")?.getTxnId();
        await act(() =>
            room.addLiveEvents(
                [
                    mkEvent({
                        event: true,
                        id: "$attachment",
                        room: room.roomId,
                        user: client.getSafeUserId(),
                        type: EventType.RoomMessage,
                        content,
                        unsigned: txnId ? { transaction_id: txnId } : undefined,
                    }),
                ],
                { addToState: false },
            ),
        );
        const selected = await row();
        expect(selected).toHaveAttribute("aria-current", "true");
        expect(screen.getByText("Selected thread")).toBeVisible();
    });

    it("lists a poll from the root composer after the user selects another thread", async () => {
        const client = stubClient();
        vi.mocked(client.supportsThreads).mockReturnValue(true);
        const room = new Room("!room:test", client, client.getSafeUserId());
        vi.mocked(client.getRoom).mockReturnValue(room);
        vi.spyOn(room, "createThreadsTimelineSets").mockResolvedValue(null);
        vi.spyOn(room, "fetchRoomThreads").mockResolvedValue();
        vi.spyOn(room.currentState, "maySendEvent").mockReturnValue(true);
        const { thread, rootEvent } = mkThread({
            room,
            client,
            authorId: client.getSafeUserId(),
            participantUserIds: ["@alice:test"],
        });
        const send = Promise.withResolvers<{ event_id: string }>();
        vi.mocked(client.sendEvent).mockReturnValue(send.promise);
        const createDialog = vi
            .spyOn(Modal, "createDialog")
            .mockReturnValue({ finished: Promise.resolve([]), close: vi.fn() });
        render(
            <SDKContext.Provider value={SDKContextClass.instance}>
                <MatrixClientContext.Provider value={client}>
                    <ScopedRoomContextProvider {...getRoomContext(room, { canSendMessages: true })}>
                        <RoomThreadsLayoutPane
                            client={client}
                            room={room}
                            roomViewStore={SDKContextClass.instance.roomViewStore}
                            resizeNotifier={new ResizeNotifier()}
                            hideComposer={false}
                        />
                    </ScopedRoomContextProvider>
                </MatrixClientContext.Provider>
            </SDKContext.Provider>,
        );
        fireEvent.click(await screen.findByRole("button", { name: "More options" }));
        fireEvent.click(screen.getByText("Poll", { exact: true }));
        const dialogProps = createDialog.mock.calls.find(
            ([dialog]) => dialog === PollCreateDialog,
        )?.[1] as React.ComponentProps<typeof PollCreateDialog>;
        const poll = render(<PollCreateDialog {...dialogProps} onFinished={vi.fn()} />);
        for (const [label, value] of [
            ["Question or topic", "Planning poll"],
            ["Option 1", "Yes"],
            ["Option 2", "No"],
        ]) {
            fireEvent.change(poll.container.querySelector(`input[label="${label}"]`)!, { target: { value } });
        }
        fireEvent.click(poll.getByRole("button", { name: "Create Poll" }));
        const [roomId, , type, content] = vi.mocked(client.sendEvent).mock.calls[0];
        expect(roomId).toBe(room.roomId);
        fireEvent.click(screen.getByRole("button", { name: new RegExp(rootEvent.getContent().body) }));
        expect(screen.getByText("Selected thread")).toBeVisible();
        await act(async () => {
            send.resolve({ event_id: "$poll" });
            await send.promise;
            await room.addLiveEvents(
                [mkEvent({ event: true, id: "$poll", room: roomId, user: client.getSafeUserId(), type, content })],
                { addToState: false },
            );
        });
        expect(await screen.findByRole("button", { name: /Planning poll/ })).not.toHaveAttribute("aria-current");
        expect(screen.getByRole("button", { name: new RegExp(rootEvent.getContent().body) })).toHaveAttribute(
            "aria-current",
            "true",
        );
        expect(vi.mocked(ThreadView).mock.lastCall?.[0].mxEvent.getId()).toBe(thread.id);
    });

    it("opens a thread in fullWindow with the external action's initial event", async () => {
        const client = stubClient();
        const room = new Room("!room:test", client, client.getSafeUserId());
        const roomViewStore = SDKContextClass.instance.roomViewStore;
        vi.spyOn(room, "createThreadsTimelineSets").mockResolvedValue(null);
        vi.spyOn(room, "fetchRoomThreads").mockResolvedValue();
        const { rootEvent, events } = mkThread({
            room,
            client,
            authorId: client.getSafeUserId(),
            participantUserIds: ["@alice:test"],
        });
        render(
            <SDKContext.Provider value={SDKContextClass.instance}>
                <MatrixClientContext.Provider value={client}>
                    <ScopedRoomContextProvider {...getRoomContext(room, { canSendMessages: true })}>
                        <RoomThreadsLayoutPane
                            client={client}
                            room={room}
                            roomViewStore={roomViewStore}
                            resizeNotifier={new ResizeNotifier()}
                            hideComposer={false}
                        />
                    </ScopedRoomContextProvider>
                </MatrixClientContext.Provider>
            </SDKContext.Provider>,
        );
        expect(await screen.findByRole("textbox", { name: "Start a new thread…" })).toBeVisible();
        act(() =>
            dis.dispatch<ShowThreadPayload>(
                { action: Action.ShowThread, rootEvent, initialEvent: events[1], highlighted: true },
                true,
            ),
        );
        expect(screen.getByText("Selected thread")).toBeVisible();
        expect(vi.mocked(ThreadView).mock.calls[0][0]).toMatchObject({
            fullWindow: true,
            mxEvent: rootEvent,
            initialEvent: events[1],
            isInitialEventHighlighted: true,
        });
    });
});
