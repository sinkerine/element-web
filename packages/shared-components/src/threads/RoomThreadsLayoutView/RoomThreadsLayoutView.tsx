/*
Copyright 2026 sinkerine

SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE in the repository root for full details.
*/

import React, {
    type JSX,
    type KeyboardEvent,
    type PointerEvent,
    type ReactNode,
    useEffect,
    useRef,
    useState,
} from "react";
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
    railWidth: number;
}

/** User and measurement events emitted by the Threads layout. */
export interface RoomThreadsLayoutActions {
    selectThread: (threadId: string) => void;
    startNewThread: () => void;
    showList: () => void;
    setNarrow: (narrow: boolean) => void;
    setRailWidth: (width: number) => void;
}

/** View model contract for the room's Threads layout. */
export type RoomThreadsLayoutViewModel = ViewModel<RoomThreadsLayoutSnapshot, RoomThreadsLayoutActions>;

/** Minimum container width for the rail and thread to appear side by side. */
export const ROOM_THREADS_NARROW_BREAKPOINT = 720;

/** Default width of the thread rail in pixels. */
export const ROOM_THREADS_RAIL_DEFAULT_WIDTH = 300;

/** Minimum width of the thread rail in pixels. */
export const ROOM_THREADS_RAIL_MIN_WIDTH = 200;

/** Maximum width of the thread rail in pixels. */
export const ROOM_THREADS_RAIL_MAX_WIDTH = 600;

/** Minimum width reserved for the main thread pane in pixels. */
export const ROOM_THREADS_MAIN_MIN_WIDTH = 360;

const KEYBOARD_RESIZE_STEP = 16;
const KEYBOARD_RESIZE_LARGE_STEP = 48;

/** Clamp a thread rail width to the supported bounds and available container space. */
export function clampRoomThreadsRailWidth(width: number, containerWidth?: number): number {
    if (!Number.isFinite(width)) return ROOM_THREADS_RAIL_DEFAULT_WIDTH;
    const max =
        containerWidth && containerWidth > 0
            ? Math.max(
                  ROOM_THREADS_RAIL_MIN_WIDTH,
                  Math.min(ROOM_THREADS_RAIL_MAX_WIDTH, containerWidth - ROOM_THREADS_MAIN_MIN_WIDTH),
              )
            : ROOM_THREADS_RAIL_MAX_WIDTH;
    return Math.round(Math.min(max, Math.max(ROOM_THREADS_RAIL_MIN_WIDTH, width)));
}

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
    const rail = useRef<HTMLElement>(null);
    const stopDragRef = useRef<(() => void) | null>(null);
    const [containerWidth, setContainerWidth] = useState<number>();
    const [dragWidth, setDragWidth] = useState<number | null>(null);

    useEffect(() => {
        if (!container.current || typeof ResizeObserver === "undefined") return;
        const observer = new ResizeObserver(([entry]) => {
            if (!entry) return;
            setContainerWidth(entry.contentRect.width);
            vm.setNarrow(entry.contentRect.width < ROOM_THREADS_NARROW_BREAKPOINT);
        });
        observer.observe(container.current);
        return () => observer.disconnect();
    }, [vm]);

    useEffect(() => () => stopDragRef.current?.(), []);

    const getContainerWidth = (): number | undefined => {
        const measured = container.current?.getBoundingClientRect().width;
        return measured && measured > 0 ? measured : containerWidth;
    };

    const getDirectionSign = (): number => {
        if (!container.current || typeof getComputedStyle === "undefined") return 1;
        return getComputedStyle(container.current).direction === "rtl" ? -1 : 1;
    };

    const currentContainerWidth = getContainerWidth();
    const maxWidth =
        currentContainerWidth && currentContainerWidth > 0
            ? Math.max(
                  ROOM_THREADS_RAIL_MIN_WIDTH,
                  Math.min(ROOM_THREADS_RAIL_MAX_WIDTH, currentContainerWidth - ROOM_THREADS_MAIN_MIN_WIDTH),
              )
            : ROOM_THREADS_RAIL_MAX_WIDTH;
    const effectiveWidth = clampRoomThreadsRailWidth(dragWidth ?? s.railWidth, currentContainerWidth);

    const onResizerPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
        if (event.button !== 0) return;
        event.preventDefault();
        stopDragRef.current?.();

        const startX = event.clientX;
        const measuredRail = rail.current?.getBoundingClientRect().width;
        const startWidth = measuredRail && measuredRail > 0 ? measuredRail : effectiveWidth;
        const sign = getDirectionSign();
        let latestWidth = clampRoomThreadsRailWidth(startWidth, getContainerWidth());
        setDragWidth(latestWidth);

        try {
            event.currentTarget.setPointerCapture?.(event.pointerId);
        } catch {
            // Synthetic events in tests may not have an active pointer id to capture.
        }

        const onPointerMove = (moveEvent: globalThis.PointerEvent): void => {
            latestWidth = clampRoomThreadsRailWidth(
                startWidth + (moveEvent.clientX - startX) * sign,
                getContainerWidth(),
            );
            setDragWidth(latestWidth);
        };

        const cleanup = (): void => {
            window.removeEventListener("pointermove", onPointerMove);
            window.removeEventListener("pointerup", onPointerFinish);
            window.removeEventListener("pointercancel", onPointerFinish);
            stopDragRef.current = null;
        };

        const onPointerFinish = (): void => {
            cleanup();
            setDragWidth(null);
            vm.setRailWidth(latestWidth);
        };

        window.addEventListener("pointermove", onPointerMove);
        window.addEventListener("pointerup", onPointerFinish);
        window.addEventListener("pointercancel", onPointerFinish);
        stopDragRef.current = cleanup;
    };

    const onResizerKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
        const sign = getDirectionSign();
        const step = event.shiftKey ? KEYBOARD_RESIZE_LARGE_STEP : KEYBOARD_RESIZE_STEP;
        let nextWidth: number | undefined;
        if (event.key === "ArrowRight") nextWidth = effectiveWidth + step * sign;
        else if (event.key === "ArrowLeft") nextWidth = effectiveWidth - step * sign;
        else if (event.key === "Home") nextWidth = ROOM_THREADS_RAIL_MIN_WIDTH;
        else if (event.key === "End") nextWidth = maxWidth;
        if (nextWidth === undefined) return;
        event.preventDefault();
        vm.setRailWidth(clampRoomThreadsRailWidth(nextWidth, getContainerWidth()));
    };

    return (
        <div
            ref={container}
            className={styles.layout}
            data-narrow={s.narrow}
            data-resizing={dragWidth !== null ? "true" : undefined}
        >
            {(!s.narrow || s.narrowPane === "list") && (
                <section
                    ref={rail}
                    className={styles.rail}
                    style={s.narrow ? undefined : { flexBasis: `${effectiveWidth}px` }}
                    aria-label={_t("threads_layout|room_threads")}
                >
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
            {!s.narrow && (
                <div
                    role="separator"
                    aria-orientation="vertical"
                    aria-label={_t("threads_layout|resize_threads")}
                    aria-valuemin={ROOM_THREADS_RAIL_MIN_WIDTH}
                    aria-valuemax={maxWidth}
                    aria-valuenow={effectiveWidth}
                    tabIndex={0}
                    className={styles.resizer}
                    data-resizing={dragWidth !== null ? "true" : undefined}
                    onPointerDown={onResizerPointerDown}
                    onKeyDown={onResizerKeyDown}
                    onDoubleClick={() => vm.setRailWidth(ROOM_THREADS_RAIL_DEFAULT_WIDTH)}
                >
                    <div className={styles.resizerLine} />
                </div>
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
