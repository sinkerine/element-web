/*
Copyright 2026 sinkerine

SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

import { EventType, type IPublicRoomsChunkRoom, type MatrixEvent, RoomType } from "matrix-js-sdk/src/matrix";

import { Filter } from "./Filter";
import { MessagePreviewStore } from "../../../../stores/message-preview/MessagePreviewStore";
import { stripPlainReply } from "../../../../utils/Reply";

export interface PublicDirectorySplit {
    publicRooms: IPublicRoomsChunkRoom[];
    publicSpaces: IPublicRoomsChunkRoom[];
}

export interface HighlightPart {
    offset: number;
    text: string;
    highlight: boolean;
}

/**
 * Determine which room types to request from `/publicRooms` for a given Spotlight filter.
 * When unfiltered (`null`), requests both regular rooms (`null`) and spaces (`RoomType.Space`)
 * in a single call.
 */
export function getRoomTypes(filter: Filter | null): Set<RoomType | null> {
    if (filter === null) {
        return new Set<RoomType | null>([null, RoomType.Space]);
    }
    const roomTypes = new Set<RoomType | null>();
    if (filter === Filter.PublicRooms) roomTypes.add(null);
    if (filter === Filter.PublicSpaces) roomTypes.add(RoomType.Space);
    return roomTypes;
}

/**
 * Split `/publicRooms` results into regular public rooms and public spaces,
 * optionally deduplicating rooms the user has already joined or been invited to.
 */
export function splitPublicDirectoryResults(
    rooms: IPublicRoomsChunkRoom[],
    joinedRoomIds: ReadonlySet<string>,
    deduplicateJoined: boolean,
): PublicDirectorySplit {
    const publicRooms: IPublicRoomsChunkRoom[] = [];
    const publicSpaces: IPublicRoomsChunkRoom[] = [];

    for (const room of rooms) {
        if (deduplicateJoined && joinedRoomIds.has(room.room_id)) {
            continue;
        }
        if (room.room_type === RoomType.Space) {
            publicSpaces.push(room);
        } else {
            publicRooms.push(room);
        }
    }

    return { publicRooms, publicSpaces };
}

/**
 * Return true if the search result event is a non-state `m.room.message` event with a usable snippet.
 */
export function isSpotlightMessageEvent(event: MatrixEvent): boolean {
    if (!event.getId() || !event.getRoomId()) return false;
    if (typeof event.isState === "function" && event.isState()) return false;
    if (typeof event.getType === "function" && event.getType() !== EventType.RoomMessage) return false;
    if (typeof event.getContent === "function") {
        return extractMessageSnippet(event).trim().length > 0;
    }
    return true;
}

/**
 * Extract a plain-text message snippet for Spotlight results without reply fallbacks or outline UI.
 */
export function extractMessageSnippet(event: MatrixEvent): string {
    const content = event.getContent();
    const rawBody = typeof content?.body === "string" ? content.body : "";
    if (rawBody) {
        const stripped = stripPlainReply(rawBody).trim();
        if (stripped) return stripped;
    }
    try {
        return MessagePreviewStore.instance.generatePreviewForEvent(event) ?? "";
    } catch {
        return "";
    }
}

/**
 * Split text into plain and highlighted segments for safe React rendering without `dangerouslySetInnerHTML`.
 */
export function buildHighlightParts(text: string, highlights: string[]): HighlightPart[] {
    const terms = highlights.map((term) => term.trim()).filter(Boolean);
    if (!text || terms.length === 0) {
        return [{ offset: 0, text, highlight: false }];
    }

    const escaped = terms.map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    const regex = new RegExp(`(${escaped.join("|")})`, "gi");
    const parts: HighlightPart[] = [];
    let lastIndex = 0;

    for (const match of text.matchAll(regex)) {
        const matchIndex = match.index ?? 0;
        if (matchIndex > lastIndex) {
            parts.push({ offset: lastIndex, text: text.slice(lastIndex, matchIndex), highlight: false });
        }
        parts.push({ offset: matchIndex, text: match[0], highlight: true });
        lastIndex = matchIndex + match[0].length;
    }

    if (lastIndex < text.length) {
        parts.push({ offset: lastIndex, text: text.slice(lastIndex), highlight: false });
    }

    return parts.length > 0 ? parts : [{ offset: 0, text, highlight: false }];
}
