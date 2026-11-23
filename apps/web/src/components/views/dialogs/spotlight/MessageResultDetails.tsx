/*
Copyright 2026 sinkerine

SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

import React, { type JSX } from "react";

import { buildHighlightParts } from "./spotlightUtils";

interface Props {
    roomName: string;
    senderName: string;
    timeLabel: string;
    snippet: string;
    highlights: string[];
    labelId: string;
    detailsId: string;
}

/**
 * Compact multiline message result row content for Spotlight.
 */
export function MessageResultDetails({
    roomName,
    senderName,
    timeLabel,
    snippet,
    highlights,
    labelId,
    detailsId,
}: Props): JSX.Element {
    const parts = buildHighlightParts(snippet, highlights);

    return (
        <div className="mx_SpotlightDialog_result_messageDetails">
            <div className="mx_SpotlightDialog_result_messageHeader">
                <span id={labelId} className="mx_SpotlightDialog_result_messageSender">
                    {senderName}
                </span>
                <span className="mx_SpotlightDialog_result_messageRoom">{roomName}</span>
                {timeLabel && <span className="mx_SpotlightDialog_result_messageTime">{timeLabel}</span>}
            </div>
            <div id={detailsId} className="mx_SpotlightDialog_result_messageSnippet">
                {parts.map((part) =>
                    part.highlight ? (
                        <mark key={part.offset} className="mx_SpotlightDialog_highlight">
                            {part.text}
                        </mark>
                    ) : (
                        <React.Fragment key={part.offset}>{part.text}</React.Fragment>
                    ),
                )}
            </div>
        </div>
    );
}
