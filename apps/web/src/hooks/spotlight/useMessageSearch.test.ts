/*
Copyright 2026 sinkerine

SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

// @vitest-environment happy-dom

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "test-utils-rtl";
import { type ISearchResults, type MatrixClient, type Room } from "matrix-js-sdk/src/matrix";

import { useMessageSearch } from "./useMessageSearch";
import * as Searching from "../../Searching";
import EventIndexPeg from "../../indexing/EventIndexPeg";
import { MatrixClientPeg } from "../../MatrixClientPeg";

describe("useMessageSearch", () => {
    let mockClient: MatrixClient;

    beforeEach(() => {
        vi.useFakeTimers();
        mockClient = {
            isGuest: vi.fn().mockReturnValue(false),
            getVisibleRooms: vi.fn().mockReturnValue([]),
            isRoomEncrypted: vi.fn().mockReturnValue(false),
        } as unknown as MatrixClient;
        vi.spyOn(MatrixClientPeg, "safeGet").mockReturnValue(mockClient);
        vi.spyOn(EventIndexPeg, "get").mockReturnValue(null);
        vi.spyOn(EventIndexPeg, "error", "get").mockReturnValue(null);
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it("does not search when disabled or query is empty", () => {
        const eventSearchSpy = vi.spyOn(Searching, "default");
        renderHook(() => useMessageSearch("", false));
        vi.advanceTimersByTime(500);
        expect(eventSearchSpy).not.toHaveBeenCalled();

        renderHook(() => useMessageSearch("   ", true));
        vi.advanceTimersByTime(500);
        expect(eventSearchSpy).not.toHaveBeenCalled();
    });

    it("skips message search for guest users without setting an error", () => {
        (mockClient.isGuest as ReturnType<typeof vi.fn>).mockReturnValue(true);
        const eventSearchSpy = vi.spyOn(Searching, "default");

        const { result } = renderHook(() => useMessageSearch("bf16", true));
        vi.advanceTimersByTime(500);

        expect(eventSearchSpy).not.toHaveBeenCalled();
        expect(result.current.error).toBeUndefined();
        expect(result.current.pending).toBe(false);
    });

    it("debounces search, passes AbortSignal, and resolves results", async () => {
        const searchResults: ISearchResults = {
            results: [
                {
                    rank: 1,
                    context: {
                        getEvent: () => ({ getId: () => "$ev1", getRoomId: () => "!r1:example.org" }) as never,
                        getTimeline: () => [],
                        addEvents: vi.fn(),
                        getOurEvents: () => [],
                    } as never,
                },
            ],
            highlights: ["bf16"],
            next_batch: "batch2",
        };

        const eventSearchSpy = vi.spyOn(Searching, "default").mockResolvedValue(searchResults);

        const { result } = renderHook(() => useMessageSearch("bf16", true));
        expect(result.current.pending).toBe(true);

        await act(async () => {
            vi.advanceTimersByTime(300);
        });

        expect(eventSearchSpy).toHaveBeenCalledWith(mockClient, "bf16", undefined, expect.any(AbortSignal));
        expect(result.current.results).toHaveLength(1);
        expect(result.current.highlights).toEqual(["bf16"]);
        expect(result.current.hasMore).toBe(true);
        expect(result.current.pending).toBe(false);
    });

    it("aborts in-flight request on query change and discards stale responses", async () => {
        let resolveFirst!: (val: ISearchResults) => void;
        const firstPromise = new Promise<ISearchResults>((resolve) => {
            resolveFirst = resolve;
        });
        const secondResults: ISearchResults = {
            results: [
                {
                    rank: 1,
                    context: {
                        getEvent: () => ({ getId: () => "$ev2", getRoomId: () => "!r1:example.org" }) as never,
                    } as never,
                },
            ],
            highlights: ["bf16"],
        };

        const signals: AbortSignal[] = [];
        vi.spyOn(Searching, "default").mockImplementation((_cli, term, _roomId, signal) => {
            if (signal) signals.push(signal);
            if (term === "bf") return firstPromise;
            return Promise.resolve(secondResults);
        });

        const { result, rerender } = renderHook(({ query }) => useMessageSearch(query, true), {
            initialProps: { query: "bf" },
        });

        await act(async () => {
            vi.advanceTimersByTime(300);
        });
        expect(signals).toHaveLength(1);
        expect(signals[0].aborted).toBe(false);

        rerender({ query: "bf16" });
        expect(signals[0].aborted).toBe(true);

        await act(async () => {
            vi.advanceTimersByTime(300);
        });
        expect(result.current.results[0].context.getEvent().getId()).toBe("$ev2");

        // Resolve stale first promise; it must not overwrite secondResults
        await act(async () => {
            resolveFirst({
                results: [
                    {
                        rank: 1,
                        context: {
                            getEvent: () => ({ getId: () => "$stale", getRoomId: () => "!r1:example.org" }) as never,
                        } as never,
                    },
                ],
                highlights: ["bf"],
            });
        });
        expect(result.current.results[0].context.getEvent().getId()).toBe("$ev2");
    });

    it("supports loadMore pagination", async () => {
        const initial: ISearchResults = {
            results: [
                {
                    rank: 1,
                    context: {
                        getEvent: () => ({ getId: () => "$ev1", getRoomId: () => "!r1:example.org" }) as never,
                    } as never,
                },
            ],
            highlights: ["bf16"],
            next_batch: "b2",
        };
        const paginated: ISearchResults = {
            results: [
                {
                    rank: 1,
                    context: {
                        getEvent: () => ({ getId: () => "$ev1", getRoomId: () => "!r1:example.org" }) as never,
                    } as never,
                },
                {
                    rank: 2,
                    context: {
                        getEvent: () => ({ getId: () => "$ev2", getRoomId: () => "!r1:example.org" }) as never,
                    } as never,
                },
            ],
            highlights: ["bf16"],
            next_batch: undefined,
        };
        vi.spyOn(Searching, "default").mockResolvedValue(initial);
        const paginateSpy = vi.spyOn(Searching, "searchPagination").mockResolvedValue(paginated);

        const { result } = renderHook(() => useMessageSearch("bf16", true));
        await act(async () => {
            vi.advanceTimersByTime(300);
        });

        expect(result.current.hasMore).toBe(true);

        await act(async () => {
            await result.current.loadMore();
        });

        expect(paginateSpy).toHaveBeenCalledWith(
            mockClient,
            expect.objectContaining({ ...initial, abortSignal: expect.any(AbortSignal) }),
        );
        expect(result.current.results).toHaveLength(2);
        expect(result.current.hasMore).toBe(false);
    });

    it("reports error on search failure and reports encrypted rooms omitted on web", async () => {
        (mockClient.getVisibleRooms as ReturnType<typeof vi.fn>).mockReturnValue([
            { roomId: "!enc:example.org" } as Room,
        ]);
        (mockClient.isRoomEncrypted as ReturnType<typeof vi.fn>).mockReturnValue(true);
        vi.spyOn(Searching, "default").mockRejectedValue(new Error("500 Internal Server Error"));

        const { result } = renderHook(() => useMessageSearch("bf16", true));
        await act(async () => {
            vi.advanceTimersByTime(300);
        });

        expect(result.current.error).toBeInstanceOf(Error);
        expect(result.current.isEncryptedRoomsOmitted).toBe(true);
    });

    it("surfaces Desktop Seshat status when EventIndexPeg is present or errored", async () => {
        (mockClient.getVisibleRooms as ReturnType<typeof vi.fn>).mockReturnValue([
            { roomId: "!enc:example.org" } as Room,
        ]);
        (mockClient.isRoomEncrypted as ReturnType<typeof vi.fn>).mockReturnValue(true);

        vi.spyOn(EventIndexPeg, "get").mockReturnValue({
            crawlingRooms: () => ({
                crawlingRooms: new Set(["!enc:example.org"]),
                totalRooms: new Set(["!enc:example.org"]),
            }),
        } as never);
        vi.spyOn(EventIndexPeg, "error", "get").mockReturnValue(new Error("Seshat init failed"));
        vi.spyOn(Searching, "default").mockResolvedValue({ results: [], highlights: [] });

        const { result } = renderHook(() => useMessageSearch("bf16", true));
        await act(async () => {
            vi.advanceTimersByTime(300);
        });

        expect(result.current.isEncryptedRoomsOmitted).toBe(false);
        expect(result.current.isSeshatIncomplete).toBe(true);
        expect(result.current.hasSeshatError).toBe(true);
    });

    it("filters out m.room.name state events and empty-body events while keeping m.room.message and continuing pagination", async () => {
        const stateEvent = {
            getId: () => "$state-name",
            getRoomId: () => "!r1:example.org",
            getType: () => "m.room.name",
            isState: () => true,
            getContent: () => ({ name: "BF16 Joined Room" }),
        };
        const emptyMsg = {
            getId: () => "$empty-msg",
            getRoomId: () => "!r1:example.org",
            getType: () => "m.room.message",
            isState: () => false,
            getContent: () => ({ body: "   " }),
        };
        const validMsg = {
            getId: () => "$valid-msg",
            getRoomId: () => "!r1:example.org",
            getType: () => "m.room.message",
            isState: () => false,
            getContent: () => ({ msgtype: "m.text", body: "Real bf16 message" }),
        };

        const page1: ISearchResults = {
            results: [
                { rank: 1, context: { getEvent: () => stateEvent } as never },
                { rank: 2, context: { getEvent: () => emptyMsg } as never },
            ],
            highlights: ["bf16"],
            next_batch: "page2",
        };
        const page2: ISearchResults = {
            results: [...page1.results, { rank: 3, context: { getEvent: () => validMsg } as never }],
            highlights: ["bf16"],
            next_batch: undefined,
        };

        vi.spyOn(Searching, "default").mockResolvedValue(page1);
        const paginateSpy = vi.spyOn(Searching, "searchPagination").mockResolvedValue(page2);

        const { result } = renderHook(() => useMessageSearch("bf16", true));
        await act(async () => {
            await vi.advanceTimersByTimeAsync(300);
        });

        expect(paginateSpy).toHaveBeenCalledTimes(1);
        expect(result.current.results).toHaveLength(1);
        expect(result.current.results[0].context.getEvent().getId()).toBe("$valid-msg");
    });

    it("updates results and deduplicates by event ID when searchPagination mutates and returns the same ISearchResults object", async () => {
        const makeMsg = (id: string, body: string) => ({
            rank: 1,
            context: {
                getEvent: () => ({
                    getId: () => id,
                    getRoomId: () => "!r1:example.org",
                    getType: () => "m.room.message",
                    isState: () => false,
                    getContent: () => ({ msgtype: "m.text", body }),
                }),
            } as never,
        });

        const sharedResults: ISearchResults = {
            results: [makeMsg("$ev1", "bf16 first")],
            highlights: ["bf16"],
            next_batch: "b2",
        };

        vi.spyOn(Searching, "default").mockResolvedValue(sharedResults);
        vi.spyOn(Searching, "searchPagination").mockImplementation(async (_cli, prev) => {
            // Mirror matrix-js-sdk backPaginateRoomEventsSearch: mutate in place and return same object
            prev.results.push(makeMsg("$ev1", "bf16 first duplicate"), makeMsg("$ev2", "bf16 second"));
            prev.next_batch = undefined;
            return prev;
        });

        const { result } = renderHook(() => useMessageSearch("bf16", true));
        await act(async () => {
            await vi.advanceTimersByTimeAsync(300);
        });
        expect(result.current.results).toHaveLength(1);

        await act(async () => {
            await result.current.loadMore();
        });
        expect(result.current.results).toHaveLength(2);
        expect(result.current.results.map((r) => r.context.getEvent().getId())).toEqual(["$ev1", "$ev2"]);
        expect(result.current.hasMore).toBe(false);
    });

    it("resets loadingMore and discards late pagination response on query change A->B so B with next_batch has usable Load more", async () => {
        const makeMsg = (id: string, body: string) => ({
            rank: 1,
            context: {
                getEvent: () => ({
                    getId: () => id,
                    getRoomId: () => "!r1:example.org",
                    getType: () => "m.room.message",
                    isState: () => false,
                    getContent: () => ({ msgtype: "m.text", body }),
                }),
            } as never,
        });

        const resA: ISearchResults = {
            results: [makeMsg("$a1", "alpha")],
            highlights: ["alpha"],
            next_batch: "a-next",
        };
        const resB: ISearchResults = { results: [makeMsg("$b1", "beta")], highlights: ["beta"], next_batch: "b-next" };
        const resB2: ISearchResults = {
            results: [makeMsg("$b1", "beta"), makeMsg("$b2", "beta 2")],
            highlights: ["beta"],
            next_batch: undefined,
        };

        vi.spyOn(Searching, "default").mockResolvedValueOnce(resA).mockResolvedValueOnce(resB);

        let resolvePageA!: (val: ISearchResults) => void;
        const paginateSpy = vi
            .spyOn(Searching, "searchPagination")
            .mockImplementationOnce(
                () =>
                    new Promise((resolve) => {
                        resolvePageA = resolve;
                    }),
            )
            .mockResolvedValueOnce(resB2);

        const { result, rerender } = renderHook(({ q }: { q: string }) => useMessageSearch(q, true), {
            initialProps: { q: "alpha" },
        });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(300);
        });
        expect(result.current.results).toHaveLength(1);

        // Start pagination on A (pending)
        let loadMorePromiseA: Promise<void> | undefined;
        act(() => {
            loadMorePromiseA = result.current.loadMore();
        });
        expect(result.current.loadingMore).toBe(true);

        // Change query to B while A pagination is pending
        rerender({ q: "beta" });
        expect(result.current.loadingMore).toBe(false);

        await act(async () => {
            await vi.advanceTimersByTimeAsync(300);
        });
        expect(result.current.results.map((r) => r.context.getEvent().getId())).toEqual(["$b1"]);
        expect(result.current.hasMore).toBe(true);
        expect(result.current.loadingMore).toBe(false);

        // Settle late A pagination response; must not overwrite B or affect loadingMore
        await act(async () => {
            resolvePageA({ results: [makeMsg("$a1", "alpha"), makeMsg("$a2", "alpha stale")], highlights: ["alpha"] });
            await loadMorePromiseA;
        });
        expect(result.current.results.map((r) => r.context.getEvent().getId())).toEqual(["$b1"]);
        expect(result.current.loadingMore).toBe(false);

        // B's Load more must still be usable
        await act(async () => {
            await result.current.loadMore();
        });
        expect(paginateSpy).toHaveBeenCalledTimes(2);
        expect(result.current.results.map((r) => r.context.getEvent().getId())).toEqual(["$b1", "$b2"]);
    });

    it("discards late pagination response and does not trigger further fetches after unmount", async () => {
        const stateOnlyPage: ISearchResults = {
            results: [
                {
                    rank: 1,
                    context: {
                        getEvent: () =>
                            ({
                                getId: () => "$state-only",
                                getRoomId: () => "!r1:example.org",
                                getType: () => "m.room.name",
                                isState: () => true,
                                getContent: () => ({ name: "Room" }),
                            }) as never,
                    } as never,
                },
            ],
            highlights: ["bf16"],
            next_batch: "b2",
        };
        const msgPage: ISearchResults = {
            results: [
                {
                    rank: 1,
                    context: {
                        getEvent: () =>
                            ({
                                getId: () => "$m1",
                                getRoomId: () => "!r1:example.org",
                                getType: () => "m.room.message",
                                isState: () => false,
                                getContent: () => ({ msgtype: "m.text", body: "bf16" }),
                            }) as never,
                    } as never,
                },
            ],
            highlights: ["bf16"],
            next_batch: "b2",
        };

        vi.spyOn(Searching, "default").mockResolvedValue(msgPage);
        let resolvePage!: (val: ISearchResults) => void;
        const paginateSpy = vi.spyOn(Searching, "searchPagination").mockImplementation(
            () =>
                new Promise((resolve) => {
                    resolvePage = resolve;
                }),
        );

        const { result, unmount } = renderHook(() => useMessageSearch("bf16", true));
        await act(async () => {
            await vi.advanceTimersByTimeAsync(300);
        });

        let loadMorePromise: Promise<void> | undefined;
        act(() => {
            loadMorePromise = result.current.loadMore();
        });
        expect(paginateSpy).toHaveBeenCalledTimes(1);

        // Unmount while pagination is pending, then resolve with a state-only page that still has next_batch
        unmount();
        await act(async () => {
            resolvePage(stateOnlyPage);
            await loadMorePromise;
        });

        // Must not trigger bounded extra-page fetches after unmount
        expect(paginateSpy).toHaveBeenCalledTimes(1);
    });

    it("clears A results/hasMore on edit to B and refuses Load more for stale A continuation during B pending", async () => {
        const makeMsg = (id: string, body: string) => ({
            rank: 1,
            context: {
                getEvent: () => ({
                    getId: () => id,
                    getRoomId: () => "!r1:example.org",
                    getType: () => "m.room.message",
                    isState: () => false,
                    getContent: () => ({ msgtype: "m.text", body }),
                }),
            } as never,
        });

        const resA: ISearchResults = { results: [makeMsg("$a1", "alpha")], highlights: ["alpha"], next_batch: "a-tok" };
        const resB: ISearchResults = { results: [makeMsg("$b1", "beta")], highlights: ["beta"], next_batch: undefined };

        vi.spyOn(Searching, "default").mockResolvedValueOnce(resA).mockResolvedValueOnce(resB);
        const paginateSpy = vi.spyOn(Searching, "searchPagination").mockRejectedValue(new Error("stale A page error"));

        const { result, rerender } = renderHook(({ q }: { q: string }) => useMessageSearch(q, true), {
            initialProps: { q: "alpha" },
        });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(300);
        });
        expect(result.current.results).toHaveLength(1);
        expect(result.current.hasMore).toBe(true);

        const staleLoadMoreA = result.current.loadMore;

        // Edit to B (now pending) -> A's results and hasMore must clear immediately
        rerender({ q: "beta" });
        expect(result.current.pending).toBe(true);
        expect(result.current.results).toEqual([]);
        expect(result.current.hasMore).toBe(false);

        // Attempting either current loadMore or captured staleLoadMoreA during B pending must not paginate A
        await act(async () => {
            await result.current.loadMore();
            await staleLoadMoreA();
        });
        expect(paginateSpy).not.toHaveBeenCalled();

        // Let B settle -> B unaffected, no A error
        await act(async () => {
            await vi.advanceTimersByTimeAsync(300);
        });
        expect(result.current.results.map((r) => r.context.getEvent().getId())).toEqual(["$b1"]);
        expect(result.current.error).toBeUndefined();
    });

    it("aborts in-flight Load more continuation signal on query replacement and unmount", async () => {
        const makeMsg = (id: string, body: string) => ({
            rank: 1,
            context: {
                getEvent: () => ({
                    getId: () => id,
                    getRoomId: () => "!r1:example.org",
                    getType: () => "m.room.message",
                    isState: () => false,
                    getContent: () => ({ msgtype: "m.text", body }),
                }),
            } as never,
        });

        const resA: ISearchResults = {
            results: [makeMsg("$a1", "alpha")],
            highlights: ["alpha"],
            next_batch: "a-next",
        };
        const resB: ISearchResults = { results: [makeMsg("$b1", "beta")], highlights: ["beta"], next_batch: "b-next" };
        vi.spyOn(Searching, "default").mockResolvedValueOnce(resA).mockResolvedValueOnce(resB);

        const signals: Array<AbortSignal | undefined> = [];
        vi.spyOn(Searching, "searchPagination").mockImplementation((_cli, prev) => {
            signals.push(prev.abortSignal);
            return new Promise(() => {});
        });

        const { result, rerender, unmount } = renderHook(({ q }: { q: string }) => useMessageSearch(q, true), {
            initialProps: { q: "alpha" },
        });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(300);
        });

        act(() => {
            void result.current.loadMore();
        });
        expect(signals).toHaveLength(1);
        expect(signals[0]?.aborted).toBe(false);

        // Query replacement aborts the in-flight continuation signal
        rerender({ q: "beta" });
        expect(signals[0]?.aborted).toBe(true);

        await act(async () => {
            await vi.advanceTimersByTimeAsync(300);
        });
        act(() => {
            void result.current.loadMore();
        });
        expect(signals).toHaveLength(2);
        expect(signals[1]?.aborted).toBe(false);

        // Unmount aborts the in-flight continuation signal
        unmount();
        expect(signals[1]?.aborted).toBe(true);
    });

    it("aborts real combinedPagination server search on query replace, clear, and unmount without setting error", async () => {
        const makeMsg = (id: string, body: string) => ({
            rank: 1,
            context: {
                getEvent: () => ({
                    getId: () => id,
                    getRoomId: () => "!r1:example.org",
                    getType: () => "m.room.message",
                    isState: () => false,
                    getContent: () => ({ msgtype: "m.text", body }),
                }),
            } as never,
        });

        const makeCombinedResult = (id: string, term: string): ISearchResults =>
            ({
                results: [makeMsg(id, term)],
                highlights: [term],
                next_batch: `${id}-next`,
                seshatQuery: { search_term: term, next_batch: undefined },
                _query: { search_categories: { room_events: { search_term: term } } },
                serverSideNextBatch: `${id}-srv-next`,
                oldestEventFrom: "local",
            }) as unknown as ISearchResults;

        vi.spyOn(EventIndexPeg, "get").mockReturnValue({
            search: vi.fn(),
            crawlingRooms: () => ({ crawlingRooms: new Set() }),
        } as never);
        vi.spyOn(Searching, "default")
            .mockResolvedValueOnce(makeCombinedResult("$a1", "alpha"))
            .mockResolvedValueOnce(makeCombinedResult("$b1", "beta"))
            .mockResolvedValueOnce(makeCombinedResult("$c1", "gamma"));

        const receivedSignals: Array<AbortSignal | undefined> = [];
        mockClient.search = vi.fn((_opts, abortSignal) => {
            receivedSignals.push(abortSignal);
            return new Promise((_resolve, reject) => {
                if (abortSignal) {
                    const onAbort = (): void => reject(new DOMException("Aborted", "AbortError"));
                    if (abortSignal.aborted) {
                        onAbort();
                    } else {
                        abortSignal.addEventListener("abort", onAbort, { once: true });
                    }
                }
            });
        }) as never;

        const { result, rerender, unmount } = renderHook(({ q }: { q: string }) => useMessageSearch(q, true), {
            initialProps: { q: "alpha" },
        });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(300);
        });

        // 1. Query replacement aborts real combinedPagination's client.search signal
        act(() => {
            void result.current.loadMore();
        });
        expect(receivedSignals).toHaveLength(1);
        expect(receivedSignals[0]).toBeInstanceOf(AbortSignal);
        expect(receivedSignals[0]?.aborted).toBe(false);

        await act(async () => {
            rerender({ q: "beta" });
            await Promise.resolve();
        });
        expect(receivedSignals[0]?.aborted).toBe(true);
        expect(result.current.error).toBeUndefined();

        // 2. Query clear aborts real combinedPagination's client.search signal
        await act(async () => {
            await vi.advanceTimersByTimeAsync(300);
        });
        act(() => {
            void result.current.loadMore();
        });
        expect(receivedSignals).toHaveLength(2);
        expect(receivedSignals[1]).toBeInstanceOf(AbortSignal);
        expect(receivedSignals[1]?.aborted).toBe(false);

        await act(async () => {
            rerender({ q: "" });
            await Promise.resolve();
        });
        expect(receivedSignals[1]?.aborted).toBe(true);
        expect(result.current.error).toBeUndefined();

        // 3. Unmount aborts real combinedPagination's client.search signal
        rerender({ q: "gamma" });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(300);
        });
        act(() => {
            void result.current.loadMore();
        });
        expect(receivedSignals).toHaveLength(3);
        expect(receivedSignals[2]).toBeInstanceOf(AbortSignal);
        expect(receivedSignals[2]?.aborted).toBe(false);

        await act(async () => {
            unmount();
            await Promise.resolve();
        });
        expect(receivedSignals[2]?.aborted).toBe(true);
    });
});
