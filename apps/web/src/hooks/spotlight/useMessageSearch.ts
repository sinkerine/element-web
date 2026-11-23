/*
Copyright 2026 sinkerine

SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type ISearchResults, type SearchResult } from "matrix-js-sdk/src/matrix";

import eventSearch, { searchPagination } from "../../Searching";
import { isSpotlightMessageEvent } from "../../components/views/dialogs/spotlight/spotlightUtils";
import EventIndexPeg from "../../indexing/EventIndexPeg";
import { MatrixClientPeg } from "../../MatrixClientPeg";

const MESSAGE_SEARCH_DEBOUNCE_MS = 300;

function countDistinctValidMessages(results: SearchResult[]): number {
    const seen = new Set<string>();
    for (const res of results) {
        const event = res.context.getEvent();
        if (!isSpotlightMessageEvent(event)) continue;
        const id = event.getId();
        if (id) seen.add(id);
    }
    return seen.size;
}

export interface MessageSearchState {
    /** Current message search results. */
    results: SearchResult[];
    /** Highlighted terms returned by the homeserver/index. */
    highlights: string[];
    /** True while the initial search request for the current query is in flight. */
    loading: boolean;
    /** True while loading the next page of results. */
    loadingMore: boolean;
    /** True while debouncing or in flight for the current enabled query. */
    pending: boolean;
    /** True when another page of results is available via `loadMore`. */
    hasMore: boolean;
    /** Error encountered during the latest message search or pagination. */
    error?: Error | true;
    /** Fetch the next page of results. */
    loadMore: () => Promise<void>;
    /** True on Web (`EventIndexPeg.get() === null`) when the user has encrypted rooms that cannot be searched. */
    isEncryptedRoomsOmitted: boolean;
    /** True on Desktop when Seshat is still indexing rooms. */
    isSeshatIncomplete: boolean;
    /** True on Desktop when Seshat failed to initialize. */
    hasSeshatError: boolean;
}

/**
 * Debounced, abortable all-rooms message search hook for Spotlight.
 */
