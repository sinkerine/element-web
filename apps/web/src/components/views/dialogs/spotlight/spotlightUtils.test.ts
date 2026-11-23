/*
Copyright 2026 sinkerine

SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

// @vitest-environment happy-dom

import { describe, it, expect, vi, beforeEach } from "vitest";
import { type IPublicRoomsChunkRoom, type MatrixEvent, RoomType } from "matrix-js-sdk/src/matrix";

import { Filter } from "./Filter";
import {
    buildHighlightParts,
    extractMessageSnippet,
    getRoomTypes,
    splitPublicDirectoryResults,
} from "./spotlightUtils";
import { MessagePreviewStore } from "../../../../stores/message-preview/MessagePreviewStore";

describe("spotlightUtils", () => {
    describe("getRoomTypes", () => {
        it("returns both null and RoomType.Space when filter is null", () => {
            expect(getRoomTypes(null)).toEqual(new Set([null, RoomType.Space]));
        });

        it("returns only null when filter is PublicRooms", () => {
            expect(getRoomTypes(Filter.PublicRooms)).toEqual(new Set([null]));
        });

        it("returns only RoomType.Space when filter is PublicSpaces", () => {
            expect(getRoomTypes(Filter.PublicSpaces)).toEqual(new Set([RoomType.Space]));
        });

        it("returns empty set for People or Messages", () => {
            expect(getRoomTypes(Filter.People)).toEqual(new Set());
            expect(getRoomTypes(Filter.Messages)).toEqual(new Set());
        });
    });

    describe("splitPublicDirectoryResults", () => {
        const makeRoom = (id: string, roomType?: RoomType): IPublicRoomsChunkRoom => ({
            room_id: id,
            name: id,
            num_joined_members: 5,
            world_readable: true,
            guest_can_join: false,
            room_type: roomType,
        });

        it("splits regular public rooms and public spaces", () => {
            const rooms = [
                makeRoom("!r1:example.org"),
                makeRoom("!s1:example.org", RoomType.Space),
                makeRoom("!r2:example.org", undefined),
            ];
            const { publicRooms, publicSpaces } = splitPublicDirectoryResults(rooms, new Set(), false);
            expect(publicRooms.map((r) => r.room_id)).toEqual(["!r1:example.org", "!r2:example.org"]);
            expect(publicSpaces.map((r) => r.room_id)).toEqual(["!s1:example.org"]);
        });

        it("deduplicates already-joined rooms when deduplicateJoined is true", () => {
            const rooms = [
                makeRoom("!joined-room:example.org"),
                makeRoom("!new-room:example.org"),
                makeRoom("!joined-space:example.org", RoomType.Space),
                makeRoom("!new-space:example.org", RoomType.Space),
            ];
            const joined = new Set(["!joined-room:example.org", "!joined-space:example.org"]);
            const { publicRooms, publicSpaces } = splitPublicDirectoryResults(rooms, joined, true);
            expect(publicRooms.map((r) => r.room_id)).toEqual(["!new-room:example.org"]);
            expect(publicSpaces.map((r) => r.room_id)).toEqual(["!new-space:example.org"]);
        });

        it("keeps already-joined rooms when deduplicateJoined is false", () => {
            const rooms = [makeRoom("!joined-room:example.org"), makeRoom("!new-room:example.org")];
            const joined = new Set(["!joined-room:example.org"]);
            const { publicRooms } = splitPublicDirectoryResults(rooms, joined, false);
            expect(publicRooms.map((r) => r.room_id)).toEqual(["!joined-room:example.org", "!new-room:example.org"]);
        });
    });

    describe("extractMessageSnippet", () => {
        beforeEach(() => {
            vi.restoreAllMocks();
        });

        it("strips reply fallback and returns plain text without outline UI", () => {
            const event = {
                getContent: () => ({
                    body: "> <@alice:example.org> prior quote\n\nMigrating training to bf16 kernels now",
                }),
            } as unknown as MatrixEvent;

            vi.spyOn(MessagePreviewStore.instance, "generatePreviewForEvent").mockReturnValue(
                "Alice: Migrating training to bf16 kernels now",
            );

            const snippet = extractMessageSnippet(event);
            expect(snippet).toBe("Migrating training to bf16 kernels now");
            expect(snippet).not.toContain("prior quote");
        });

        it("falls back to MessagePreviewStore when body is empty", () => {
            const event = {
                getContent: () => ({}),
            } as unknown as MatrixEvent;

            vi.spyOn(MessagePreviewStore.instance, "generatePreviewForEvent").mockReturnValue("Sent an image");

            expect(extractMessageSnippet(event)).toBe("Sent an image");
        });
    });

    describe("buildHighlightParts", () => {
        it("splits matched terms case-insensitively without HTML injection", () => {
            const parts = buildHighlightParts("Migrating <script> to bf16 and BF16 kernels", ["bf16"]);
            expect(parts).toEqual([
                { offset: 0, text: "Migrating <script> to ", highlight: false },
                { offset: 22, text: "bf16", highlight: true },
                { offset: 26, text: " and ", highlight: false },
                { offset: 31, text: "BF16", highlight: true },
                { offset: 35, text: " kernels", highlight: false },
            ]);
        });

        it("returns single non-highlighted part when highlights are empty", () => {
            expect(buildHighlightParts("Hello world", [])).toEqual([
                { offset: 0, text: "Hello world", highlight: false },
            ]);
        });
    });
});
