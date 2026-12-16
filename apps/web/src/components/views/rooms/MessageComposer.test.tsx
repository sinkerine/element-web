/*
Copyright 2024 New Vector Ltd.
Copyright 2022 The Matrix.org Foundation C.I.C.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

// @vitest-environment happy-dom

import React from "react";
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "test-utils-rtl";
import { EventType, type MatrixEvent, RoomMember, THREAD_RELATION_TYPE } from "matrix-js-sdk/src/matrix";
import userEvent from "@testing-library/user-event";
import { initOnce } from "@vector-im/matrix-wysiwyg";
import {
    clearAllModals,
    createTestClient,
    flushPromises,
    mkEvent,
    mkStubRoom,
    mockPlatformPeg,
    stubClient,
} from "test-utils";
import { addTextToComposerRTL } from "./__mocks__/composer.ts";

import MessageComposer from "./MessageComposer";
import ContentMessages from "../../../ContentMessages";
import MatrixClientContext from "../../../contexts/MatrixClientContext";
import { MatrixClientPeg } from "../../../MatrixClientPeg";
import ResizeNotifier from "../../../utils/ResizeNotifier";
import { RoomPermalinkCreator } from "../../../utils/permalinks/Permalinks";
import { LocalRoom } from "../../../models/LocalRoom";
import SettingsStore from "../../../settings/SettingsStore";
import { SettingLevel } from "../../../settings/SettingLevel";
import dis from "../../../dispatcher/dispatcher";
import { E2EStatus } from "../../../utils/ShieldUtils";
import UIStore, { UI_EVENTS } from "../../../stores/UIStore";
import { Action } from "../../../dispatcher/actions";
import { ScopedRoomContextProvider } from "../../../contexts/ScopedRoomContext.tsx";
import { TimelineRenderingType, type RoomContextType } from "../../../contexts/RoomContext.ts";
import { RoomUploadContextProvider } from "../../../viewmodels/room/RoomUploadViewModel.tsx";
import { SDKContext } from "../../../contexts/SDKContext.ts";
import { SDKContextClass } from "../../../contexts/SDKContextClass.ts";

const openStickerPicker = async (): Promise<void> => {
    await userEvent.click(screen.getByLabelText("More options"));
    await userEvent.click(screen.getByLabelText("Sticker"));
};

const startVoiceMessage = async (): Promise<void> => {
    await userEvent.click(screen.getByLabelText("More options"));
    await userEvent.click(screen.getByLabelText("Voice Message"));
};

const expectVoiceMessageRecordingTriggered = (): void => {
    // Checking for the voice message dialog text, if no mic can be found.
    // By this we know at least that starting a voice message was triggered.
    expect(screen.getByText("No microphone found")).toBeInTheDocument();
};

beforeAll(initOnce, 10000);

describe("MessageComposer", () => {
    stubClient();
    const cli = createTestClient();

    beforeEach(() => {
        mockPlatformPeg();
    });

    afterEach(async () => {
        await clearAllModals();
        vi.useRealTimers();

        // restore settings
        await act(async () => {
            await Promise.all(
                (
                    [
                        "MessageComposerInput.showStickersButton",
                        "MessageComposerInput.showPollsButton",
                        "feature_wysiwyg_composer",
                    ] as const
                ).map((setting) =>
                    SettingsStore.setValue(setting, null, SettingLevel.DEVICE, SettingsStore.getDefaultValue(setting)),
                ),
            );
            // SettingsStore resolves before its setTimeout-backed dispatcher notifications run.
            // Drain those actions before another test mounts a composer with different settings.
            await new Promise<void>((resolve) => {
                const barrier = { action: "test_settings_restored" };
                const token = dis.register((payload) => {
                    if (payload !== barrier) return;
                    dis.unregister(token);
                    resolve();
                });
                dis.dispatch(barrier);
            });
        });
    });

    it("lets composer drops bubble and keeps Send hidden when the composer is empty", () => {
        const { renderResult } = wrapAndRender({ room: mkStubRoom("!drop:server", "Room", MatrixClientPeg.safeGet()) });
        const composer = screen.getByRole("region", { name: "Message composer" });
        const parent = composer.parentElement!;
        const ancestorDrop = vi.fn();
        parent.addEventListener("drop", ancestorDrop);
        const event = new Event("drop", { bubbles: true, cancelable: true });
        Object.defineProperty(event, "dataTransfer", {
            value: { types: ["Files"], files: [new File(["a"], "a.png", { type: "image/png" })] },
        });
        fireEvent(composer, event);
        expect(ancestorDrop).toHaveBeenCalledOnce();
        expect(event.defaultPrevented).toBe(false);
        expect(screen.queryByRole("list", { name: "Attachments" })).not.toBeInTheDocument();
        expect(screen.queryByTestId("sendmessagebtn")).not.toBeInTheDocument();
        parent.removeEventListener("drop", ancestorDrop);
        renderResult.unmount();
    });

    it("reports the server event ID after sending from the WYSIWYG composer", async () => {
        const client = MatrixClientPeg.safeGet();
        const room = mkStubRoom("!wysiwyg-send:server", "Room", client);
        const onMessageSent = vi.fn();
        const send = vi.spyOn(client, "sendMessage").mockResolvedValueOnce({ event_id: "$root" });
        await SettingsStore.setValue("feature_wysiwyg_composer", null, SettingLevel.DEVICE, true);
        wrapAndRender({ room, placeholder: "Start a new thread…", onMessageSent });
        const editor = await screen.findByRole("textbox", { name: "Message composer" });
        await waitFor(() => expect(editor).toHaveAttribute("contenteditable", "true"));
        await userEvent.click(editor);
        fireEvent.input(editor, { data: "New root", inputType: "insertText" });
        await waitFor(() => expect(editor).toHaveTextContent("New root"));
        fireEvent.click(await screen.findByTestId("sendmessagebtn"));
        await waitFor(() => expect(onMessageSent).toHaveBeenCalledExactlyOnceWith("$root"));
        expect(send).toHaveBeenCalledWith(room.roomId, null, expect.objectContaining({ body: "New root" }));
        send.mockRestore();
    });

    it("wysiwyg correctly persists state to and from localStorage", async () => {
        const room = mkStubRoom("!roomId:server", "Room 1", cli);
        const messageText = "Test Text";
        await SettingsStore.setValue("feature_wysiwyg_composer", null, SettingLevel.DEVICE, true);
        const { renderResult, rawComponent } = wrapAndRender({ room });
        const { unmount } = renderResult;

        await flushPromises();

        const key = `mx_wysiwyg_state_${room.roomId}`;

        // CIDER is also editable, so identify WYSIWYG before checking its hook readiness.
        const editor = await screen.findByRole("textbox", { name: "Message composer" });
        await waitFor(() => expect(editor).toHaveAttribute("contenteditable", "true"));
        await userEvent.click(editor);
        fireEvent.input(editor, {
            data: messageText,
            inputType: "insertText",
        });

        await waitFor(() =>
            expect(screen.getByRole("textbox", { name: "Message composer" })).toHaveTextContent(messageText),
        );

        // Wait for event dispatch to happen
        await flushPromises();

        // assert there is state persisted
        expect(localStorage.getItem(key)).toBeNull();

        // ensure the right state was persisted to localStorage
        unmount();

        // assert the persisted state
        expect(JSON.parse(localStorage.getItem(key)!)).toStrictEqual({
            content: messageText,
            isRichText: true,
        });

        // ensure the correct state is re-loaded
        render(rawComponent);
        await waitFor(() =>
            expect(screen.getByRole("textbox", { name: "Message composer" })).toHaveTextContent(messageText),
        );
    }, 10000);

    it.each([
        { rich: true, thread: false },
        { rich: false, thread: false },
        { rich: true, thread: true },
        { rich: false, thread: true },
    ])("should persist caption clearing and failure restoration with %j", async ({ rich, thread }) => {
        await SettingsStore.setValue("feature_wysiwyg_composer", null, SettingLevel.DEVICE, true);
        const room = mkStubRoom(`!caption-${rich}-${thread}:server`, "Caption room", cli);
        const relation = thread ? { rel_type: THREAD_RELATION_TYPE.name, event_id: "$caption-thread" } : undefined;
        const key = `mx_wysiwyg_state_${room.roomId}${thread ? "_$caption-thread" : ""}`;
        localStorage.setItem(key, JSON.stringify({ content: "caption", isRichText: rich }));
        const send = vi.spyOn(ContentMessages.sharedInstance(), "sendContentListToRoom");
        let finish!: (success: boolean) => void;
        send.mockImplementation(async (...args) => ({
            queuedCount: 1,
            caption: {
                parts: args[6]!.captionDraft!,
                sent: new Promise((resolve) => {
                    finish = resolve;
                }),
            },
        }));
        const { renderResult, rawComponent } = wrapAndRender({ room, relation });
        try {
            await waitFor(() =>
                expect(screen.getByRole("textbox", { name: "Message composer" })).toHaveTextContent("caption"),
            );
            fireEvent.change(screen.getByTestId("room-upload-context-input"), {
                target: { files: [new File(["file"], "file.png", { type: "image/png" })] },
            });
            await waitFor(() => expect(localStorage.getItem(key)).toBeNull());
            await waitFor(() =>
                expect(screen.getByRole("textbox", { name: "Message composer" })).toHaveTextContent(/^$/),
            );
            await act(async () => finish(false));
            await waitFor(() => expect(JSON.parse(localStorage.getItem(key)!).content).toContain("caption"));
            renderResult.unmount();
            render(rawComponent);
            await waitFor(() =>
                expect(screen.getByRole("textbox", { name: "Message composer" })).toHaveTextContent("caption"),
            );
        } finally {
            send.mockRestore();
            localStorage.removeItem(key);
        }
    });

    describe("for a Room", () => {
        const room = mkStubRoom("!roomId:server", "Room 1", cli);

        it("Renders a SendMessageComposer and MessageComposerButtons by default", () => {
            wrapAndRender({ room });
            expect(screen.getByLabelText("Send an unencrypted message…")).toBeInTheDocument();
        });

        it("Does not render a SendMessageComposer or MessageComposerButtons when user has no permission", () => {
            wrapAndRender({ room }, false);
            expect(screen.queryByLabelText("Send an unencrypted message…")).not.toBeInTheDocument();
            expect(screen.getByText("You do not have permission to post to this room")).toBeInTheDocument();
        });

        it("Does not render a SendMessageComposer or MessageComposerButtons when room is tombstoned", () => {
            wrapAndRender(
                { room },
                true,
                false,
                mkEvent({
                    event: true,
                    type: "m.room.tombstone",
                    room: room.roomId,
                    user: "@user1:server",
                    skey: "",
                    content: {},
                    ts: Date.now(),
                }),
            );

            expect(screen.queryByLabelText("Send an unencrypted message…")).not.toBeInTheDocument();
            expect(screen.getByText("This room has been replaced and is no longer active.")).toBeInTheDocument();
        });

        describe("when receiving a »reply_to_event«", () => {
            let roomContext: RoomContextType;
            let resizeNotifier: ResizeNotifier;

            beforeEach(() => {
                vi.useFakeTimers();
                resizeNotifier = {
                    notifyTimelineHeightChanged: vi.fn(),
                } as unknown as ResizeNotifier;
                roomContext = wrapAndRender({
                    room,
                    resizeNotifier,
                }).roomContext;
            });

            it("should call notifyTimelineHeightChanged() for the same context", () => {
                dis.dispatch({
                    action: "reply_to_event",
                    context: roomContext.timelineRenderingType,
                });

                vi.advanceTimersByTime(150);
                expect(resizeNotifier.notifyTimelineHeightChanged).toHaveBeenCalled();
            });

            it("should not call notifyTimelineHeightChanged() for a different context", () => {
                dis.dispatch({
                    action: "reply_to_event",
                    context: "test",
                });

                vi.advanceTimersByTime(150);
                expect(resizeNotifier.notifyTimelineHeightChanged).not.toHaveBeenCalled();
            });
        });

        // test button display depending on settings
        [
            {
                setting: "MessageComposerInput.showStickersButton" as const,
                buttonLabel: "Sticker",
            },
            {
                setting: "MessageComposerInput.showPollsButton" as const,
                buttonLabel: "Poll",
            },
        ].forEach(({ setting, buttonLabel }) => {
            [true, false].forEach((value: boolean) => {
                describe(`when ${setting} = ${value}`, () => {
                    beforeEach(async () => {
                        await act(() => SettingsStore.setValue(setting, null, SettingLevel.DEVICE, value));
                        wrapAndRender({ room });
                        await userEvent.click(screen.getByLabelText("More options"));
                    });

                    it(`should${value ? "" : " not"} display the button`, () => {
                        if (value) {
                            expect(screen.getByLabelText(buttonLabel)).toBeInTheDocument();
                        } else {
                            expect(screen.queryByLabelText(buttonLabel)).not.toBeInTheDocument();
                        }
                    });

                    describe(`and setting ${setting} to ${!value}`, () => {
                        beforeEach(async () => {
                            // simulate settings update
                            await act(async () => {
                                await SettingsStore.setValue(setting, null, SettingLevel.DEVICE, !value);
                                dis.dispatch(
                                    {
                                        action: Action.SettingUpdated,
                                        settingName: setting,
                                        newValue: !value,
                                    },
                                    true,
                                );
                            });
                        });

                        it(`should${!value || "not"} display the button`, () => {
                            if (!value) {
                                expect(screen.getByLabelText(buttonLabel)).toBeInTheDocument();
                            } else {
                                expect(screen.queryByLabelText(buttonLabel)).not.toBeInTheDocument();
                            }
                        });
                    });
                });
            });
        });

        it("should not render the send button", () => {
            wrapAndRender({ room });
            expect(screen.queryByLabelText("Send message")).not.toBeInTheDocument();
        });

        describe("when a message has been entered", () => {
            beforeEach(async () => {
                const renderResult = wrapAndRender({ room }).renderResult;
                await addTextToComposerRTL(renderResult, "Hello");
            });

            it("should render the send button", () => {
                expect(screen.getByLabelText("Send message")).toBeInTheDocument();
            });
        });

        describe("UIStore interactions", () => {
            let resizeCallback: (key: string, data: object) => void;

            beforeEach(() => {
                vi.spyOn(UIStore.instance, "on").mockImplementation(
                    (_event: string | symbol, listener: (key: string, data: object) => void): any => {
                        resizeCallback = listener;
                    },
                );
            });

            describe("when a non-resize event occurred in UIStore", () => {
                beforeEach(async () => {
                    wrapAndRender({ room });
                    await openStickerPicker();
                    resizeCallback("test", {});
                });

                it("should still display the sticker picker", () => {
                    expect(screen.getByText("You don't currently have any stickerpacks enabled")).toBeInTheDocument();
                });
            });

            describe("when a resize to narrow event occurred in UIStore", () => {
                beforeEach(async () => {
                    wrapAndRender({ room }, true, true);
                    await openStickerPicker();
                    act(() => resizeCallback(UI_EVENTS.Resize, {}));
                });

                it("should close the menu", () => {
                    expect(screen.queryByLabelText("Sticker")).not.toBeInTheDocument();
                });

                it("should not show the attachment button", () => {
                    expect(screen.queryByLabelText("Attachment")).not.toBeInTheDocument();
                });

                it("should close the sticker picker", () => {
                    expect(
                        screen.queryByText("You don't currently have any stickerpacks enabled"),
                    ).not.toBeInTheDocument();
                });
            });

            describe("when a resize to non-narrow event occurred in UIStore", () => {
                beforeEach(async () => {
                    wrapAndRender({ room }, true, false);
                    await openStickerPicker();
                    act(() => resizeCallback(UI_EVENTS.Resize, {}));
                });

                it("should close the menu", () => {
                    expect(screen.queryByLabelText("Sticker")).not.toBeInTheDocument();
                });

                it("should show the attachment button", () => {
                    expect(screen.getByLabelText("Attachment")).toBeInTheDocument();
                });

                it("should close the sticker picker", () => {
                    expect(
                        screen.queryByText("You don't currently have any stickerpacks enabled"),
                    ).not.toBeInTheDocument();
                });
            });
        });

        describe("when not replying to an event", () => {
            it("should pass the expected placeholder to SendMessageComposer", () => {
                wrapAndRender({ room });
                expect(screen.getByLabelText("Send an unencrypted message…")).toBeInTheDocument();
            });

            it("and an e2e status it should pass the expected placeholder to SendMessageComposer", () => {
                wrapAndRender({
                    room,
                    e2eStatus: E2EStatus.Normal,
                });
                expect(screen.getByLabelText("Send a message…")).toBeInTheDocument();
            });
        });

        describe("when replying to an event", () => {
            let replyToEvent: MatrixEvent;
            let props: Partial<React.ComponentProps<typeof MessageComposer>>;

            const checkPlaceholder = (expected: string) => {
                it("should pass the expected placeholder to SendMessageComposer", () => {
                    wrapAndRender(props);
                    expect(screen.getByLabelText(expected)).toBeInTheDocument();
                });
            };

            const setEncrypted = () => {
                beforeEach(() => {
                    props.e2eStatus = E2EStatus.Normal;
                });
            };

            beforeEach(() => {
                replyToEvent = mkEvent({
                    event: true,
                    type: EventType.RoomMessage,
                    user: cli.getUserId()!,
                    content: {},
                });

                props = {
                    room,
                    replyToEvent,
                };
            });

            describe("without encryption", () => {
                checkPlaceholder("Send an unencrypted reply…");
            });

            describe("with encryption", () => {
                setEncrypted();
                checkPlaceholder("Send a reply…");
            });

            describe("with a non-thread relation", () => {
                beforeEach(() => {
                    props.relation = { rel_type: "test" };
                });

                checkPlaceholder("Send an unencrypted reply…");
            });

            describe("that is a thread", () => {
                beforeEach(() => {
                    props.relation = { rel_type: THREAD_RELATION_TYPE.name };
                });

                checkPlaceholder("Reply to unencrypted thread…");

                describe("with encryption", () => {
                    setEncrypted();
                    checkPlaceholder("Reply to thread…");
                });
            });
        });

        describe("when clicking start a voice message", () => {
            beforeEach(async () => {
                wrapAndRender({ room });
                await startVoiceMessage();
                await flushPromises();
            });

            it("should try to start a voice message", () => {
                expectVoiceMessageRecordingTriggered();
            });
        });
    });

    describe("for a LocalRoom", () => {
        const localRoom = new LocalRoom("!room:example.com", cli, cli.getUserId()!);

        it("should not show the stickers button", async () => {
            wrapAndRender({ room: localRoom });
            await act(async () => {
                await userEvent.click(screen.getByLabelText("More options"));
            });
            expect(screen.queryByLabelText("Sticker")).not.toBeInTheDocument();
        });
    });
});

function wrapAndRender(
    props: Partial<React.ComponentProps<typeof MessageComposer>> = {},
    canSendMessages = true,
    narrow = false,
    tombstone?: MatrixEvent,
) {
    const mockClient = MatrixClientPeg.safeGet();
    const roomId = "myroomid";
    const room: any = props.room || {
        currentState: undefined,
        roomId,
        client: mockClient,
        getMember: function (userId: string): RoomMember {
            return new RoomMember(roomId, userId);
        },
    };

    const roomContext = {
        room,
        canSendMessages,
        tombstone,
        narrow,
        timelineRenderingType:
            props.relation?.rel_type === THREAD_RELATION_TYPE.name
                ? TimelineRenderingType.Thread
                : TimelineRenderingType.Room,
        threadId: props.relation?.event_id,
    } satisfies Partial<RoomContextType> as RoomContextType;

    const defaultProps = {
        room,
        resizeNotifier: new ResizeNotifier(),
        permalinkCreator: new RoomPermalinkCreator(room),
    };

    const getRawComponent = (componentProps = props, context = roomContext, client = mockClient) => (
        <SDKContext.Provider value={SDKContextClass.instance}>
            <MatrixClientContext.Provider value={client}>
                <ScopedRoomContextProvider {...context}>
                    <RoomUploadContextProvider threadRelation={componentProps.relation}>
                        <MessageComposer {...defaultProps} {...componentProps} />
                    </RoomUploadContextProvider>
                </ScopedRoomContextProvider>
            </MatrixClientContext.Provider>
        </SDKContext.Provider>
    );
    return {
        rawComponent: getRawComponent(props, roomContext, mockClient),
        renderResult: render(getRawComponent(props, roomContext, mockClient)),
        roomContext,
    };
}
