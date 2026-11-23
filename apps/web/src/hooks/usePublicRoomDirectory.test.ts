/*
Copyright 2026 sinkerine

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

// @vitest-environment happy-dom

import { describe, it, expect, beforeEach, vi } from "vitest";
import { renderHook, act } from "test-utils-rtl";
import { type IPublicRoomsChunkRoom, type MatrixClient } from "matrix-js-sdk/src/matrix";
import { stubClient } from "test-utils";

import { usePublicRoomDirectory } from "./usePublicRoomDirectory";
import { MatrixClientPeg } from "../MatrixClientPeg";

const nullStateSetterSpy = vi.fn();

vi.mock("react", async (importOriginal) => {
    const actual = await importOriginal<typeof import("react")>();
    return {
        ...actual,
        useState: (initialState: unknown) => {
            const [state, setState] = actual.useState(initialState);
            if (initialState === null) {
                return [
                    state,
                    (next: unknown) => {
                        nullStateSetterSpy(next);
                        setState(next);
                    },
                ];
            }
            return [state, setState];
        },
    };
});

describe("usePublicRoomDirectory", () => {
    let cli: MatrixClient;

    beforeEach(() => {
        nullStateSetterSpy.mockClear();
        localStorage.clear();
        stubClient();
        cli = MatrixClientPeg.safeGet();
        cli.getDomain = () => "matrix.org";
        cli.getThirdpartyProtocols = () => Promise.resolve({});
        cli.doesServerSupportUnstableFeature = vi.fn().mockResolvedValue(true);
    });

    it("ignores cold-cache protocol init rejection after unmount without unhandled rejection or state updates", async () => {
        const consoleErrSpy = vi.spyOn(console, "error").mockImplementation(() => {});
        const consoleWarnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
        const unhandledRejections: unknown[] = [];
        const onUnhandled = (reason: unknown): void => {
            unhandledRejections.push(reason);
        };
        process.on("unhandledRejection", onUnhandled);

        let rejectProtocols!: (err: Error) => void;
        const getProtocolsMock = vi.fn(
            () =>
                new Promise<Record<string, never>>((_resolve, reject) => {
                    rejectProtocols = reject;
                }),
        );
        cli.getThirdpartyProtocols = getProtocolsMock;

        const { unmount } = renderHook(() => usePublicRoomDirectory());
        expect(getProtocolsMock).toHaveBeenCalledTimes(1);

        unmount();

        await act(async () => {
            rejectProtocols(new Error("protocols unavailable"));
            await new Promise((resolve) => setTimeout(resolve, 0));
        });

        process.off("unhandledRejection", onUnhandled);
        expect(unhandledRejections).toHaveLength(0);
        expect(nullStateSetterSpy).not.toHaveBeenCalled();
        expect(consoleErrSpy).not.toHaveBeenCalled();
        expect(consoleWarnSpy).not.toHaveBeenCalled();
        consoleErrSpy.mockRestore();
        consoleWarnSpy.mockRestore();
    });

    it("skips setProtocols and config persistence when cold-cache protocol init settles after unmount", async () => {
        const consoleErrSpy = vi.spyOn(console, "error").mockImplementation(() => {});
        let resolveProtocols!: (val: Record<string, never>) => void;
        const getProtocolsMock = vi.fn(
            () =>
                new Promise<Record<string, never>>((resolve) => {
                    resolveProtocols = resolve;
                }),
        );
        cli.getThirdpartyProtocols = getProtocolsMock;

        const { unmount } = renderHook(() => usePublicRoomDirectory());
        expect(getProtocolsMock).toHaveBeenCalledTimes(1);

        unmount();

        await act(async () => {
            resolveProtocols({});
            await Promise.resolve();
        });

        expect(nullStateSetterSpy).not.toHaveBeenCalled();
        expect(consoleErrSpy).not.toHaveBeenCalled();
        expect(localStorage.getItem("mx_last_room_directory_server")).toBeNull();
        consoleErrSpy.mockRestore();
    });

    it("ignores late fulfillment and rejection after unmount while preserving persisted config", async () => {
        const consoleErrSpy = vi.spyOn(console, "error").mockImplementation(() => {});
        let resolvePub!: (val: { chunk: IPublicRoomsChunkRoom[]; total_room_count_estimate: number }) => void;
        cli.publicRooms = () =>
            new Promise((resolve) => {
                resolvePub = resolve;
            });

        const view1 = renderHook(() => usePublicRoomDirectory());
        let p1!: Promise<boolean>;
        await act(async () => {
            p1 = view1.result.current.search({ limit: 10, query: "bf16" });
        });
        view1.unmount();

        resolvePub({
            chunk: [
                {
                    room_id: "!r1:matrix.org",
                    name: "BF16",
                    num_joined_members: 1,
                    world_readable: true,
                    guest_can_join: false,
                },
            ],
            total_room_count_estimate: 1,
        });
        await expect(p1).resolves.toBe(false);

        let rejectPub!: (err: Error) => void;
        cli.publicRooms = () =>
            new Promise((_resolve, reject) => {
                rejectPub = reject;
            });
        const view2 = renderHook(() => usePublicRoomDirectory());
        let p2!: Promise<boolean>;
        await act(async () => {
            p2 = view2.result.current.search({ limit: 10, query: "bf16" });
        });
        view2.unmount();

        rejectPub(new Error("late publicRooms failure"));
        await expect(p2).resolves.toBe(false);
        expect(consoleErrSpy).not.toHaveBeenCalled();
        expect(localStorage.getItem("mx_last_room_directory_server")).toBe("matrix.org");
        consoleErrSpy.mockRestore();
    });

    it("surfaces capability lookup rejection as directory error when mounted and ignores it after unmount", async () => {
        const consoleErrSpy = vi.spyOn(console, "error").mockImplementation(() => {});
        const pubSpy = vi.fn();
        cli.publicRooms = pubSpy;
        cli.doesServerSupportUnstableFeature = vi.fn().mockRejectedValue(new Error("versions failed"));

        const { result, unmount } = renderHook(() => usePublicRoomDirectory());
        let ok = true;
        await act(async () => {
            ok = await result.current.search({ limit: 10, query: "bf16", roomTypes: new Set([null]) });
        });

        expect(ok).toBe(false);
        expect(result.current.error).toBeInstanceOf(Error);
        expect((result.current.error as Error).message).toBe("versions failed");
        expect(result.current.loading).toBe(false);
        expect(pubSpy).not.toHaveBeenCalled();
        unmount();

        // Obsolete / post-unmount capability rejection is ignored silently
        consoleErrSpy.mockClear();
        let rejectVersions!: (err: Error) => void;
        cli.doesServerSupportUnstableFeature = vi.fn(
            () =>
                new Promise<boolean>((_resolve, reject) => {
                    rejectVersions = reject;
                }),
        );
        const view2 = renderHook(() => usePublicRoomDirectory());
        let p2!: Promise<boolean>;
        await act(async () => {
            p2 = view2.result.current.search({ limit: 10, query: "bf16", roomTypes: new Set([null]) });
        });
        view2.unmount();
        rejectVersions(new Error("late versions failure"));
        await expect(p2).resolves.toBe(false);
        expect(consoleErrSpy).not.toHaveBeenCalled();
        consoleErrSpy.mockRestore();
    });
});
