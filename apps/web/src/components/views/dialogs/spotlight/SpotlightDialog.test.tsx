/*
Copyright 2024 New Vector Ltd.
Copyright 2022, 2023 The Matrix.org Foundation C.I.C.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

// @vitest-environment happy-dom

import React from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
    ConnectionError,
    type IProtocol,
    type IPublicRoomsChunkRoom,
    JoinRule,
    type MatrixClient,
    MatrixEvent,
    type Room,
    RoomMember,
    RoomType,
} from "matrix-js-sdk/src/matrix";
import { KnownMembership } from "matrix-js-sdk/src/types";
import { sanitizeHtml } from "@element-hq/element-web-shared-utils";
import { cleanup, fireEvent, render, screen, waitFor } from "test-utils-rtl";
import { flushPromisesWithFakeTimers, mkRoom, stubClient } from "test-utils";

import SpotlightDialog from "./SpotlightDialog";
import { Filter } from "./Filter";
import { MatrixClientPeg } from "../../../../MatrixClientPeg";
import { LocalRoom, LOCAL_ROOM_ID_PREFIX } from "../../../../models/LocalRoom";
import { DirectoryMember, startDmOnFirstMessage } from "../../../../utils/direct-messages";
import DMRoomMap from "../../../../utils/DMRoomMap";
import SettingsStore from "../../../../settings/SettingsStore";
import { SettingLevel } from "../../../../settings/SettingLevel";
import defaultDispatcher from "../../../../dispatcher/dispatcher";
import SdkConfig from "../../../../SdkConfig";
import { Action } from "../../../../dispatcher/actions";
import { MetaSpace } from "../../../../stores/spaces";
import { SDKContextClass } from "../../../../contexts/SDKContextClass";
import EventIndexPeg from "../../../../indexing/EventIndexPeg";
import { AnswerNavigationViewModel } from "../../../../viewmodels/message-body/AnswerNavigationViewModel";
import * as Searching from "../../../../Searching";
import * as SpotlightThreadsHook from "../../../../hooks/spotlight/useSpotlightThreads";

let trackCompletedSetterCalls: Array<{ key: string; gen: number } | null> | null = null;
const wrappedSetters = new WeakMap<(next: never) => void, (next: unknown) => void>();

vi.mock("react", async (importOriginal) => {
    const actual = await importOriginal<typeof import("react")>();
    return {
        ...actual,
        useState: <T,>(initialState: T | (() => T)) => {
            const [state, setState] = actual.useState(initialState);
            if (initialState === null) {
                let wrapped = wrappedSetters.get(setState as (next: never) => void);
                if (!wrapped) {
                    wrapped = (next: unknown) => {
                        if (
                            trackCompletedSetterCalls &&
                            (next === null ||
                                (typeof next === "object" && next !== null && "key" in next && "gen" in next))
                        ) {
                            trackCompletedSetterCalls.push(next as { key: string; gen: number } | null);
                        }
                        (setState as (v: unknown) => void)(next);
                    };
                    wrappedSetters.set(setState as (next: never) => void, wrapped);
                }
                return [state, wrapped];
            }
            return [state, setState];
        },
    };
});

vi.useFakeTimers({ shouldAdvanceTime: true });

vi.mock("../../../../utils/Feedback");

vi.mock("../../../../utils/direct-messages", async () => ({
    // @ts-ignore
    ...(await vi.importActual("../../../../utils/direct-messages")),
    startDmOnFirstMessage: vi.fn(),
}));

vi.mock("../../../../dispatcher/dispatcher", () => ({
    default: {
        register: vi.fn(),
        dispatch: vi.fn(),
    },
}));

interface IUserChunkMember {
    user_id: string;
    display_name?: string;
    avatar_url?: string;
}

interface MockClientOptions {
    userId?: string;
    homeserver?: string;
    thirdPartyProtocols?: Record<string, IProtocol>;
    rooms?: IPublicRoomsChunkRoom[];
    members?: RoomMember[];
    users?: IUserChunkMember[];
}

function mockClient({
    userId = "testuser",
    homeserver = "example.tld",
    thirdPartyProtocols = {},
    rooms = [],
    members = [],
    users = [],
}: MockClientOptions = {}): MatrixClient {
    stubClient();
    const cli = MatrixClientPeg.safeGet();
    cli.getUserId = vi.fn(() => userId);
    cli.getDomain = vi.fn(() => homeserver);
    cli.getHomeserverUrl = vi.fn(() => homeserver);
    cli.getThirdpartyProtocols = vi.fn(() => Promise.resolve(thirdPartyProtocols));
    cli.publicRooms = vi.fn((options) => {
        const searchTerm = options?.filter?.generic_search_term?.toLowerCase();
        const chunk = rooms.filter(
            (it) =>
                !searchTerm ||
                it.room_id.toLowerCase().includes(searchTerm) ||
                it.name?.toLowerCase().includes(searchTerm) ||
                sanitizeHtml(it?.topic || "", { allowedTags: [] })
                    .toLowerCase()
                    .includes(searchTerm) ||
                it.canonical_alias?.toLowerCase().includes(searchTerm) ||
                it.aliases?.find((alias) => alias.toLowerCase().includes(searchTerm)),
        );
        return Promise.resolve({
            chunk,
            total_room_count_estimate: chunk.length,
        });
    });
    cli.searchUserDirectory = vi.fn(({ term, limit }) => {
        const searchTerm = term?.toLowerCase();
        const results = users.filter(
            (it) =>
                !searchTerm ||
                it.user_id.toLowerCase().includes(searchTerm) ||
                it.display_name?.toLowerCase().includes(searchTerm),
        );
        return Promise.resolve({
            results: results.slice(0, limit ?? +Infinity),
            limited: !!limit && limit < results.length,
        });
    });
    cli.getProfileInfo = vi.fn(async (userId) => {
        const member = members.find((it) => it.userId === userId);
        if (member) {
            return Promise.resolve({
                displayname: member.rawDisplayName,
                avatar_url: member.getMxcAvatarUrl(),
            });
        } else {
            return Promise.reject();
        }
    });
    cli.search = vi.fn().mockResolvedValue({ search_categories: { room_events: { results: [], highlights: [] } } });
    cli.processRoomEventsSearch = vi.fn().mockReturnValue({ results: [], highlights: [], _query: {} });
    cli.isRoomEncrypted = vi.fn().mockReturnValue(false);
    return cli;
}

describe("Spotlight Dialog", () => {
    const testPerson: IUserChunkMember = {
        user_id: "@janedoe:matrix.org",
        display_name: "Jane Doe",
        avatar_url: undefined,
    };

    const testPublicRoom: IPublicRoomsChunkRoom = {
        room_id: "!room247:matrix.org",
        name: "Room #247",
        topic: "We hope you'll have a <b>shining</b> experience!",
        world_readable: false,
        num_joined_members: 1,
        guest_can_join: false,
    };

    const testDMRoomId = "!testDM:example.com";
    const testDMUserId = "@alice:matrix.org";

    let testRoom: Room;
    let testDM: Room;
    let testLocalRoom: LocalRoom;

    let mockedClient: MatrixClient;

    beforeEach(() => {
        SdkConfig.reset();
        localStorage.clear();
        SettingsStore.reset();
        mockedClient = mockClient({ rooms: [testPublicRoom], users: [testPerson] });
        testRoom = mkRoom(mockedClient, "!test23:example.com");
        vi.mocked(testRoom.getMyMembership).mockReturnValue(KnownMembership.Join);
        testLocalRoom = new LocalRoom(LOCAL_ROOM_ID_PREFIX + "test23", mockedClient, mockedClient.getUserId()!);
        testLocalRoom.updateMyMembership(KnownMembership.Join);
        vi.mocked(mockedClient.getVisibleRooms).mockReturnValue([testRoom, testLocalRoom]);

        DMRoomMap.makeShared(mockedClient);
        vi.spyOn(DMRoomMap.shared(), "getUserIdForRoomId").mockImplementation((roomId: string) => {
            if (roomId === testDMRoomId) {
                return testDMUserId;
            }
            return undefined;
        });

        testDM = mkRoom(mockedClient, testDMRoomId);
        testDM.name = "Chat with Alice";
        vi.mocked(testDM.getMyMembership).mockReturnValue(KnownMembership.Join);

        vi.mocked(mockedClient.getVisibleRooms).mockReturnValue([testRoom, testLocalRoom, testDM]);
    });

    it("issues only one publicRooms call when cold protocol init settles to default config", async () => {
        vi.spyOn(Searching, "default").mockResolvedValue({
            results: [],
            highlights: [],
        } as never);
        let resolveProtocols!: (val: Record<string, never>) => void;
        vi.spyOn(mockedClient, "getThirdpartyProtocols").mockImplementation(
            () =>
                new Promise((resolve) => {
                    resolveProtocols = resolve;
                }),
        );
        const pubSpy = vi.spyOn(mockedClient, "publicRooms").mockResolvedValue({
            chunk: [
                {
                    room_id: "!pub-cold:example.org",
                    name: "BF16 Cold Room",
                    num_joined_members: 2,
                    world_readable: true,
                    guest_can_join: false,
                },
            ],
            total_room_count_estimate: 1,
        });
        vi.spyOn(mockedClient, "searchUserDirectory").mockResolvedValue({ results: [], limited: false });

        render(<SpotlightDialog initialText="bf16" onFinished={vi.fn()} />);
        await vi.advanceTimersByTimeAsync(350);
        for (let i = 0; i < 6; i++) {
            await vi.advanceTimersByTimeAsync(0);
            await flushPromisesWithFakeTimers();
        }
        expect(pubSpy).toHaveBeenCalledTimes(1);
        expect(screen.getByText("BF16 Cold Room")).toBeInTheDocument();

        resolveProtocols({});
        for (let i = 0; i < 6; i++) {
            await vi.advanceTimersByTimeAsync(0);
            await flushPromisesWithFakeTimers();
        }
        await vi.advanceTimersByTimeAsync(350);
        for (let i = 0; i < 6; i++) {
            await vi.advanceTimersByTimeAsync(0);
            await flushPromisesWithFakeTimers();
        }
        expect(pubSpy).toHaveBeenCalledTimes(1);
    });

    it("should not fall into a filter when the query matches nothing", async () => {
        render(<SpotlightDialog initialText="zzzznothingmatchesthis" onFinished={() => null} />);

        // Should not flash "No results found" while remote searches are still debouncing/pending
        vi.advanceTimersByTime(150);
        expect(screen.queryByText("No results found")).not.toBeInTheDocument();

        await vi.advanceTimersByTimeAsync(250);
        await flushPromisesWithFakeTimers();

        await waitFor(() => expect(screen.getByText("No results found")).toBeInTheDocument());

        fireEvent.keyDown(document.querySelector(".mx_SpotlightDialog_searchBox input")!, { key: "Enter" });

        expect(document.querySelector("div.mx_SpotlightDialog_filter")).not.toBeInTheDocument();
    });

    it("should not offer the enter shortcut on the no results entry", async () => {
        render(<SpotlightDialog initialText="zzzznothingmatchesthis" onFinished={() => null} />);

        await vi.advanceTimersByTimeAsync(350);
        await flushPromisesWithFakeTimers();

        await waitFor(() => expect(document.querySelector("#mx_SpotlightDialog_button_noResults")).toBeInTheDocument());
        const noResults = document.querySelector("#mx_SpotlightDialog_button_noResults")!;
        expect(noResults.querySelector(".mx_SpotlightDialog_enterPrompt")).not.toBeInTheDocument();

        const startChat = document.querySelector("#mx_SpotlightDialog_button_startChat")!;
        expect(startChat.querySelector(".mx_SpotlightDialog_enterPrompt")).toBeInTheDocument();
    });

    it("should expose the no results entry as an unavailable option rather than a button", async () => {
        render(<SpotlightDialog initialText="zzzznothingmatchesthis" onFinished={() => null} />);

        await vi.advanceTimersByTimeAsync(350);
        await flushPromisesWithFakeTimers();

        await waitFor(() => expect(document.querySelector("#mx_SpotlightDialog_button_noResults")).toBeInTheDocument());
        const noResults = document.querySelector("#mx_SpotlightDialog_button_noResults")!;
        expect(noResults).toHaveAttribute("aria-disabled", "true");
        expect(noResults).not.toHaveClass("mx_AccessibleButton");

        const startChat = document.querySelector("#mx_SpotlightDialog_button_startChat")!;
        expect(startChat).not.toHaveAttribute("aria-disabled");
        expect(startChat).toHaveClass("mx_AccessibleButton");
    });

    describe("should apply filters supplied via props", () => {
        it("without filter", async () => {
            render(<SpotlightDialog onFinished={() => null} />);

            const filterChip = document.querySelector("div.mx_SpotlightDialog_filter");
            expect(filterChip).not.toBeInTheDocument();
        });

        it("with public room filter", async () => {
            render(<SpotlightDialog initialFilter={Filter.PublicRooms} onFinished={() => null} />);

            // search is debounced
            vi.advanceTimersByTime(200);
            await flushPromisesWithFakeTimers();

            const filterChip = document.querySelector("div.mx_SpotlightDialog_filter")!;
            expect(filterChip).toBeInTheDocument();
            expect(filterChip.innerHTML).toContain("Public rooms");

            await waitFor(() => {
                const content = document.querySelector("#mx_SpotlightDialog_content")!;
                const options = content.querySelectorAll("li.mx_SpotlightDialog_option");
                expect(options.length).toBe(1);
                expect(options[0]!.innerHTML).toContain(testPublicRoom.name);
            });
        });

        it("with people filter", async () => {
            render(
                <SpotlightDialog
                    initialFilter={Filter.People}
                    initialText={testPerson.display_name}
                    onFinished={() => null}
                />,
            );
            // search is debounced
            vi.advanceTimersByTime(200);
            await flushPromisesWithFakeTimers();

            const filterChip = document.querySelector("div.mx_SpotlightDialog_filter")!;
            expect(filterChip).toBeInTheDocument();
            expect(filterChip.innerHTML).toContain("People");

            await waitFor(() => {
                const content = document.querySelector("#mx_SpotlightDialog_content")!;
                const options = content.querySelectorAll("li.mx_SpotlightDialog_option");
                expect(options.length).toBeGreaterThanOrEqual(1);
                expect(options[0]!.innerHTML).toContain(testPerson.display_name);
            });
        });
    });

    describe("when MSC3946 dynamic room predecessors is enabled", () => {
        beforeEach(async () => {
            await SettingsStore.setValue("feature_dynamic_room_predecessors", null, SettingLevel.DEVICE, true);
        });

        afterEach(() => {
            vi.restoreAllMocks();
        });

        it("should call getVisibleRooms with MSC3946 dynamic room predecessors", async () => {
            render(<SpotlightDialog onFinished={() => null} />);
            vi.advanceTimersByTime(200);
            await flushPromisesWithFakeTimers();
            expect(mockedClient.getVisibleRooms).toHaveBeenCalledWith(true);
        });
    });

    describe("should apply manually selected filter", () => {
        it("with public rooms", async () => {
            render(<SpotlightDialog onFinished={() => null} />);
            vi.advanceTimersByTime(200);
            await flushPromisesWithFakeTimers();

            fireEvent.click(screen.getByText("Public rooms"));
            // search is debounced
            vi.advanceTimersByTime(200);
            await flushPromisesWithFakeTimers();

            const filterChip = document.querySelector("div.mx_SpotlightDialog_filter")!;
            expect(filterChip).toBeInTheDocument();
            expect(filterChip.innerHTML).toContain("Public rooms");

            await waitFor(() => {
                const content = document.querySelector("#mx_SpotlightDialog_content")!;
                const options = content.querySelectorAll("li.mx_SpotlightDialog_option");
                expect(options.length).toBe(1);
                expect(options[0]!.innerHTML).toContain(testPublicRoom.name);
            });

            // assert that getVisibleRooms is called without MSC3946 dynamic room predecessors
            expect(mockedClient.getVisibleRooms).toHaveBeenCalledWith(false);
        });
        it("with people", async () => {
            render(<SpotlightDialog initialText={testPerson.display_name} onFinished={() => null} />);
            vi.advanceTimersByTime(200);
            await flushPromisesWithFakeTimers();

            fireEvent.click(screen.getByText("People"));

            // search is debounced
            vi.advanceTimersByTime(200);
            await flushPromisesWithFakeTimers();

            const filterChip = document.querySelector("div.mx_SpotlightDialog_filter")!;
            expect(filterChip).toBeInTheDocument();
            expect(filterChip.innerHTML).toContain("People");

            await waitFor(() => {
                const content = document.querySelector("#mx_SpotlightDialog_content")!;
                const options = content.querySelectorAll("li.mx_SpotlightDialog_option");
                expect(options.length).toBeGreaterThanOrEqual(1);
                expect(options[0]!.innerHTML).toContain(testPerson.display_name);
            });
        });
    });

    describe("should allow clearing filter manually", () => {
        it("with public room filter", async () => {
            render(<SpotlightDialog initialFilter={Filter.PublicRooms} onFinished={() => null} />);
            // search is debounced
            vi.advanceTimersByTime(200);
            await flushPromisesWithFakeTimers();

            let filterChip = document.querySelector("div.mx_SpotlightDialog_filter")!;
            expect(filterChip).toBeInTheDocument();
            expect(filterChip.innerHTML).toContain("Public rooms");

            fireEvent.click(filterChip.querySelector("div.mx_SpotlightDialog_filter--close")!);
            vi.advanceTimersByTime(200);
            await flushPromisesWithFakeTimers();

            filterChip = document.querySelector("div.mx_SpotlightDialog_filter")!;
            expect(filterChip).not.toBeInTheDocument();
        });
        it("with people filter", async () => {
            render(
                <SpotlightDialog
                    initialFilter={Filter.People}
                    initialText={testPerson.display_name}
                    onFinished={() => null}
                />,
            );
            // search is debounced
            vi.advanceTimersByTime(200);
            await flushPromisesWithFakeTimers();

            let filterChip = document.querySelector("div.mx_SpotlightDialog_filter");
            expect(filterChip).toBeInTheDocument();
            expect(filterChip!.innerHTML).toContain("People");

            fireEvent.click(filterChip!.querySelector("div.mx_SpotlightDialog_filter--close")!);
            vi.advanceTimersByTime(1);
            await flushPromisesWithFakeTimers();

            filterChip = document.querySelector("div.mx_SpotlightDialog_filter");
            expect(filterChip).not.toBeInTheDocument();
        });
    });

    describe("searching for rooms", () => {
        let options: NodeListOf<Element>;

        beforeAll(async () => {
            render(<SpotlightDialog initialText="test23" onFinished={() => null} />);
            // search is debounced
            vi.advanceTimersByTime(200);
            await flushPromisesWithFakeTimers();

            const content = document.querySelector("#mx_SpotlightDialog_content")!;
            options = content.querySelectorAll("li.mx_SpotlightDialog_option");
        });

        it("should find Rooms", () => {
            expect(options).toHaveLength(5);
            expect(options[0]!.innerHTML).toContain(testRoom.name);
        });

        it("should not find LocalRooms", () => {
            expect(options).toHaveLength(5);
            expect(options[0]!.innerHTML).not.toContain(testLocalRoom.name);
        });
    });

    it("should not filter out users sent by the server", async () => {
        vi.mocked(mockedClient.searchUserDirectory).mockResolvedValue({
            results: [
                { user_id: "@user1:server", display_name: "User Alpha", avatar_url: "mxc://1/avatar" },
                { user_id: "@user2:server", display_name: "User Beta", avatar_url: "mxc://2/avatar" },
            ],
            limited: false,
        });

        render(<SpotlightDialog initialFilter={Filter.People} initialText="Alpha" onFinished={() => null} />);
        // search is debounced
        vi.advanceTimersByTime(200);
        await flushPromisesWithFakeTimers();

        await waitFor(() => {
            const content = document.querySelector("#mx_SpotlightDialog_content")!;
            const options = content.querySelectorAll("li.mx_SpotlightDialog_option");
            expect(options.length).toBeGreaterThanOrEqual(2);
            expect(options[0]).toHaveTextContent("User Alpha");
            expect(options[1]).toHaveTextContent("User Beta");
        });
    });

    it("should not filter out users sent by the server even if a local suggestion gets filtered out", async () => {
        const member = new RoomMember(testRoom.roomId, testPerson.user_id);
        member.name = member.rawDisplayName = testPerson.display_name!;
        member.getMxcAvatarUrl = vi.fn().mockReturnValue("mxc://0/avatar");
        vi.mocked(testRoom.getJoinedMembers).mockReturnValue([member]);
        vi.mocked(mockedClient.searchUserDirectory).mockResolvedValue({
            results: [
                { user_id: "@janedoe:matrix.org", display_name: "User Alpha", avatar_url: "mxc://1/avatar" },
                { user_id: "@johndoe:matrix.org", display_name: "User Beta", avatar_url: "mxc://2/avatar" },
            ],
            limited: false,
        });

        render(<SpotlightDialog initialFilter={Filter.People} initialText="Beta" onFinished={() => null} />);
        // search is debounced
        vi.advanceTimersByTime(200);
        await flushPromisesWithFakeTimers();

        await waitFor(() => {
            const content = document.querySelector("#mx_SpotlightDialog_content")!;
            const options = content.querySelectorAll("li.mx_SpotlightDialog_option");
            expect(options.length).toBeGreaterThanOrEqual(2);
            expect(options[0]).toHaveTextContent(testPerson.display_name!);
            expect(options[1]).toHaveTextContent("User Beta");
        });
    });

    it("show non-matching query members with DMs if they are present in the server search results", async () => {
        vi.mocked(mockedClient.searchUserDirectory).mockResolvedValue({
            results: [
                { user_id: testDMUserId, display_name: "Alice Wonder", avatar_url: "mxc://1/avatar" },
                { user_id: "@bob:matrix.org", display_name: "Bob Wonder", avatar_url: "mxc://2/avatar" },
            ],
            limited: false,
        });
        render(
            <SpotlightDialog initialFilter={Filter.People} initialText="Something Wonder" onFinished={() => null} />,
        );
        // search is debounced
        vi.advanceTimersByTime(200);
        await flushPromisesWithFakeTimers();

        await waitFor(() => {
            const content = document.querySelector("#mx_SpotlightDialog_content")!;
            const options = content.querySelectorAll("li.mx_SpotlightDialog_option");
            expect(options.length).toBeGreaterThanOrEqual(2);
            expect(options[0]).toHaveTextContent(testDMUserId);
            expect(options[1]).toHaveTextContent("Bob Wonder");
        });
    });

    it("don't sort the order of users sent by the server", async () => {
        const serverList = [
            { user_id: "@user2:server", display_name: "User Beta", avatar_url: "mxc://2/avatar" },
            { user_id: "@user1:server", display_name: "User Alpha", avatar_url: "mxc://1/avatar" },
        ];
        vi.mocked(mockedClient.searchUserDirectory).mockResolvedValue({
            results: serverList,
            limited: false,
        });

        render(<SpotlightDialog initialFilter={Filter.People} initialText="User" onFinished={() => null} />);
        // search is debounced
        vi.advanceTimersByTime(200);
        await flushPromisesWithFakeTimers();

        await waitFor(() => {
            const content = document.querySelector("#mx_SpotlightDialog_content")!;
            const options = content.querySelectorAll("li.mx_SpotlightDialog_option");
            expect(options.length).toBeGreaterThanOrEqual(2);
            expect(options[0]).toHaveTextContent("User Beta");
            expect(options[1]).toHaveTextContent("User Alpha");
        });
    });

    it("should start a DM when clicking a person", async () => {
        render(
            <SpotlightDialog
                initialFilter={Filter.People}
                initialText={testPerson.display_name}
                onFinished={() => null}
            />,
        );

        vi.advanceTimersByTime(200);
        await flushPromisesWithFakeTimers();

        let options: NodeListOf<Element> | undefined;
        await waitFor(() => {
            options = document.querySelectorAll("li.mx_SpotlightDialog_option");
            expect(options.length).toBeGreaterThanOrEqual(1);
            expect(options[0]!.innerHTML).toContain(testPerson.display_name);
        });

        fireEvent.click(options![0]!);
        expect(startDmOnFirstMessage).toHaveBeenCalledWith(mockedClient, [new DirectoryMember(testPerson)]);
    });

    it("should pass via of the server being explored when joining room from directory", async () => {
        SdkConfig.put({
            room_directory: {
                servers: ["example.tld"],
            },
        });
        localStorage.setItem("mx_last_room_directory_server", "example.tld");

        render(<SpotlightDialog initialFilter={Filter.PublicRooms} onFinished={() => null} />);

        vi.advanceTimersByTime(200);
        await flushPromisesWithFakeTimers();

        let options: NodeListOf<Element> | undefined;
        await waitFor(() => {
            const content = document.querySelector("#mx_SpotlightDialog_content")!;
            options = content.querySelectorAll("li.mx_SpotlightDialog_option");
            expect(options.length).toBe(1);
            expect(options[0]!.innerHTML).toContain(testPublicRoom.name);
        });

        vi.mocked(defaultDispatcher.dispatch).mockClear();

        fireEvent.click(options![0]!.querySelector("[role='button']")!);
        expect(defaultDispatcher.dispatch).toHaveBeenCalledTimes(1);
        expect(defaultDispatcher.dispatch).toHaveBeenCalledWith(
            expect.objectContaining({
                action: "view_room",
                room_id: testPublicRoom.room_id,
                via_servers: ["example.tld"],
            }),
        );
    });

    describe("nsfw public rooms filter", () => {
        const nsfwNameRoom: IPublicRoomsChunkRoom = {
            room_id: "@room1:matrix.org",
            name: "Room 1 [NSFW]",
            topic: undefined,
            world_readable: false,
            num_joined_members: 1,
            guest_can_join: false,
        };

        const nsfwTopicRoom: IPublicRoomsChunkRoom = {
            room_id: "@room2:matrix.org",
            name: "Room 2",
            topic: "A room with a topic that includes nsfw",
            world_readable: false,
            num_joined_members: 1,
            guest_can_join: false,
        };

        const potatoRoom: IPublicRoomsChunkRoom = {
            room_id: "@room3:matrix.org",
            name: "Potato Room 3",
            topic: "Room where we discuss potatoes",
            world_readable: false,
            num_joined_members: 1,
            guest_can_join: false,
        };

        beforeEach(async () => {
            mockedClient = mockClient({ rooms: [nsfwNameRoom, nsfwTopicRoom, potatoRoom], users: [testPerson] });
            await SettingsStore.setValue("SpotlightSearch.showNsfwPublicRooms", null, SettingLevel.DEVICE, false);
        });

        it("does not display rooms with nsfw keywords in results when showNsfwPublicRooms is falsy", async () => {
            render(<SpotlightDialog initialFilter={Filter.PublicRooms} onFinished={() => null} />);

            // search is debounced
            vi.advanceTimersByTime(200);
            await flushPromisesWithFakeTimers();

            await waitFor(() => {
                expect(screen.getByText(potatoRoom.name!)).toBeInTheDocument();
                expect(screen.queryByText(nsfwTopicRoom.name!)).not.toBeInTheDocument();
                expect(screen.queryByText(nsfwNameRoom.name!)).not.toBeInTheDocument();
            });
        });

        it("displays rooms with nsfw keywords in results when showNsfwPublicRooms is truthy", async () => {
            await SettingsStore.setValue("SpotlightSearch.showNsfwPublicRooms", null, SettingLevel.DEVICE, true);
            render(<SpotlightDialog initialFilter={Filter.PublicRooms} onFinished={() => null} />);

            // search is debounced
            vi.advanceTimersByTime(200);
            await flushPromisesWithFakeTimers();

            await waitFor(() => {
                expect(screen.getByText(nsfwTopicRoom.name!)).toBeInTheDocument();
                expect(screen.getByText(nsfwNameRoom.name!)).toBeInTheDocument();
                expect(screen.getByText(potatoRoom.name!)).toBeInTheDocument();
            });
        });
    });

    it("should show error if /publicRooms API failed", async () => {
        vi.mocked(mockedClient.publicRooms).mockRejectedValue(new ConnectionError("Failed to fetch"));
        render(<SpotlightDialog initialFilter={Filter.PublicRooms} onFinished={() => null} />);

        vi.advanceTimersByTime(200);
        await flushPromisesWithFakeTimers();

        await waitFor(() => expect(screen.getByText("Failed to query public rooms")).toBeInTheDocument());
    });

    describe("knock rooms", () => {
        const knockRoom: IPublicRoomsChunkRoom = {
            guest_can_join: false,
            join_rule: JoinRule.Knock,
            num_joined_members: 0,
            room_id: "some-room-id",
            world_readable: false,
        };

        const viewRoomParams = {
            action: Action.ViewRoom,
            metricsTrigger: "WebUnifiedSearch",
            metricsViaKeyboard: false,
            room_alias: undefined,
            room_id: knockRoom.room_id,
            should_peek: false,
            via_servers: ["example.tld"],
        };

        beforeEach(() => (mockedClient = mockClient({ rooms: [knockRoom] })));

        describe("when disabling feature", () => {
            beforeEach(async () => {
                await SettingsStore.setValue("feature_ask_to_join", null, SettingLevel.DEVICE, false);

                render(<SpotlightDialog initialFilter={Filter.PublicRooms} onFinished={() => {}} />);

                // search is debounced
                vi.advanceTimersByTime(200);
                await flushPromisesWithFakeTimers();

                fireEvent.click(await screen.findByRole("button", { name: "View" }));
            });

            it("should not skip to auto join", async () => {
                expect(defaultDispatcher.dispatch).toHaveBeenCalledWith({ ...viewRoomParams, auto_join: true });
            });

            it("should not prompt ask to join", async () => {
                expect(defaultDispatcher.dispatch).not.toHaveBeenCalledWith({ action: Action.PromptAskToJoin });
            });
        });

        describe("when enabling feature", () => {
            beforeEach(async () => {
                await SettingsStore.setValue("feature_ask_to_join", null, SettingLevel.DEVICE, true);
                vi.spyOn(mockedClient, "getRoom").mockReturnValue(null);

                render(<SpotlightDialog initialFilter={Filter.PublicRooms} onFinished={() => {}} />);

                await waitFor(() => expect(screen.getByRole("button", { name: "Ask to join" })).toBeInTheDocument());
                fireEvent.click(screen.getByRole("button", { name: "Ask to join" }));
            });

            it("should skip to auto join", async () => {
                expect(defaultDispatcher.dispatch).toHaveBeenCalledWith({ ...viewRoomParams, auto_join: false });
            });

            it("should prompt ask to join", async () => {
                expect(defaultDispatcher.dispatch).toHaveBeenCalledWith({ action: Action.PromptAskToJoin });
            });
        });
    });

    it("should allow jumping into message search", async () => {
        const onFinished = vi.fn();
        render(<SpotlightDialog initialText="search term" onFinished={onFinished} />);
        vi.advanceTimersByTime(350);
        await flushPromisesWithFakeTimers();

        fireEvent.click(document.querySelector("#mx_SpotlightDialog_button_searchMessages")!);

        expect(onFinished).not.toHaveBeenCalled();
        expect(document.querySelector("div.mx_SpotlightDialog_filter")).toHaveTextContent("Messages");
    });

    describe("keyboard prompt filter and query checks", () => {
        it("should show left and right arrow keys in keyboard hint when filter is null and no query", async () => {
            render(<SpotlightDialog onFinished={() => null} />);
            vi.advanceTimersByTime(200);
            await flushPromisesWithFakeTimers();

            const keyboardPrompt = document.querySelector("#mx_SpotlightDialog_keyboardPrompt");
            expect(keyboardPrompt).toBeInTheDocument();
            expect(keyboardPrompt?.textContent).toContain("←");
            expect(keyboardPrompt?.textContent).toContain("→");
        });

        it("should not show left and right arrow keys in keyboard hint when filter is set", async () => {
            render(<SpotlightDialog initialFilter={Filter.People} onFinished={() => null} />);
            vi.advanceTimersByTime(200);
            await flushPromisesWithFakeTimers();

            const keyboardPrompt = document.querySelector("#mx_SpotlightDialog_keyboardPrompt");
            expect(keyboardPrompt).toBeInTheDocument();
            expect(keyboardPrompt?.textContent).not.toContain("←");
            expect(keyboardPrompt?.textContent).not.toContain("→");
        });

        it("should not show left and right arrow keys in keyboard hint when query is present", async () => {
            render(<SpotlightDialog initialText="test query" onFinished={() => null} />);
            vi.advanceTimersByTime(200);
            await flushPromisesWithFakeTimers();

            const keyboardPrompt = document.querySelector("#mx_SpotlightDialog_keyboardPrompt");
            expect(keyboardPrompt).toBeInTheDocument();
            expect(keyboardPrompt?.textContent).not.toContain("←");
            expect(keyboardPrompt?.textContent).not.toContain("→");
        });
    });

    describe("metaspaces", () => {
        beforeEach(() => {
            vi.spyOn(SDKContextClass.instance.spaceStore, "enabledMetaSpaces", "get").mockReturnValue([
                MetaSpace.Home,
                MetaSpace.Orphans,
            ]);
            vi.spyOn(mockedClient, "isVersionSupported").mockImplementation(() => new Promise(() => {}));
        });

        it("should show Home metaspace", async () => {
            const onFinished = vi.fn();
            const { asFragment, container } = render(
                <SpotlightDialog initialText={MetaSpace.Home.split("-")[0]} onFinished={onFinished} />,
            );
            await waitFor(() =>
                expect(container.querySelector(".mx_SpotlightDialog_metaspaceResult")).toBeInTheDocument(),
            );
            expect(asFragment()).toMatchSnapshot();
        });
    });

    describe("unified all-scopes search and empty-input threads", () => {
        afterEach(() => {
            cleanup();
            vi.restoreAllMocks();
        });
        it("searches all scopes by default, caps sections at 4, deduplicates joined public rooms, and drills down via See all", async () => {
            const publicRooms: IPublicRoomsChunkRoom[] = [
                {
                    room_id: testRoom.roomId,
                    name: "Joined Public BF16",
                    num_joined_members: 10,
                    world_readable: true,
                    guest_can_join: false,
                },
                ...Array.from({ length: 5 }, (_, i) => ({
                    room_id: `!pub-bf16-${i}:example.tld`,
                    name: `Public BF16 Room ${i}`,
                    num_joined_members: 5 + i,
                    world_readable: true,
                    guest_can_join: false,
                })),
                ...Array.from({ length: 5 }, (_, i) => ({
                    room_id: `!pub-space-bf16-${i}:example.tld`,
                    name: `BF16 Open Space ${i}`,
                    num_joined_members: 12 + i,
                    world_readable: true,
                    guest_can_join: false,
                    room_type: RoomType.Space,
                })),
            ];

            vi.mocked(mockedClient.doesServerSupportUnstableFeature).mockResolvedValue(true);
            vi.mocked(mockedClient.publicRooms).mockImplementation((opts) => {
                const roomTypes = opts?.filter?.room_types;
                const chunk = roomTypes
                    ? publicRooms.filter((r) => roomTypes.includes((r.room_type as RoomType | undefined) ?? null))
                    : publicRooms;
                return Promise.resolve({
                    chunk,
                    total_room_count_estimate: chunk.length,
                });
            });
            vi.mocked(mockedClient.searchUserDirectory).mockResolvedValue({
                results: Array.from({ length: 5 }, (_, i) => ({
                    user_id: `@ben${i}:example.tld`,
                    display_name: `Ben BF16 Foster ${i}`,
                })),
                limited: false,
            });

            const eventSearchSpy = vi.spyOn(Searching, "default").mockResolvedValue({
                results: Array.from({ length: 5 }, (_, i) => ({
                    rank: i + 1,
                    context: {
                        getEvent: () =>
                            ({
                                getId: () => `$msg-${i}`,
                                getRoomId: () => testRoom.roomId,
                                getTs: () => 1000 + i,
                                getSender: () => "@alice:example.tld",
                                sender: { rawDisplayName: "Alice" },
                                getContent: () => ({ body: `BF16 message ${i}` }),
                            }) as never,
                    } as never,
                })),
                highlights: ["BF16"],
                next_batch: "next-batch-token",
            });

            const onFinished = vi.fn();
            render(<SpotlightDialog initialText="bf16" onFinished={onFinished} />);

            await vi.advanceTimersByTimeAsync(350);
            await flushPromisesWithFakeTimers();

            // Single /publicRooms call with both null and m.space
            expect(mockedClient.publicRooms).toHaveBeenCalledTimes(1);
            expect(mockedClient.publicRooms).toHaveBeenCalledWith(
                expect.objectContaining({
                    filter: expect.objectContaining({
                        generic_search_term: "bf16",
                        room_types: [null, RoomType.Space],
                    }),
                }),
            );
            expect(eventSearchSpy).toHaveBeenCalledWith(mockedClient, "bf16", undefined, expect.any(AbortSignal));

            // Messages capped at 4 and render sender, room name, and <mark> highlight
            const messageButtons = document.querySelectorAll('li[id^="mx_SpotlightDialog_button_message_"]');
            expect(messageButtons).toHaveLength(4);
            expect(messageButtons[0].querySelector("mark.mx_SpotlightDialog_highlight")).toHaveTextContent("BF16");
            expect(messageButtons[0]).toHaveTextContent("Alice");
            expect(messageButtons[0]).toHaveTextContent("My room");

            // Public rooms capped at 4 and joined room deduplicated
            const publicRoomsSection = document.querySelector(
                '[aria-labelledby="mx_SpotlightDialog_section_publicRooms"]',
            )!;
            expect(publicRoomsSection.querySelectorAll('li[id^="mx_SpotlightDialog_button_result_"]')).toHaveLength(4);
            expect(screen.getByText("Public BF16 Room 0")).toBeInTheDocument();
            expect(screen.queryByText("Joined Public BF16")).not.toBeInTheDocument();

            // Public spaces & People capped at 4 in unfiltered mode
            const publicSpacesSection = document.querySelector(
                '[aria-labelledby="mx_SpotlightDialog_section_publicSpaces"]',
            )!;
            expect(publicSpacesSection.querySelectorAll('li[id^="mx_SpotlightDialog_button_result_"]')).toHaveLength(4);
            expect(screen.getByText("BF16 Open Space 0")).toBeInTheDocument();

            const peopleSuggestionsSection = document.querySelector(
                '[aria-labelledby="mx_SpotlightDialog_section_suggestions"]',
            )!;
            expect(
                peopleSuggestionsSection.querySelectorAll('li[id^="mx_SpotlightDialog_button_result_"]'),
            ).toHaveLength(4);
            expect(screen.getByText("Ben BF16 Foster 0")).toBeInTheDocument();

            // Click "See all" on Messages to enter Filter.Messages
            const messagesSection = document.querySelector(".mx_SpotlightDialog_messages")!;
            fireEvent.click(messagesSection.querySelector(".mx_SpotlightDialog_seeAll")!);
            await flushPromisesWithFakeTimers();

            expect(document.querySelector("div.mx_SpotlightDialog_filter")).toHaveTextContent("Messages");
            expect(document.querySelectorAll('li[id^="mx_SpotlightDialog_button_message_"]')).toHaveLength(5);
            expect(document.querySelector("#mx_SpotlightDialog_button_loadMoreMessages")).toBeInTheDocument();

            // Clear Messages chip via close button -> restores unified results
            fireEvent.click(document.querySelector(".mx_SpotlightDialog_filter--close")!);
            await vi.advanceTimersByTimeAsync(300);
            await flushPromisesWithFakeTimers();
            expect(document.querySelector("div.mx_SpotlightDialog_filter")).not.toBeInTheDocument();
            await waitFor(() => expect(screen.getByText("Public BF16 Room 0")).toBeInTheDocument());

            // Click "See all" on Public rooms -> enters Filter.PublicRooms
            fireEvent.click(
                document
                    .querySelector('[aria-labelledby="mx_SpotlightDialog_section_publicRooms"]')!
                    .querySelector(".mx_SpotlightDialog_seeAll")!,
            );
            await flushPromisesWithFakeTimers();
            expect(document.querySelector("div.mx_SpotlightDialog_filter")).toHaveTextContent("Public rooms");
            expect(document.querySelector<HTMLInputElement>(".mx_SpotlightDialog_searchBox input")!.value).toBe("bf16");

            // Clear filter, then click "See all" on Public spaces & People (verifying query retention and 5-row expansion)
            fireEvent.click(document.querySelector(".mx_SpotlightDialog_filter--close")!);
            await vi.advanceTimersByTimeAsync(300);
            await flushPromisesWithFakeTimers();
            await waitFor(() =>
                expect(
                    document.querySelector('[aria-labelledby="mx_SpotlightDialog_section_publicSpaces"]'),
                ).toBeInTheDocument(),
            );
            fireEvent.click(
                document
                    .querySelector('[aria-labelledby="mx_SpotlightDialog_section_publicSpaces"]')!
                    .querySelector(".mx_SpotlightDialog_seeAll")!,
            );
            await vi.advanceTimersByTimeAsync(300);
            await flushPromisesWithFakeTimers();
            expect(document.querySelector("div.mx_SpotlightDialog_filter")).toHaveTextContent("Public spaces");
            expect(document.querySelector<HTMLInputElement>(".mx_SpotlightDialog_searchBox input")!.value).toBe("bf16");
            await waitFor(() =>
                expect(
                    document
                        .querySelector('[aria-labelledby="mx_SpotlightDialog_section_publicRooms"]')!
                        .querySelectorAll('li[id^="mx_SpotlightDialog_button_result_"]'),
                ).toHaveLength(5),
            );

            fireEvent.click(document.querySelector(".mx_SpotlightDialog_filter--close")!);
            await vi.advanceTimersByTimeAsync(300);
            await flushPromisesWithFakeTimers();
            await waitFor(() =>
                expect(
                    document.querySelector('[aria-labelledby="mx_SpotlightDialog_section_suggestions"]'),
                ).toBeInTheDocument(),
            );
            fireEvent.click(
                document
                    .querySelector('[aria-labelledby="mx_SpotlightDialog_section_suggestions"]')!
                    .querySelector(".mx_SpotlightDialog_seeAll")!,
            );
            await vi.advanceTimersByTimeAsync(250);
            await flushPromisesWithFakeTimers();
            expect(document.querySelector("div.mx_SpotlightDialog_filter")).toHaveTextContent("People");
            expect(document.querySelector<HTMLInputElement>(".mx_SpotlightDialog_searchBox input")!.value).toBe("bf16");
            expect(
                document
                    .querySelector('[aria-labelledby="mx_SpotlightDialog_section_suggestions"]')!
                    .querySelectorAll('li[id^="mx_SpotlightDialog_button_result_"]'),
            ).toHaveLength(5);

            // Click a message result -> ViewRoom with event_id + onFinished
            fireEvent.click(document.querySelector(".mx_SpotlightDialog_filter--close")!);
            await vi.advanceTimersByTimeAsync(350);
            await flushPromisesWithFakeTimers();
            await waitFor(() =>
                expect(document.getElementById("mx_SpotlightDialog_button_message_$msg-0")).toBeInTheDocument(),
            );
            fireEvent.click(document.getElementById("mx_SpotlightDialog_button_message_$msg-0")!);
            expect(defaultDispatcher.dispatch).toHaveBeenCalledWith(
                expect.objectContaining({
                    action: Action.ViewRoom,
                    room_id: testRoom.roomId,
                    event_id: "$msg-0",
                    highlighted: true,
                    scroll_into_view: true,
                }),
            );
            expect(onFinished).toHaveBeenCalled();
        });

        it("supports Load more pagination in Filter.Messages", async () => {
            const initialRes = {
                results: [
                    {
                        rank: 1,
                        context: {
                            getEvent: () =>
                                ({
                                    getId: () => "$m1",
                                    getRoomId: () => testRoom.roomId,
                                    getTs: () => 1000,
                                    getSender: () => "@alice:example.tld",
                                    getContent: () => ({ body: "bf16 first" }),
                                }) as never,
                        } as never,
                    },
                ],
                highlights: ["bf16"],
                next_batch: "b2",
            };
            const nextRes = {
                results: [
                    ...initialRes.results,
                    {
                        rank: 2,
                        context: {
                            getEvent: () =>
                                ({
                                    getId: () => "$m2",
                                    getRoomId: () => testRoom.roomId,
                                    getTs: () => 2000,
                                    getSender: () => "@alice:example.tld",
                                    getContent: () => ({ body: "bf16 second" }),
                                }) as never,
                        } as never,
                    },
                ],
                highlights: ["bf16"],
            };

            vi.spyOn(Searching, "default").mockResolvedValue(initialRes);
            const paginateSpy = vi.spyOn(Searching, "searchPagination").mockResolvedValue(nextRes);

            render(<SpotlightDialog initialText="bf16" initialFilter={Filter.Messages} onFinished={() => {}} />);
            await vi.advanceTimersByTimeAsync(350);
            await flushPromisesWithFakeTimers();

            await waitFor(() =>
                expect(document.getElementById("mx_SpotlightDialog_button_loadMoreMessages")).toBeInTheDocument(),
            );
            const loadMoreBtn = document.getElementById("mx_SpotlightDialog_button_loadMoreMessages")!;
            fireEvent.click(loadMoreBtn);
            await flushPromisesWithFakeTimers();

            expect(paginateSpy).toHaveBeenCalledWith(
                mockedClient,
                expect.objectContaining({ ...initialRes, abortSignal: expect.any(AbortSignal) }),
            );
            await waitFor(() =>
                expect(document.querySelectorAll('li[id^="mx_SpotlightDialog_button_message_"]')).toHaveLength(2),
            );
        });

        it("isolates message search errors while still rendering other scopes and shows Web E2EE notice", async () => {
            vi.spyOn(mockedClient, "isRoomEncrypted").mockReturnValue(true);
            vi.spyOn(Searching, "default").mockRejectedValue(new Error("500"));
            vi.mocked(mockedClient.publicRooms).mockResolvedValue({
                chunk: [
                    {
                        room_id: "!pub:example.tld",
                        name: "BF16 Public",
                        num_joined_members: 3,
                        world_readable: true,
                        guest_can_join: false,
                    },
                ],
                total_room_count_estimate: 1,
            });

            render(<SpotlightDialog initialText="bf16" onFinished={() => {}} />);
            await vi.advanceTimersByTimeAsync(350);
            await flushPromisesWithFakeTimers();

            await waitFor(() => expect(screen.getByText("Failed to query messages")).toBeInTheDocument());
            expect(screen.getByText("Encrypted rooms are not searched in the browser.")).toBeInTheDocument();
            expect(screen.getByText("BF16 Public")).toBeInTheDocument();
        });

        it("renders empty-input Threads at the top with Unread/Read split, fires 0 remote calls, and opens thread on click", async () => {
            const rootEv = { getId: () => "$root1" } as never;
            const latestEv = { getId: () => "$reply1" } as never;
            vi.spyOn(SpotlightThreadsHook, "useSpotlightThreads").mockReturnValue({
                unreadCount: 1,
                threads: [
                    {
                        thread: { id: "$root1" } as never,
                        room: testRoom,
                        rootEvent: rootEv,
                        latestEvent: latestEv,
                        unread: true,
                        rootPreview: "Initial question",
                        latestPreview: "Bot: Unread reply",
                        timeLabel: "1m",
                        decoration: {
                            hasAnyNotificationOrActivity: true,
                            isMention: false,
                            isNotification: true,
                            isActivityNotification: false,
                            hasUnreadCount: true,
                            count: 1,
                            muted: false,
                            isUnsentMessage: false,
                            invited: false,
                        },
                    },
                    ...Array.from({ length: 5 }, (_, i) => ({
                        thread: { id: `$read-${i}` } as never,
                        room: testRoom,
                        rootEvent: rootEv,
                        latestEvent: latestEv,
                        unread: false,
                        rootPreview: `Read root ${i}`,
                        latestPreview: `Bot: Read reply ${i}`,
                        timeLabel: "5m",
                        decoration: null,
                    })),
                ],
            });

            const eventSearchSpy = vi.spyOn(Searching, "default");
            const onFinished = vi.fn();
            render(<SpotlightDialog onFinished={onFinished} />);
            vi.advanceTimersByTime(500);
            await flushPromisesWithFakeTimers();

            // Zero remote calls in empty state
            expect(mockedClient.publicRooms).not.toHaveBeenCalled();
            expect(mockedClient.searchUserDirectory).not.toHaveBeenCalled();
            expect(mockedClient.getProfileInfo).not.toHaveBeenCalled();
            expect(eventSearchSpy).not.toHaveBeenCalled();

            // Threads section is at the very top above Recently viewed
            const sections = Array.from(
                document.querySelectorAll("#mx_SpotlightDialog_content > .mx_SpotlightDialog_section"),
            );
            expect(sections[0]).toHaveClass("mx_SpotlightDialog_threads");
            expect(screen.getByText("Unread (1)")).toBeInTheDocument();
            expect(screen.getByText("Read · Recent replies")).toBeInTheDocument();

            // Initially capped at 5 rows, expandable via Show all (6) and collapsible via Show less
            expect(document.querySelectorAll('li[id^="mx_SpotlightDialog_button_thread_"]')).toHaveLength(5);
            fireEvent.click(screen.getByText("Show all (6)"));
            expect(document.querySelectorAll('li[id^="mx_SpotlightDialog_button_thread_"]')).toHaveLength(6);
            fireEvent.click(screen.getByText("Show less"));
            expect(document.querySelectorAll('li[id^="mx_SpotlightDialog_button_thread_"]')).toHaveLength(5);

            // Click unread thread -> ViewRoom with deferred ShowThread
            fireEvent.click(document.getElementById("mx_SpotlightDialog_button_thread_$root1")!);
            expect(defaultDispatcher.dispatch).toHaveBeenCalledWith(
                expect.objectContaining({
                    action: Action.ViewRoom,
                    room_id: testRoom.roomId,
                    deferred_action: expect.objectContaining({
                        action: Action.ShowThread,
                        rootEvent: rootEv,
                        initialEvent: latestEv,
                        highlighted: true,
                        scrollIntoView: true,
                    }),
                }),
            );
            expect(onFinished).toHaveBeenCalled();
        });

        it("isolates People (userDirectory) errors while other scopes still render", async () => {
            vi.mocked(mockedClient.searchUserDirectory).mockRejectedValue(new Error("Directory 500"));
            vi.mocked(mockedClient.publicRooms).mockResolvedValue({
                chunk: [
                    {
                        room_id: "!pub:example.tld",
                        name: "BF16 Public",
                        num_joined_members: 3,
                        world_readable: true,
                        guest_can_join: false,
                    },
                ],
                total_room_count_estimate: 1,
            });

            render(<SpotlightDialog initialText="bf16" onFinished={() => {}} />);
            await vi.advanceTimersByTimeAsync(350);
            await flushPromisesWithFakeTimers();

            await waitFor(() => expect(screen.getByText("Failed to query people")).toBeInTheDocument());
            expect(screen.getByText("BF16 Public")).toBeInTheDocument();
        });

        it("enforces 50-row section limit, clears Filter.Messages via Backspace on empty input, and activates message via Enter", async () => {
            vi.spyOn(Searching, "default").mockResolvedValue({
                results: Array.from({ length: 55 }, (_, i) => ({
                    rank: i + 1,
                    context: {
                        getEvent: () =>
                            ({
                                getId: () => `$m50-${i}`,
                                getRoomId: () => testRoom.roomId,
                                getTs: () => 1000 + i,
                                getSender: () => "@alice:example.tld",
                                getContent: () => ({ body: `bf16 match ${i}` }),
                            }) as never,
                    } as never,
                })),
                highlights: ["bf16"],
            });

            const onFinished = vi.fn();
            render(<SpotlightDialog initialText="bf16" initialFilter={Filter.Messages} onFinished={onFinished} />);
            await vi.advanceTimersByTimeAsync(350);
            await flushPromisesWithFakeTimers();

            await waitFor(() =>
                expect(document.querySelectorAll('li[id^="mx_SpotlightDialog_button_message_"]')).toHaveLength(50),
            );
            await waitFor(() =>
                expect(document.getElementById("mx_SpotlightDialog_button_message_$m50-0")).toHaveAttribute(
                    "aria-selected",
                    "true",
                ),
            );

            // Enter activates the selected message option via keyboard
            const input = document.querySelector<HTMLInputElement>(".mx_SpotlightDialog_searchBox input")!;
            fireEvent.keyDown(input, { key: "Enter" });
            expect(defaultDispatcher.dispatch).toHaveBeenCalledWith(
                expect.objectContaining({
                    action: Action.ViewRoom,
                    room_id: testRoom.roomId,
                    event_id: "$m50-0",
                    highlighted: true,
                    scroll_into_view: true,
                }),
            );

            // Clear input and press Backspace -> clears Filter.Messages
            fireEvent.change(input, { target: { value: "" } });
            fireEvent.keyDown(input, { key: "Backspace" });
            expect(document.querySelector("div.mx_SpotlightDialog_filter")).not.toBeInTheDocument();
        });

        it("keeps existing message rows visible and shows error inline when pagination fails", async () => {
            const page1Results = {
                results: [
                    {
                        rank: 1,
                        context: {
                            getEvent: () =>
                                ({
                                    getId: () => "$msg-page1-0",
                                    getRoomId: () => testRoom.roomId,
                                    getTs: () => 2000,
                                    getSender: () => "@alice:example.tld",
                                    getContent: () => ({ body: "bf16 page 1 match" }),
                                }) as never,
                        } as never,
                    },
                ],
                highlights: ["bf16"],
                next_batch: "next-batch-token",
            };
            vi.spyOn(Searching, "default").mockResolvedValue(page1Results as never);
            const paginationSpy = vi
                .spyOn(Searching, "searchPagination")
                .mockRejectedValue(new Error("pagination failed"));

            render(<SpotlightDialog initialText="bf16" initialFilter={Filter.Messages} onFinished={vi.fn()} />);
            await vi.advanceTimersByTimeAsync(350);
            await flushPromisesWithFakeTimers();

            const firstRow = await waitFor(() => {
                const el = document.getElementById("mx_SpotlightDialog_button_message_$msg-page1-0");
                expect(el).toBeInTheDocument();
                return el!;
            });
            const loadMoreBtn = document.getElementById("mx_SpotlightDialog_button_loadMoreMessages")!;
            expect(loadMoreBtn).toBeInTheDocument();

            fireEvent.click(loadMoreBtn);
            await vi.advanceTimersByTimeAsync(0);
            await flushPromisesWithFakeTimers();

            expect(paginationSpy).toHaveBeenCalledTimes(1);
            await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Failed to query messages"));
            expect(firstRow).toBeInTheDocument();
            expect(firstRow).toHaveTextContent(/bf16 page 1 match/);
        });

        it("aborts in-flight searches on query clear or unmount and fires 0 remote calls for whitespace", async () => {
            const signals: AbortSignal[] = [];
            vi.spyOn(Searching, "default").mockImplementation((_cli, _term, _roomId, signal) => {
                if (signal) signals.push(signal);
                return new Promise(() => {});
            });

            const { unmount } = render(<SpotlightDialog initialText="   " onFinished={() => {}} />);
            await vi.advanceTimersByTimeAsync(400);
            expect(mockedClient.publicRooms).not.toHaveBeenCalled();
            expect(mockedClient.searchUserDirectory).not.toHaveBeenCalled();
            expect(mockedClient.getProfileInfo).not.toHaveBeenCalled();
            expect(signals).toHaveLength(0);

            const input = document.querySelector<HTMLInputElement>(".mx_SpotlightDialog_searchBox input")!;
            fireEvent.change(input, { target: { value: "bf16" } });
            await vi.advanceTimersByTimeAsync(350);
            expect(signals).toHaveLength(1);
            expect(signals[0].aborted).toBe(false);

            // Clearing query to empty aborts in-flight search
            fireEvent.change(input, { target: { value: "" } });
            expect(signals[0].aborted).toBe(true);

            // Unmounting while in-flight aborts search
            fireEvent.change(input, { target: { value: "bf16" } });
            await vi.advanceTimersByTimeAsync(350);
            expect(signals).toHaveLength(2);
            unmount();
            expect(signals[1].aborted).toBe(true);
        });

        it("preserves local selection when remote results arrive and falls back to event_id when thread rootEvent is absent", async () => {
            let resolvePublic!: (val: { chunk: IPublicRoomsChunkRoom[]; total_room_count_estimate: number }) => void;
            vi.mocked(mockedClient.publicRooms).mockImplementation(
                () =>
                    new Promise((resolve) => {
                        resolvePublic = resolve;
                    }),
            );

            const { unmount } = render(<SpotlightDialog initialText={testRoom.name} onFinished={() => {}} />);
            const localOption = document.getElementById(`mx_SpotlightDialog_button_result_${testRoom.roomId}`)!;
            await waitFor(() => expect(localOption).toHaveAttribute("aria-selected", "true"));

            // Trigger 250ms debounce so publicRooms is in flight, then resolve it
            await vi.advanceTimersByTimeAsync(300);
            resolvePublic({
                chunk: [
                    {
                        room_id: "!remote-1:example.tld",
                        name: `${testRoom.name} Public`,
                        num_joined_members: 5,
                        world_readable: true,
                        guest_can_join: false,
                    },
                ],
                total_room_count_estimate: 1,
            });
            await vi.advanceTimersByTimeAsync(350);
            await flushPromisesWithFakeTimers();

            expect(screen.getByText(`${testRoom.name} Public`)).toBeInTheDocument();
            expect(localOption).toHaveAttribute("aria-selected", "true");
            unmount();

            // Thread without rootEvent falls back to event_id
            const latestEv = { getId: () => "$reply-only" } as never;
            vi.spyOn(SpotlightThreadsHook, "useSpotlightThreads").mockReturnValue({
                unreadCount: 0,
                threads: [
                    {
                        thread: { id: "$no-root" } as never,
                        room: testRoom,
                        rootEvent: undefined,
                        latestEvent: latestEv,
                        unread: false,
                        rootPreview: "",
                        latestPreview: "Bot: Reply without root",
                        timeLabel: "2m",
                        decoration: null,
                    },
                ],
            });
            render(<SpotlightDialog onFinished={() => {}} />);
            fireEvent.click(document.getElementById("mx_SpotlightDialog_button_thread_$no-root")!);
            expect(defaultDispatcher.dispatch).toHaveBeenCalledWith(
                expect.objectContaining({
                    action: Action.ViewRoom,
                    room_id: testRoom.roomId,
                    event_id: "$reply-only",
                    highlighted: true,
                    scroll_into_view: true,
                }),
            );
        });

        it("ignores late rejections from superseded queries (A->B and same-MXID A->B->A)", async () => {
            let rejectDirA!: (err: Error) => void;
            vi.mocked(mockedClient.searchUserDirectory).mockImplementation(({ term }) => {
                if (term === "alpha") {
                    return new Promise((_resolve, reject) => {
                        rejectDirA = reject;
                    });
                }
                return Promise.resolve({
                    results: [{ user_id: "@beta:example.tld", display_name: "Beta User" }],
                    limited: false,
                });
            });

            let rejectProfileA1!: (err: Error) => void;
            let profileACalls = 0;
            vi.mocked(mockedClient.getProfileInfo).mockImplementation((userId) => {
                if (userId === "@alice:example.tld") {
                    profileACalls += 1;
                    if (profileACalls === 1) {
                        return new Promise((_resolve, reject) => {
                            rejectProfileA1 = reject;
                        });
                    }
                    return Promise.resolve({ displayname: "Alice Fresh" });
                }
                return Promise.resolve({ displayname: "Bob" });
            });

            render(<SpotlightDialog initialText="alpha" onFinished={() => {}} />);
            await vi.advanceTimersByTimeAsync(250);

            const input = document.querySelector<HTMLInputElement>(".mx_SpotlightDialog_searchBox input")!;
            fireEvent.change(input, { target: { value: "beta" } });
            await vi.advanceTimersByTimeAsync(350);
            await flushPromisesWithFakeTimers();
            await waitFor(() => expect(screen.getByText("Beta User")).toBeInTheDocument());

            // Late rejection of A must not set People error or regress pending state on settled B
            rejectDirA(new Error("Stale alpha error"));
            await flushPromisesWithFakeTimers();
            expect(screen.queryByText("Failed to query people")).not.toBeInTheDocument();
            expect(screen.getByText("Beta User")).toBeInTheDocument();

            // Same-MXID A -> B -> A profile lookup
            fireEvent.change(input, { target: { value: "@alice:example.tld" } });
            await vi.advanceTimersByTimeAsync(250);
            fireEvent.change(input, { target: { value: "@bob:example.tld" } });
            await vi.advanceTimersByTimeAsync(250);
            fireEvent.change(input, { target: { value: "@alice:example.tld" } });
            await vi.advanceTimersByTimeAsync(350);
            await flushPromisesWithFakeTimers();
            await waitFor(() => expect(screen.getByText("Alice Fresh")).toBeInTheDocument());

            rejectProfileA1(new Error("Stale alice error"));
            await flushPromisesWithFakeTimers();
            expect(screen.queryByText("Failed to query people")).not.toBeInTheDocument();
            expect(screen.getByText("Alice Fresh")).toBeInTheDocument();
        });

        it("activates a thread via Enter, deduplicates 1:1 DM from People suggestions, and shows View for joined space in Filter.PublicSpaces", async () => {
            const rootEv = { getId: () => "$r-enter" } as never;
            const latestEv = { getId: () => "$l-enter" } as never;
            vi.spyOn(SpotlightThreadsHook, "useSpotlightThreads").mockReturnValue({
                unreadCount: 1,
                threads: [
                    {
                        thread: { id: "$r-enter" } as never,
                        room: testRoom,
                        rootEvent: rootEv,
                        latestEvent: latestEv,
                        unread: true,
                        rootPreview: "Root",
                        latestPreview: "Bot: Reply",
                        timeLabel: "1m",
                        decoration: null,
                    },
                ],
            });

            const onFinished = vi.fn();
            const { unmount } = render(<SpotlightDialog onFinished={onFinished} />);
            await waitFor(() =>
                expect(document.getElementById("mx_SpotlightDialog_button_thread_$r-enter")).toHaveAttribute(
                    "aria-selected",
                    "true",
                ),
            );
            const input = document.querySelector<HTMLInputElement>(".mx_SpotlightDialog_searchBox input")!;
            fireEvent.keyDown(input, { key: "Enter" });
            expect(defaultDispatcher.dispatch).toHaveBeenCalledWith(
                expect.objectContaining({
                    action: Action.ViewRoom,
                    room_id: testRoom.roomId,
                    deferred_action: expect.objectContaining({
                        action: Action.ShowThread,
                        rootEvent: rootEv,
                        initialEvent: latestEv,
                    }),
                }),
            );
            expect(onFinished).toHaveBeenCalled();
            unmount();

            // Joined space shows View in Filter.PublicSpaces
            vi.mocked(mockedClient.publicRooms).mockResolvedValue({
                chunk: [
                    {
                        room_id: testRoom.roomId,
                        name: "Joined Public Space",
                        num_joined_members: 10,
                        world_readable: true,
                        guest_can_join: false,
                        room_type: RoomType.Space,
                    },
                ],
                total_room_count_estimate: 1,
            });
            render(
                <SpotlightDialog
                    initialText="Joined Public Space"
                    initialFilter={Filter.PublicSpaces}
                    onFinished={() => {}}
                />,
            );
            await vi.advanceTimersByTimeAsync(250);
            await flushPromisesWithFakeTimers();
            await waitFor(() => expect(screen.getByRole("button", { name: "View" })).toBeInTheDocument());
        });

        it("ignores stale state crossing the debounce window, treats A->B->A revisits as pending, and ignores stale public-room settlements", async () => {
            let resolveDirA!: (val: { results: IUserChunkMember[]; limited: boolean }) => void;
            let rejectPubA!: (err: Error) => void;
            vi.mocked(mockedClient.searchUserDirectory).mockImplementation(({ term }) => {
                if (term === "alpha") {
                    return new Promise((resolve) => {
                        resolveDirA = resolve;
                    });
                }
                return Promise.resolve({ results: [], limited: false });
            });
            vi.mocked(mockedClient.publicRooms).mockImplementation((opts) => {
                if (opts?.filter?.generic_search_term === "alpha") {
                    return new Promise((_resolve, reject) => {
                        rejectPubA = reject;
                    });
                }
                return Promise.resolve({ chunk: [], total_room_count_estimate: 0 });
            });

            render(<SpotlightDialog initialText="alpha" onFinished={() => {}} />);
            await vi.advanceTimersByTimeAsync(250);

            // Type "beta" -> during beta's 250ms debounce, alpha settles/rejects
            const input = document.querySelector<HTMLInputElement>(".mx_SpotlightDialog_searchBox input")!;
            fireEvent.change(input, { target: { value: "beta" } });
            await vi.advanceTimersByTimeAsync(100);

            resolveDirA({
                results: [{ user_id: "@stale-a:example.tld", display_name: "Stale Alpha User" }],
                limited: false,
            });
            rejectPubA(new Error("Stale alpha public error"));
            await flushPromisesWithFakeTimers();

            // Neither alpha's result nor alpha's error may leak into beta's debounce window
            expect(screen.queryByText("Stale Alpha User")).not.toBeInTheDocument();
            expect(screen.queryByText("Failed to query public rooms")).not.toBeInTheDocument();
            expect(screen.getByText("Searching…")).toBeInTheDocument();
            expect(screen.queryByText("No results found")).not.toBeInTheDocument();

            // Let beta settle with 0 hits -> No results found
            await vi.advanceTimersByTimeAsync(500);
            await flushPromisesWithFakeTimers();
            await waitFor(() => expect(screen.getByText("No results found")).toBeInTheDocument());

            // Now test A settled -> B -> A before dispatch (revisit A must be treated as pending, not cached settled)
            let resolvePubA2!: (val: { chunk: IPublicRoomsChunkRoom[]; total_room_count_estimate: number }) => void;
            vi.mocked(mockedClient.publicRooms).mockImplementation((opts) => {
                if (opts?.filter?.generic_search_term === "alpha") {
                    return new Promise((resolve) => {
                        resolvePubA2 = resolve;
                    });
                }
                return Promise.resolve({ chunk: [], total_room_count_estimate: 0 });
            });
            vi.mocked(mockedClient.searchUserDirectory).mockResolvedValue({ results: [], limited: false });

            // Settle beta first, then type alpha -> beta -> alpha before dispatch
            fireEvent.change(input, { target: { value: "gamma" } });
            await vi.advanceTimersByTimeAsync(350);
            await flushPromisesWithFakeTimers();
            await waitFor(() => expect(screen.getByText("No results found")).toBeInTheDocument());

            // Revisit "beta" (previously settled with 0 hits) via "delta" -> "beta" before dispatch
            fireEvent.change(input, { target: { value: "delta" } });
            fireEvent.change(input, { target: { value: "beta" } });
            await vi.advanceTimersByTimeAsync(100);
            expect(screen.queryByText("No results found")).not.toBeInTheDocument();
            expect(screen.getByText("Searching…")).toBeInTheDocument();

            // Stale public-room settlement after newer query settled
            fireEvent.change(input, { target: { value: "alpha" } });
            await vi.advanceTimersByTimeAsync(250);
            fireEvent.change(input, { target: { value: "omega" } });
            await vi.advanceTimersByTimeAsync(350);
            await flushPromisesWithFakeTimers();
            await waitFor(() => expect(screen.getByText("No results found")).toBeInTheDocument());

            resolvePubA2({
                chunk: [
                    {
                        room_id: "!stale-pub:example.tld",
                        name: "Stale Alpha Public",
                        num_joined_members: 5,
                        world_readable: true,
                        guest_can_join: false,
                    },
                ],
                total_room_count_estimate: 1,
            });
            await flushPromisesWithFakeTimers();
            expect(screen.queryByText("Stale Alpha Public")).not.toBeInTheDocument();
        });

        it("focuses first arriving remote result when 0 local hits, skips /search for guest, and deduplicates 1:1 DM in unfiltered mode", async () => {
            vi.mocked(mockedClient.isGuest).mockReturnValue(true);
            const eventSearchSpy = vi.spyOn(Searching, "default");
            vi.mocked(mockedClient.publicRooms).mockResolvedValue({
                chunk: [
                    {
                        room_id: "!zero-local-pub:example.tld",
                        name: "Remote First Room",
                        num_joined_members: 5,
                        world_readable: true,
                        guest_can_join: false,
                    },
                ],
                total_room_count_estimate: 1,
            });

            render(<SpotlightDialog initialText="Remote First" onFinished={() => {}} />);
            await vi.advanceTimersByTimeAsync(350);
            await flushPromisesWithFakeTimers();

            expect(eventSearchSpy).not.toHaveBeenCalled();
            await waitFor(() =>
                expect(
                    document.getElementById("mx_SpotlightDialog_button_result_!zero-local-pub:example.tld"),
                ).toHaveAttribute("aria-selected", "true"),
            );

            // Unfiltered DM-vs-directory deduplication: 1:1 DM user in searchUserDirectory is not duplicated in People suggestions
            vi.mocked(mockedClient.searchUserDirectory).mockResolvedValue({
                results: [{ user_id: "@alice:matrix.org", display_name: "Alice" }],
                limited: false,
            });
            vi.mocked(mockedClient.publicRooms).mockResolvedValue({ chunk: [], total_room_count_estimate: 0 });
            const input = document.querySelector<HTMLInputElement>(".mx_SpotlightDialog_searchBox input")!;
            fireEvent.change(input, { target: { value: "Alice" } });
            await vi.advanceTimersByTimeAsync(350);
            await flushPromisesWithFakeTimers();

            await waitFor(() => expect(screen.getByText("Chat with Alice")).toBeInTheDocument());
            expect(screen.queryByText("Alice")).toBeNull();
        });

        it("navigates filter buttons after Backspace and navigates People results with ArrowDown", async () => {
            const origOffsetParent = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetParent");
            Object.defineProperty(HTMLElement.prototype, "offsetParent", {
                configurable: true,
                get: () => document.body,
            });
            try {
                vi.mocked(mockedClient.searchUserDirectory).mockResolvedValue({
                    results: [
                        { user_id: "@bob1:example.tld", display_name: "BotBob" },
                        { user_id: "@bob2:example.tld", display_name: "ByteBot" },
                    ],
                    limited: false,
                });

                render(<SpotlightDialog onFinished={vi.fn()} />);

                const explorePublicRooms = document.getElementById("mx_SpotlightDialog_button_explorePublicRooms")!;
                await waitFor(() => expect(explorePublicRooms).toHaveAttribute("aria-selected", "true"));

                const input = document.querySelector<HTMLInputElement>(".mx_SpotlightDialog_searchBox input")!;
                fireEvent.keyDown(input, { key: "Enter" });
                await waitFor(() =>
                    expect(document.querySelector(".mx_SpotlightDialog_filter")).toHaveTextContent("Public rooms"),
                );

                fireEvent.keyDown(input, { key: "Backspace" });
                await waitFor(() => expect(document.querySelector(".mx_SpotlightDialog_filter")).toBeNull());
                await vi.advanceTimersByTimeAsync(50);

                fireEvent.keyDown(input, { key: "ArrowDown" });
                await waitFor(() =>
                    expect(document.getElementById("mx_SpotlightDialog_button_startChat")).toHaveAttribute(
                        "aria-selected",
                        "true",
                    ),
                );

                // Now filter to People and search "b"
                fireEvent.keyDown(input, { key: "Enter" });
                await waitFor(() =>
                    expect(document.querySelector(".mx_SpotlightDialog_filter")).toHaveTextContent("People"),
                );

                fireEvent.change(input, { target: { value: "b" } });
                await vi.advanceTimersByTimeAsync(350);
                await flushPromisesWithFakeTimers();

                const firstOption = document.getElementById("mx_SpotlightDialog_button_result_@bob1:example.tld")!;
                const secondOption = document.getElementById("mx_SpotlightDialog_button_result_@bob2:example.tld")!;
                expect(firstOption).toHaveAttribute("aria-selected", "true");
                expect(secondOption).toHaveAttribute("aria-selected", "false");

                fireEvent.keyDown(input, { key: "ArrowDown" });
                expect(firstOption).toHaveAttribute("aria-selected", "false");
                expect(secondOption).toHaveAttribute("aria-selected", "true");
            } finally {
                if (origOffsetParent) {
                    Object.defineProperty(HTMLElement.prototype, "offsetParent", origOffsetParent);
                } else {
                    delete (HTMLElement.prototype as { offsetParent?: unknown }).offsetParent;
                }
            }
        });

        it("selects first public room after switching to Filter.PublicRooms with existing query (real timers)", async () => {
            vi.useRealTimers();
            try {
                vi.mocked(mockedClient.publicRooms).mockImplementation(
                    () =>
                        new Promise((resolve) => {
                            setTimeout(() => {
                                resolve({
                                    chunk: [
                                        {
                                            room_id: testRoom.roomId,
                                            name: testRoom.name,
                                            num_joined_members: 1,
                                            world_readable: false,
                                            guest_can_join: false,
                                        },
                                        {
                                            room_id: "!r247annex:example.tld",
                                            name: `${testRoom.name} annex`,
                                            num_joined_members: 1,
                                            world_readable: false,
                                            guest_can_join: false,
                                        },
                                    ],
                                    total_room_count_estimate: 2,
                                });
                            }, 20);
                        }),
                );
                vi.mocked(mockedClient.searchUserDirectory).mockResolvedValue({ results: [], limited: false });

                render(<SpotlightDialog onFinished={vi.fn()} />);
                const input = document.querySelector<HTMLInputElement>(".mx_SpotlightDialog_searchBox input")!;
                fireEvent.change(input, { target: { value: testRoom.name } });

                // Wait for joined room result to be selected and initial unified publicRooms to settle
                const joinedOption = await waitFor(() => {
                    const el = document.getElementById(`mx_SpotlightDialog_button_result_${testRoom.roomId}`);
                    expect(el).not.toBeNull();
                    return el!;
                });
                await waitFor(() => expect(joinedOption).toHaveAttribute("aria-selected", "true"));
                await waitFor(() => expect(mockedClient.publicRooms).toHaveBeenCalledTimes(1));

                // Focus and click Public rooms filter, then re-enter the existing query (matching spotlight.spec.ts:506-507)
                const exploreBtn = document.getElementById("mx_SpotlightDialog_button_explorePublicRooms")!;
                fireEvent.focus(exploreBtn);
                fireEvent.click(exploreBtn);
                fireEvent.change(input, { target: { value: testRoom.name } });

                await waitFor(() => expect(mockedClient.publicRooms).toHaveBeenCalledTimes(2));

                const firstPublicRoom = await waitFor(() => {
                    const el = document.getElementById(`mx_SpotlightDialog_button_result_${testRoom.roomId}`);
                    expect(el).not.toBeNull();
                    return el!;
                });
                await waitFor(() => expect(firstPublicRoom).toHaveAttribute("aria-selected", "true"));
                expect(document.querySelector("input")).toHaveAttribute(
                    "aria-activedescendant",
                    `mx_SpotlightDialog_button_result_${testRoom.roomId}`,
                );
            } finally {
                vi.useFakeTimers();
            }
        });

        it("excludes m.room.name state events from Spotlight message rows and counts", async () => {
            vi.spyOn(Searching, "default").mockResolvedValue({
                results: [
                    {
                        rank: 1,
                        context: {
                            getEvent: () =>
                                ({
                                    getId: () => "$state-room-name",
                                    getRoomId: () => testRoom.roomId,
                                    getTs: () => 5000,
                                    getSender: () => "@alice:example.tld",
                                    getType: () => "m.room.name",
                                    isState: () => true,
                                    getContent: () => ({ name: "bf16 Joined Room" }),
                                }) as never,
                        } as never,
                    },
                    ...Array.from({ length: 5 }, (_, i) => ({
                        rank: i + 2,
                        context: {
                            getEvent: () =>
                                ({
                                    getId: () => `$real-msg-${i}`,
                                    getRoomId: () => testRoom.roomId,
                                    getTs: () => 4000 - i,
                                    getSender: () => "@alice:example.tld",
                                    getType: () => "m.room.message",
                                    isState: () => false,
                                    getContent: () => ({ msgtype: "m.text", body: `Real bf16 msg ${i}` }),
                                }) as never,
                        } as never,
                    })),
                ],
                highlights: ["bf16"],
            });

            render(<SpotlightDialog initialText="bf16" onFinished={vi.fn()} />);
            await vi.advanceTimersByTimeAsync(350);
            await flushPromisesWithFakeTimers();

            const messagesSection = document.querySelector(".mx_SpotlightDialog_messages")!;
            expect(messagesSection.querySelectorAll('[role="option"]')).toHaveLength(4);
            expect(document.getElementById("mx_SpotlightDialog_button_message_$state-room-name")).toBeNull();

            fireEvent.click(messagesSection.querySelector(".mx_SpotlightDialog_seeAll")!);
            await flushPromisesWithFakeTimers();

            expect(
                document
                    .querySelector(".mx_SpotlightDialog_messages")!
                    .querySelectorAll('li[id^="mx_SpotlightDialog_button_message_"]'),
            ).toHaveLength(5);
            expect(document.getElementById("mx_SpotlightDialog_button_message_$state-room-name")).toBeNull();
        });

        it("shows Load more instead of No messages found when zero eligible rows exist on initial page but next_batch remains", async () => {
            const stateOnlyPage = {
                results: Array.from({ length: 6 }, (_, i) => ({
                    rank: i + 1,
                    context: {
                        getEvent: () =>
                            ({
                                getId: () => `$state-only-${i}`,
                                getRoomId: () => testRoom.roomId,
                                getTs: () => 5000 + i,
                                getSender: () => "@alice:example.tld",
                                getType: () => "m.room.name",
                                isState: () => true,
                                getContent: () => ({ name: "bf16 Room" }),
                            }) as never,
                    } as never,
                })),
                highlights: ["bf16"],
                next_batch: "still-more",
            };
            vi.spyOn(Searching, "default").mockResolvedValue(stateOnlyPage as never);
            vi.spyOn(Searching, "searchPagination").mockResolvedValue(stateOnlyPage as never);

            render(<SpotlightDialog initialText="bf16" initialFilter={Filter.Messages} onFinished={vi.fn()} />);
            await vi.advanceTimersByTimeAsync(350);
            for (let i = 0; i < 8; i++) {
                await vi.advanceTimersByTimeAsync(0);
                await flushPromisesWithFakeTimers();
            }

            expect(document.getElementById("mx_SpotlightDialog_button_loadMoreMessages")).toBeInTheDocument();
            expect(screen.queryByText("No messages found")).not.toBeInTheDocument();
        });

        it("exposes focusable scroll container, named section listboxes, and listbox-wrapped options across all dialog states", async () => {
            const assertAriaStructure = (root: HTMLElement) => {
                expect(root).toHaveAttribute("role", "region");
                expect(root).not.toHaveAttribute("aria-activedescendant");
                expect(root).toHaveAttribute("tabindex", "0");
                expect(root).toHaveAttribute("aria-label", "Search Dialog");
                const input = document.querySelector<HTMLInputElement>(".mx_SpotlightDialog_searchBox input")!;
                expect(input).toHaveAttribute("aria-label", "Search");

                const listboxes = Array.from(root.querySelectorAll('[role="listbox"]'));
                expect(listboxes.length).toBeGreaterThan(0);
                for (const lb of listboxes) {
                    const hasLabel = lb.hasAttribute("aria-label") || lb.hasAttribute("aria-labelledby");
                    expect(hasLabel).toBe(true);
                    const disallowed = Array.from(
                        lb.querySelectorAll(
                            'button, [role="button"], a[href], input, select, textarea, [tabindex]:not([role="option"]):not([tabindex="-1"])',
                        ),
                    ).filter((el) => !el.closest('[role="option"]'));
                    expect(disallowed).toEqual([]);
                }

                const options = Array.from(root.querySelectorAll('[role="option"]'));
                expect(options.length).toBeGreaterThan(0);
                for (const opt of options) {
                    expect(opt.closest('[role="listbox"]')).not.toBeNull();
                }

                for (const h4 of Array.from(root.querySelectorAll("h4"))) {
                    expect(h4).toHaveAttribute("role", "presentation");
                }
            };

            const rootEv = { getId: () => "$root-axe" } as never;
            const latestEv = { getId: () => "$reply-axe" } as never;
            const makeThreads = (count: number) =>
                Array.from({ length: count }, (_, i) => ({
                    thread: { id: `$thread-${i}` } as never,
                    room: testRoom,
                    rootEvent: rootEv,
                    latestEvent: latestEv,
                    unread: i === 0,
                    rootPreview: `Thread root ${i}`,
                    latestPreview: `Bot: Thread reply ${i}`,
                    timeLabel: "1m",
                    decoration: null,
                }));

            vi.mocked(mockedClient.publicRooms).mockResolvedValue({
                chunk: [
                    {
                        room_id: "!pub1:example.tld",
                        name: `${testRoom.name} public`,
                        num_joined_members: 10,
                        world_readable: true,
                        guest_can_join: false,
                    },
                ],
                total_room_count_estimate: 1,
            });
            vi.mocked(mockedClient.searchUserDirectory).mockResolvedValue({
                results: [{ user_id: "@bob:example.tld", display_name: testRoom.name }],
                limited: false,
            });
            vi.spyOn(Searching, "default").mockResolvedValue({
                results: [
                    {
                        rank: 1,
                        context: {
                            getEvent: () =>
                                ({
                                    getId: () => "$msg-axe-1",
                                    getRoomId: () => testRoom.roomId,
                                    getTs: () => 2000,
                                    getSender: () => "@alice:example.tld",
                                    getContent: () => ({ body: `${testRoom.name} message` }),
                                }) as never,
                        } as never,
                    },
                ],
                highlights: [testRoom.name],
                next_batch: "nb-axe",
            } as never);

            // 1. Empty with 4 threads (no Show all button)
            const threadsSpy = vi.spyOn(SpotlightThreadsHook, "useSpotlightThreads").mockReturnValue({
                unreadCount: 1,
                threads: makeThreads(4),
            });
            let view = render(<SpotlightDialog onFinished={vi.fn()} />);
            expect(screen.queryByRole("button", { name: /Show all/ })).not.toBeInTheDocument();
            assertAriaStructure(document.getElementById("mx_SpotlightDialog_content")!);
            view.unmount();

            // 2. Empty with 6 threads (Show all button)
            threadsSpy.mockReturnValue({ unreadCount: 1, threads: makeThreads(6) });
            view = render(<SpotlightDialog onFinished={vi.fn()} />);
            expect(screen.getByRole("button", { name: /Show all/ })).toBeInTheDocument();
            assertAriaStructure(document.getElementById("mx_SpotlightDialog_content")!);
            view.unmount();

            // 3. Unified populated with See all
            view = render(<SpotlightDialog initialText={testRoom.name} onFinished={vi.fn()} />);
            await vi.advanceTimersByTimeAsync(350);
            await flushPromisesWithFakeTimers();
            expect(screen.getAllByRole("button", { name: "See all" }).length).toBeGreaterThanOrEqual(2);
            assertAriaStructure(document.getElementById("mx_SpotlightDialog_content")!);
            view.unmount();

            // 4–7. Filtered states (PublicRooms, PublicSpaces, People, Messages) with results & shortcuts
            for (const filterVal of [Filter.PublicRooms, Filter.PublicSpaces, Filter.People, Filter.Messages]) {
                view = render(
                    <SpotlightDialog initialText={testRoom.name} initialFilter={filterVal} onFinished={vi.fn()} />,
                );
                await vi.advanceTimersByTimeAsync(350);
                await flushPromisesWithFakeTimers();
                assertAriaStructure(document.getElementById("mx_SpotlightDialog_content")!);
                view.unmount();
            }

            // 8. No-results state
            vi.mocked(mockedClient.publicRooms).mockResolvedValue({ chunk: [], total_room_count_estimate: 0 });
            vi.mocked(mockedClient.searchUserDirectory).mockResolvedValue({ results: [], limited: false });
            vi.spyOn(Searching, "default").mockResolvedValue({ results: [], highlights: [] });
            view = render(<SpotlightDialog initialText="zzzznothingmatchesthis" onFinished={vi.fn()} />);
            await vi.advanceTimersByTimeAsync(350);
            await flushPromisesWithFakeTimers();
            expect(document.getElementById("mx_SpotlightDialog_button_noResults")).toBeInTheDocument();
            assertAriaStructure(document.getElementById("mx_SpotlightDialog_content")!);
            view.unmount();
        });

        it("activates message from inside a room via Enter and click (AC5) and activates thread from same and other room (AC9)", async () => {
            vi.spyOn(SDKContextClass.instance.roomViewStore, "getRoomId").mockReturnValue(testRoom.roomId);
            vi.spyOn(Searching, "default").mockResolvedValue({
                results: [
                    {
                        rank: 1,
                        context: {
                            getEvent: () =>
                                ({
                                    getId: () => "$inroom-msg",
                                    getRoomId: () => testRoom.roomId,
                                    getTs: () => 3000,
                                    getSender: () => "@alice:example.tld",
                                    getType: () => "m.room.message",
                                    isState: () => false,
                                    getContent: () => ({ msgtype: "m.text", body: "In-room bf16 target" }),
                                }) as never,
                        } as never,
                    },
                ],
                highlights: ["bf16"],
            });

            const onFinishedMsg = vi.fn();
            const msgView = render(
                <SpotlightDialog initialText="bf16" initialFilter={Filter.Messages} onFinished={onFinishedMsg} />,
            );
            await vi.advanceTimersByTimeAsync(350);
            await flushPromisesWithFakeTimers();
            await vi.advanceTimersByTimeAsync(1);

            const input = document.querySelector<HTMLInputElement>(".mx_SpotlightDialog_searchBox input")!;
            fireEvent.keyDown(input, { key: "Enter" });
            expect(defaultDispatcher.dispatch).toHaveBeenCalledWith(
                expect.objectContaining({
                    action: Action.ViewRoom,
                    room_id: testRoom.roomId,
                    event_id: "$inroom-msg",
                    highlighted: true,
                    scroll_into_view: true,
                }),
            );
            expect(onFinishedMsg).toHaveBeenCalledTimes(1);
            msgView.unmount();

            // AC9: thread activation from same room and from another room
            const rootEv = { getId: () => "$th-root", getRoomId: () => testRoom.roomId } as never;
            const latestEv = { getId: () => "$th-latest", getRoomId: () => testRoom.roomId } as never;
            vi.spyOn(SpotlightThreadsHook, "useSpotlightThreads").mockReturnValue({
                unreadCount: 1,
                threads: [
                    {
                        thread: { id: "$th-root" } as never,
                        room: testRoom,
                        rootEvent: rootEv,
                        latestEvent: latestEv,
                        unread: true,
                        rootPreview: "Thread root",
                        latestPreview: "Thread reply",
                        timeLabel: "1m",
                        decoration: null,
                    },
                ],
            });

            for (const activeRoomId of [testRoom.roomId, "!other-room:example.tld"]) {
                vi.mocked(defaultDispatcher.dispatch).mockClear();
                vi.spyOn(SDKContextClass.instance.roomViewStore, "getRoomId").mockReturnValue(activeRoomId);
                const onFinishedThread = vi.fn();
                const threadView = render(<SpotlightDialog onFinished={onFinishedThread} />);
                fireEvent.click(document.getElementById("mx_SpotlightDialog_button_thread_$th-root")!);
                expect(defaultDispatcher.dispatch).toHaveBeenCalledWith(
                    expect.objectContaining({
                        action: Action.ViewRoom,
                        room_id: testRoom.roomId,
                        deferred_action: expect.objectContaining({
                            action: Action.ShowThread,
                            rootEvent: rootEv,
                            initialEvent: latestEv,
                        }),
                    }),
                );
                expect(onFinishedThread).toHaveBeenCalledTimes(1);
                threadView.unmount();
            }
        });

        it("omits Threads section when zero threads exist with the real hook (AC8) and excludes outline UI from outline-capable thread previews (AC16)", async () => {
            // Real useSpotlightThreads with 0 threads -> no Threads section
            const emptyView = render(<SpotlightDialog onFinished={vi.fn()} />);
            expect(document.querySelector(".mx_SpotlightDialog_threads")).not.toBeInTheDocument();
            emptyView.unmount();

            // Outline-capable HTML thread root and distinct latest reply (>= 3 headings, >= 2000 visible chars)
            const padding = "Detailed benchmark analysis and evaluation notes. ".repeat(45);
            const makeOutlineHtml = (prefix: string, closing: string) =>
                `<h1>${prefix} Heading One</h1><p>${padding}</p>` +
                `<h1>${prefix} Heading Two</h1><p>${padding}</p>` +
                `<h1>${prefix} Heading Three</h1><p>${closing}</p>`;
            const rootHtml = makeOutlineHtml("Root", "Root thread summary.");
            const replyHtml = makeOutlineHtml("Reply", "Final thread reply summary.");

            // Verify the fixture genuinely qualifies for outline controls in the normal rendering path
            const normalHost = document.createElement("div");
            normalHost.innerHTML = replyHtml;
            const outlineVm = new AnswerNavigationViewModel();
            outlineVm.setElement(normalHost);
            expect(outlineVm.getSnapshot().sections.length).toBeGreaterThanOrEqual(3);
            outlineVm.dispose();

            const rootEv = new MatrixEvent({
                type: "m.room.message",
                room_id: testRoom.roomId,
                event_id: "$outline-th",
                sender: "@alice:example.tld",
                origin_server_ts: 5000,
                content: {
                    msgtype: "m.text",
                    body: "Root Heading One Root thread summary.",
                    format: "org.matrix.custom.html",
                    formatted_body: rootHtml,
                },
            });
            const latestEv = new MatrixEvent({
                type: "m.room.message",
                room_id: testRoom.roomId,
                event_id: "$outline-th-reply",
                sender: "@bob:example.tld",
                origin_server_ts: 6000,
                content: {
                    msgtype: "m.text",
                    body: "Reply Heading One Final thread reply summary.",
                    format: "org.matrix.custom.html",
                    formatted_body: replyHtml,
                },
            });
            const threadMock = {
                id: "$outline-th",
                roomId: testRoom.roomId,
                rootEvent: rootEv,
                replyToEvent: latestEv,
                events: [rootEv, latestEv],
                length: 2,
                lastReply: () => latestEv,
            } as never;
            Object.assign(testRoom, {
                hasUserReadEvent: vi.fn().mockReturnValue(false),
                getThreadUnreadNotificationCount: vi.fn().mockReturnValue(0),
            });
            vi.spyOn(testRoom, "getThreads").mockReturnValue([threadMock]);

            render(<SpotlightDialog onFinished={vi.fn()} />);
            const threadOption = document.getElementById("mx_SpotlightDialog_button_thread_$outline-th")!;
            expect(threadOption).toBeInTheDocument();
            expect(threadOption).toHaveTextContent(/Root thread summary/);
            expect(threadOption).toHaveTextContent(/Final thread reply summary/);
            expect(screen.queryByText("In this message")).not.toBeInTheDocument();
            expect(screen.queryByText("Sections")).not.toBeInTheDocument();
        });

        it("retains manual ArrowDown selection across remote arrival (AC13) and isolates unfiltered publicRooms failure (AC14)", async () => {
            const localRoom2 = mkRoom(mockedClient, "!test23-second:example.com");
            vi.mocked(localRoom2.getMyMembership).mockReturnValue(KnownMembership.Join);
            vi.mocked(mockedClient.getVisibleRooms).mockReturnValue([testRoom, localRoom2]);

            let resolvePub!: (val: { chunk: IPublicRoomsChunkRoom[]; total_room_count_estimate: number }) => void;
            vi.mocked(mockedClient.publicRooms).mockImplementation(
                () =>
                    new Promise((resolve) => {
                        resolvePub = resolve;
                    }),
            );
            vi.mocked(mockedClient.searchUserDirectory).mockResolvedValue({ results: [], limited: false });
            vi.spyOn(Searching, "default").mockResolvedValue({ results: [], highlights: [] });

            const view1 = render(<SpotlightDialog initialText="test23" onFinished={vi.fn()} />);
            const input = document.querySelector<HTMLInputElement>(".mx_SpotlightDialog_searchBox input")!;
            const firstLocal = document.getElementById(`mx_SpotlightDialog_button_result_${testRoom.roomId}`)!;
            const secondLocal = document.getElementById(`mx_SpotlightDialog_button_result_${localRoom2.roomId}`)!;
            expect(firstLocal).toHaveAttribute("aria-selected", "true");

            // User moves selection down manually before remote results settle
            fireEvent.keyDown(input, { key: "ArrowDown" });
            expect(secondLocal).toHaveAttribute("aria-selected", "true");

            await vi.advanceTimersByTimeAsync(500);
            resolvePub({
                chunk: [
                    {
                        room_id: "!remote-after-arrow:example.tld",
                        name: "test23 Remote",
                        num_joined_members: 3,
                        world_readable: true,
                        guest_can_join: false,
                    },
                ],
                total_room_count_estimate: 1,
            });
            await vi.advanceTimersByTimeAsync(0);
            await flushPromisesWithFakeTimers();

            expect(screen.getByText("test23 Remote")).toBeInTheDocument();
            expect(secondLocal).toHaveAttribute("aria-selected", "true");
            view1.unmount();

            // AC14: unfiltered publicRooms rejection while local rooms remain interactive
            vi.mocked(mockedClient.publicRooms).mockRejectedValue(new ConnectionError("publicRooms down"));
            const onFinished = vi.fn();
            render(<SpotlightDialog initialText="test23" onFinished={onFinished} />);
            await vi.advanceTimersByTimeAsync(350);
            await flushPromisesWithFakeTimers();

            expect(screen.getByText("Failed to query public rooms")).toBeInTheDocument();
            fireEvent.click(document.getElementById(`mx_SpotlightDialog_button_result_${testRoom.roomId}`)!);
            expect(defaultDispatcher.dispatch).toHaveBeenCalledWith(
                expect.objectContaining({ action: Action.ViewRoom, room_id: testRoom.roomId }),
            );
            expect(onFinished).toHaveBeenCalledTimes(1);
        });

        it("renders Web zero-match E2EE notice and Desktop Seshat combined results + warning (AC15)", async () => {
            // Web zero-match notice
            vi.spyOn(EventIndexPeg, "get").mockReturnValue(null);
            vi.spyOn(mockedClient, "isRoomEncrypted").mockReturnValue(true);
            vi.mocked(mockedClient.publicRooms).mockResolvedValue({ chunk: [], total_room_count_estimate: 0 });
            vi.mocked(mockedClient.searchUserDirectory).mockResolvedValue({ results: [], limited: false });
            const searchSpy = vi.spyOn(Searching, "default").mockResolvedValue({ results: [], highlights: [] });

            const webView = render(<SpotlightDialog initialText="zzzznothing" onFinished={vi.fn()} />);
            await vi.advanceTimersByTimeAsync(350);
            await flushPromisesWithFakeTimers();

            expect(document.getElementById("mx_SpotlightDialog_button_noResults")).toBeInTheDocument();
            expect(screen.getByText("Encrypted rooms are not searched in the browser.")).toBeInTheDocument();
            webView.unmount();
            searchSpy.mockRestore();

            // Desktop Seshat combined server + index results + warning via real Searching.default -> combinedSearch
            const serverRawEvent = {
                type: "m.room.message",
                room_id: testRoom.roomId,
                event_id: "$server-combined-msg",
                sender: "@alice:example.tld",
                origin_server_ts: 3000,
                content: { msgtype: "m.text", body: "Server bf16 hit" },
            };
            const seshatRawEvent = {
                type: "m.room.message",
                room_id: testRoom.roomId,
                event_id: "$seshat-combined-msg",
                sender: "@bob:example.tld",
                origin_server_ts: 3000,
                content: { msgtype: "m.text", body: "Seshat bf16 hit" },
            };
            vi.mocked(mockedClient.search).mockResolvedValue({
                search_categories: {
                    room_events: {
                        count: 1,
                        highlights: ["bf16"],
                        results: [{ rank: 2, result: serverRawEvent }],
                    },
                },
            } as never);
            vi.mocked(mockedClient.processRoomEventsSearch).mockImplementation((existing, response) => {
                const rawResults = response?.search_categories?.room_events?.results ?? [];
                return {
                    ...existing,
                    results: rawResults.map((r) => ({
                        rank: r.rank,
                        context: {
                            getEvent: () => new MatrixEvent(r.result as never),
                            getTimeline: () => [],
                        },
                    })),
                    highlights: ["bf16"],
                } as never;
            });
            vi.spyOn(EventIndexPeg, "get").mockReturnValue({
                crawlingRooms: () => ({
                    crawlingRooms: new Set(["!enc:example.tld"]),
                    totalRooms: new Set(["!enc:example.tld"]),
                }),
                search: vi.fn().mockResolvedValue({
                    count: 1,
                    highlights: ["bf16"],
                    results: [{ rank: 1, result: seshatRawEvent }],
                }),
            } as never);

            render(<SpotlightDialog initialText="bf16" initialFilter={Filter.Messages} onFinished={vi.fn()} />);
            await vi.advanceTimersByTimeAsync(350);
            for (let i = 0; i < 8; i++) {
                await vi.advanceTimersByTimeAsync(0);
                await flushPromisesWithFakeTimers();
            }

            expect(
                document.getElementById("mx_SpotlightDialog_button_message_$server-combined-msg"),
            ).toBeInTheDocument();
            expect(
                document.getElementById("mx_SpotlightDialog_button_message_$seshat-combined-msg"),
            ).toBeInTheDocument();
            expect(document.querySelector(".mx_SpotlightDialog_messages .mx_SpotlightDialog_notice")).toHaveTextContent(
                "Searching…",
            );
        });

        it("preserves settled and in-flight remote results when adding trailing whitespace to query", async () => {
            vi.spyOn(Searching, "default").mockResolvedValue({
                results: [],
                highlights: [],
            } as never);
            vi.spyOn(mockedClient, "publicRooms").mockResolvedValue({
                chunk: [
                    {
                        room_id: "!pub-ws:example.org",
                        name: "BF16 Public Room",
                        num_joined_members: 5,
                        world_readable: true,
                        guest_can_join: false,
                    },
                ],
                total_room_count_estimate: 1,
            });
            vi.spyOn(mockedClient, "searchUserDirectory").mockResolvedValue({
                results: [{ user_id: "@bf16user:example.org", display_name: "BF16 User" }],
                limited: false,
            });
            vi.spyOn(mockedClient, "getProfileInfo").mockResolvedValue({});

            render(<SpotlightDialog initialText="bf16" onFinished={vi.fn()} />);
            await vi.advanceTimersByTimeAsync(350);
            for (let i = 0; i < 6; i++) {
                await vi.advanceTimersByTimeAsync(0);
                await flushPromisesWithFakeTimers();
            }

            expect(screen.getByText("BF16 Public Room")).toBeInTheDocument();
            expect(screen.getByText("BF16 User")).toBeInTheDocument();

            // Settled "bf16" -> "bf16 " keeps remote results and does not re-enter pending
            fireEvent.change(screen.getByRole("textbox", { name: "Search" }), { target: { value: "bf16 " } });
            expect(screen.getByText("BF16 Public Room")).toBeInTheDocument();
            expect(screen.getByText("BF16 User")).toBeInTheDocument();
            expect(document.querySelector(".mx_SpotlightDialog_searching")).toBeNull();

            cleanup();

            // In-flight "bf16" -> "bf16 " still completes when the original requests resolve
            let resolvePub!: (val: { chunk: IPublicRoomsChunkRoom[]; total_room_count_estimate: number }) => void;
            let resolvePeople!: (val: {
                results: Array<{ user_id: string; display_name?: string }>;
                limited: boolean;
            }) => void;
            let resolveProfile!: (val: Record<string, never>) => void;
            const pubSpy = vi.spyOn(mockedClient, "publicRooms").mockImplementation(
                () =>
                    new Promise((resolve) => {
                        resolvePub = resolve;
                    }),
            );
            const peopleSpy = vi.spyOn(mockedClient, "searchUserDirectory").mockImplementation(
                () =>
                    new Promise((resolve) => {
                        resolvePeople = resolve;
                    }),
            );
            const profileSpy = vi.spyOn(mockedClient, "getProfileInfo").mockImplementation(
                () =>
                    new Promise((resolve) => {
                        resolveProfile = resolve;
                    }),
            );
            pubSpy.mockClear();
            peopleSpy.mockClear();
            profileSpy.mockClear();

            render(<SpotlightDialog initialText="@bf16:example.org" onFinished={vi.fn()} />);
            await vi.advanceTimersByTimeAsync(350);
            expect(pubSpy).toHaveBeenCalledTimes(1);
            expect(peopleSpy).toHaveBeenCalledTimes(1);
            expect(profileSpy).toHaveBeenCalledTimes(1);

            fireEvent.change(screen.getByRole("textbox", { name: "Search" }), {
                target: { value: "@bf16:example.org " },
            });

            resolvePub({
                chunk: [
                    {
                        room_id: "!pub-inflight:example.org",
                        name: "BF16 Inflight Room",
                        num_joined_members: 3,
                        world_readable: true,
                        guest_can_join: false,
                    },
                ],
                total_room_count_estimate: 1,
            });
            resolvePeople({
                results: [{ user_id: "@bf16inflight:example.org", display_name: "BF16 Inflight User" }],
                limited: false,
            });
            resolveProfile({});
            for (let i = 0; i < 6; i++) {
                await vi.advanceTimersByTimeAsync(0);
                await flushPromisesWithFakeTimers();
            }

            expect(screen.getByText("BF16 Inflight Room")).toBeInTheDocument();
            expect(screen.getByText("BF16 Inflight User")).toBeInTheDocument();
            expect(pubSpy).toHaveBeenCalledTimes(1);
            expect(peopleSpy).toHaveBeenCalledTimes(1);
            expect(profileSpy).toHaveBeenCalledTimes(1);
        });

        it("skips setCompletedDirectory, setCompletedPeople, and setCompletedProfile after unmount", async () => {
            vi.spyOn(Searching, "default").mockResolvedValue({
                results: [],
                highlights: [],
            } as never);
            let resolvePub!: (val: { chunk: IPublicRoomsChunkRoom[]; total_room_count_estimate: number }) => void;
            let resolvePeople!: (val: {
                results: Array<{ user_id: string; display_name?: string }>;
                limited: boolean;
            }) => void;
            let resolveProfile!: (val: Record<string, never>) => void;
            vi.spyOn(mockedClient, "publicRooms").mockImplementation(
                () =>
                    new Promise((resolve) => {
                        resolvePub = resolve;
                    }),
            );
            vi.spyOn(mockedClient, "searchUserDirectory").mockImplementation(
                () =>
                    new Promise((resolve) => {
                        resolvePeople = resolve;
                    }),
            );
            vi.spyOn(mockedClient, "getProfileInfo").mockImplementation(
                () =>
                    new Promise((resolve) => {
                        resolveProfile = resolve;
                    }),
            );

            const { unmount } = render(<SpotlightDialog initialText="@bf16:example.org" onFinished={vi.fn()} />);
            await vi.advanceTimersByTimeAsync(350);
            for (let i = 0; i < 3; i++) {
                await vi.advanceTimersByTimeAsync(0);
                await flushPromisesWithFakeTimers();
            }

            trackCompletedSetterCalls = [];
            unmount();

            resolvePub({ chunk: [], total_room_count_estimate: 0 });
            resolvePeople({ results: [], limited: false });
            resolveProfile({});
            for (let i = 0; i < 6; i++) {
                await vi.advanceTimersByTimeAsync(0);
                await flushPromisesWithFakeTimers();
            }

            const calls = trackCompletedSetterCalls;
            trackCompletedSetterCalls = null;
            expect(calls).toHaveLength(0);
        });
    });
});
