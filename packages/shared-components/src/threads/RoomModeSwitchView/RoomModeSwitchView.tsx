/*
Copyright 2026 sinkerine

SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE in the repository root for full details.
*/

import React, { type JSX } from "react";

import { useI18n } from "../../core/i18n/i18nContext";
import styles from "./RoomModeSwitchView.module.css";

/** The selected mode and callback for the room's segmented layout switch. */
export interface RoomModeSwitchViewProps {
    mode: "threads" | "timeline";
    onChange: (mode: RoomModeSwitchViewProps["mode"]) => void;
}

/** Switches between Threads and Timeline for the current room. */
export function RoomModeSwitchView({ mode, onChange }: RoomModeSwitchViewProps): JSX.Element {
    const { translate: _t } = useI18n();
    return (
        <div className={styles.switch} role="group" aria-label={_t("threads_layout|room_layout")}>
            <button type="button" aria-pressed={mode === "threads"} onClick={() => onChange("threads")}>
                {_t("common|threads")}
            </button>
            <button type="button" aria-pressed={mode === "timeline"} onClick={() => onChange("timeline")}>
                {_t("threads_layout|timeline")}
            </button>
        </div>
    );
}
