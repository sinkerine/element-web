/*
Copyright 2026 sinkerine

SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE in the repository root for full details.
*/

import React, { type JSX, type ReactNode, useEffect, useRef } from "react";
import { Button, Text } from "@vector-im/compound-web";
import ChevronLeftIcon from "@vector-im/compound-design-tokens/assets/web/icons/chevron-left";

import { type ViewModel, useViewModel } from "../../core/viewmodel";
import { useI18n } from "../../core/i18n/i18nContext";
import styles from "./RoomThreadsLayoutView.module.css";

/** The visible pane when there is not room for both panes. */
export type RoomThreadsLayoutPane = "list" | "main";

/** A thread with its root, latest reply and unread state. */
export interface RoomThreadListItem {
    id: string;
    root: string;
    latest: string;
    replyCount: number;
    time: string;
    avatar: ReactNode;
    decoration: ReactNode;
    unread: boolean;
}

/** State needed to present the Threads layout. */
export interface RoomThreadsLayoutSnapshot {
    rows: RoomThreadListItem[];
    loading: boolean;
    selectedThreadId: string | null;
    narrow: boolean;
    narrowPane: RoomThreadsLayoutPane;
    canStartThread: boolean;
}

/** User and measurement events emitted by the Threads layout. */
export interface RoomThreadsLayoutActions {
    selectThread: (threadId: string) => void;
    startNewThread: () => void;
    showList: () => void;
    setNarrow: (narrow: boolean) => void;
}

/** View model contract for the room's Threads layout. */
export type RoomThreadsLayoutViewModel = ViewModel<RoomThreadsLayoutSnapshot, RoomThreadsLayoutActions>;

/** Minimum container width for the rail and thread to appear side by side. */
export const ROOM_THREADS_NARROW_BREAKPOINT = 720;

/** Renders the room's thread rail and the active thread or new-thread composer. */
export function RoomThreadsLayoutView({
    vm,
    renderThread,
    renderNewThreadComposer,
}: {
    vm: RoomThreadsLayoutViewModel;
    renderThread: (threadId: string) => ReactNode;
    renderNewThreadComposer: () => ReactNode;
}): JSX.Element {
    const { translate: _t } = useI18n();
    const s = useViewModel(vm);
    const container = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (!container.current || typeof ResizeObserver === "undefined") return;
        const observer = new ResizeObserver(([entry]) => {
            if (entry) vm.setNarrow(entry.contentRect.width < ROOM_THREADS_NARROW_BREAKPOINT);
        });
        observer.observe(container.current);
        return () => observer.disconnect();
    }, [vm]);

    return (
        <div ref={container} className={styles.layout} data-narrow={s.narrow}>
            {(!s.narrow || s.narrowPane === "list") && (
                <section className={styles.rail} aria-label={_t("threads_layout|room_threads")}>
                    <Button className={styles.newThread} disabled={!s.canStartThread} onClick={vm.startNewThread}>
                        {_t("threads_layout|new_thread")}
                    </Button>
                    <div className={styles.scroll}>
                        {s.rows.length > 0 ? (
                            <ul className={styles.rows}>
                                {s.rows.map((row) => (
                                    <li key={row.id}>
                                        <button
                                            type="button"
                                            className={styles.row}
                                            onClick={() => vm.selectThread(row.id)}
                                            aria-current={s.selectedThreadId === row.id ? "true" : undefined}
                                            data-unread={row.unread}
                                        >
                                            {row.avatar}
                                            <span className={styles.preview}>
                                                <strong>{row.root}</strong>
                                                {row.latest && <span>{row.latest}</span>}
                                                <span>
                                                    {_t("threads_layout|reply_count", { count: row.replyCount })}
                                                </span>
                                            </span>
                                            <span className={styles.activity}>
                                                {row.time}
                                                {row.decoration}
                                            </span>
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        ) : (
                            <Text className={styles.status} size="sm" as="p" role="status">
                                {s.loading ? _t("threads_layout|loading") : _t("threads_layout|empty")}
                            </Text>
                        )}
                    </div>
                </section>
            )}
            {(!s.narrow || s.narrowPane === "main") && (
                <main className={styles.main}>
                    {s.narrow && (
                        <div className={styles.back}>
                            <Button kind="tertiary" Icon={ChevronLeftIcon} onClick={vm.showList}>
                                {_t("threads_layout|back_to_threads")}
                            </Button>
                        </div>
                    )}
                    {s.selectedThreadId ? (
                        renderThread(s.selectedThreadId)
                    ) : (
                        <div className={styles.stage}>
                            <Text size="lg" weight="semibold" as="h2">
                                {_t("threads_layout|new_thread")}
                            </Text>
                            <Text size="sm" as="p">
                                {!s.loading && !s.rows.length
                                    ? _t("threads_layout|empty_hint")
                                    : _t("threads_layout|composer_hint")}
                            </Text>
                            {renderNewThreadComposer()}
                        </div>
                    )}
                </main>
            )}
        </div>
    );
}
