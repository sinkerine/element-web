/*
Copyright 2026 sinkerine

SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

import React, { type JSX } from "react";
import classNames from "classnames";
import { NotificationDecoration, type NotificationDecorationData } from "@element-hq/web-shared-components";

interface Props {
    roomName: string;
    timeLabel: string;
    unread: boolean;
    rootPreview: string;
    latestPreview: string;
    decoration: NotificationDecorationData | null;
    labelId: string;
    detailsId: string;
}

/**
 * Option T3 multiline empty-state thread row content for Spotlight.
 */
export function ThreadResultDetails({
    roomName,
    timeLabel,
    unread,
    rootPreview,
    latestPreview,
    decoration,
    labelId,
    detailsId,
}: Props): JSX.Element {
    return (
        <div className="mx_SpotlightDialog_result_threadDetails">
            <div className="mx_SpotlightDialog_result_threadHeader">
                <span
                    id={labelId}
                    className={classNames("mx_SpotlightDialog_result_threadRoom", {
                        mx_SpotlightDialog_result_threadRoom_unread: unread,
                    })}
                >
                    {roomName}
                </span>
                {timeLabel && <span className="mx_SpotlightDialog_result_threadTime">{timeLabel}</span>}
                {decoration && (
                    <span className="mx_SpotlightDialog_result_threadDecoration">
                        <NotificationDecoration {...decoration} />
                    </span>
                )}
            </div>
            {rootPreview && (
                <div className="mx_SpotlightDialog_result_threadRoot">
                    <span aria-hidden="true">↳ </span>
                    {rootPreview}
                </div>
            )}
            <div id={detailsId} className="mx_SpotlightDialog_result_threadLatest">
                {latestPreview}
            </div>
        </div>
    );
}