export function useMessageSearch(query: string, enabled: boolean): MessageSearchState {
    const cli = MatrixClientPeg.safeGet();
    const trimmedQuery = query.trim();
    const isGuest = cli.isGuest();
    const shouldSearch = enabled && trimmedQuery.length > 0 && !isGuest;

    const [searchState, setSearchState] = useState<{ results: ISearchResults; generation: number } | null>(null);
    const [loading, setLoading] = useState(false);
    const [loadingMore, setLoadingMore] = useState(false);
    const [debouncing, setDebouncing] = useState(false);
    const [error, setError] = useState<Error | true | undefined>();

    const requestIdRef = useRef(0);
    const abortControllerRef = useRef<AbortController | null>(null);
    const paginationAbortControllerRef = useRef<AbortController | null>(null);

    useEffect(() => {
        paginationAbortControllerRef.current?.abort();
        paginationAbortControllerRef.current = null;
        setLoadingMore(false);
        setSearchState(null);

        if (!shouldSearch) {
            abortControllerRef.current?.abort();
            abortControllerRef.current = null;
            requestIdRef.current += 1;
            setLoading(false);
            setDebouncing(false);
            setError(undefined);
            return;
        }

        abortControllerRef.current?.abort();
        const controller = new AbortController();
        abortControllerRef.current = controller;
        const currentRequestId = ++requestIdRef.current;

        setDebouncing(true);
        setError(undefined);

        const timer = globalThis.setTimeout(async () => {
            if (requestIdRef.current !== currentRequestId || controller.signal.aborted) {
                return;
            }
            setDebouncing(false);
            setLoading(true);
            try {
                let res = await eventSearch(cli, trimmedQuery, undefined, controller.signal);
                let extraPages = 0;
                while (res?.next_batch && countDistinctValidMessages(res.results) === 0 && extraPages < 5) {
                    if (requestIdRef.current !== currentRequestId || controller.signal.aborted) {
                        return;
                    }
                    const next = await searchPagination(cli, {
                        ...res,
                        results: [...res.results],
                        abortSignal: controller.signal,
                    });
                    if (!next) break;
                    res = next;
                    extraPages += 1;
                }
                if (requestIdRef.current !== currentRequestId || controller.signal.aborted) {
                    return;
                }
                // Clone to decouple React state identity from SDKs (e.g. backPaginateRoomEventsSearch) that mutate ISearchResults in place
                setSearchState(
                    res ? { results: { ...res, results: [...res.results] }, generation: currentRequestId } : null,
                );
            } catch (err) {
                if (
                    requestIdRef.current !== currentRequestId ||
                    controller.signal.aborted ||
                    (err instanceof Error && err.name === "AbortError")
                ) {
                    return;
                }
                setError(err instanceof Error ? err : true);
                setSearchState(null);
            } finally {
                if (requestIdRef.current === currentRequestId) {
                    setLoading(false);
                }
            }
        }, MESSAGE_SEARCH_DEBOUNCE_MS);

        return () => {
            clearTimeout(timer);
            controller.abort();
            paginationAbortControllerRef.current?.abort();
            paginationAbortControllerRef.current = null;
            requestIdRef.current += 1;
        };
    }, [cli, shouldSearch, trimmedQuery]);

    const loadMore = useCallback(async (): Promise<void> => {
        if (!searchState?.results.next_batch || loadingMore || debouncing || loading) return;
        const resultGeneration = searchState.generation;
        if (requestIdRef.current !== resultGeneration) return;
        paginationAbortControllerRef.current?.abort();
        const controller = new AbortController();
        paginationAbortControllerRef.current = controller;
        setLoadingMore(true);
        setError(undefined);
        const prevCount = countDistinctValidMessages(searchState.results.results);
        try {
            let next = await searchPagination(cli, {
                ...searchState.results,
                results: [...searchState.results.results],
                abortSignal: controller.signal,
            });
            if (requestIdRef.current !== resultGeneration || controller.signal.aborted) return;
            let extraPages = 0;
            while (next?.next_batch && countDistinctValidMessages(next.results) <= prevCount && extraPages < 5) {
                if (requestIdRef.current !== resultGeneration || controller.signal.aborted) return;
                const further = await searchPagination(cli, {
                    ...next,
                    results: [...next.results],
                    abortSignal: controller.signal,
                });
                if (requestIdRef.current !== resultGeneration || controller.signal.aborted) return;
                if (!further) break;
                next = further;
                extraPages += 1;
            }
            if (requestIdRef.current !== resultGeneration || controller.signal.aborted) return;
            if (next) {
                setSearchState({
                    results: { ...next, results: [...next.results] },
                    generation: resultGeneration,
                });
            }
        } catch (err) {
            if (requestIdRef.current !== resultGeneration || controller.signal.aborted) return;
            setError(err instanceof Error ? err : true);
        } finally {
            if (requestIdRef.current === resultGeneration && !controller.signal.aborted) {
                setLoadingMore(false);
            }
        }
    }, [cli, searchState, loadingMore, debouncing, loading]);

    const eventIndex = EventIndexPeg.get();
    const hasSeshatError = Boolean(EventIndexPeg.error);
    const isSeshatIncomplete = Boolean(eventIndex && eventIndex.crawlingRooms().crawlingRooms.size > 0);
    const isEncryptedRoomsOmitted = useMemo(() => {
        if (eventIndex !== null) return false;
        return cli.getVisibleRooms().some((room) => cli.isRoomEncrypted(room.roomId));
    }, [cli, eventIndex]);

    const pending = shouldSearch && (debouncing || loading);
    const activeResults = searchState?.results ?? null;

    const filteredResults = useMemo(() => {
        const seen = new Set<string>();
        const out: SearchResult[] = [];
        for (const res of activeResults?.results ?? []) {
            const event = res.context.getEvent();
            if (!isSpotlightMessageEvent(event)) continue;
            const eventId = event.getId();
            if (!eventId || seen.has(eventId)) continue;
            seen.add(eventId);
            out.push(res);
        }
        return out;
    }, [activeResults]);

    return {
        results: filteredResults,
        highlights: activeResults?.highlights ?? [],
        loading,
        loadingMore,
        pending,
        hasMore: Boolean(!pending && activeResults?.next_batch),
        error,
        loadMore,
        isEncryptedRoomsOmitted,
        isSeshatIncomplete,
        hasSeshatError,
    };
}
