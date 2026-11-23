/*
Copyright 2024 New Vector Ltd.
Copyright 2022 The Matrix.org Foundation C.I.C.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

import { useCallback, useEffect, useRef, useState } from "react";
import { MatrixError } from "matrix-js-sdk/src/matrix";

import { MatrixClientPeg } from "../MatrixClientPeg";
import { useLatestResult } from "./useLatestResult";

export interface IProfileInfoOpts {
    query?: string;
}

export interface IProfileInfo {
    user_id: string;
    avatar_url?: string;
    display_name?: string;
}

export const useProfileInfo = (): {
    ready: boolean;
    loading: boolean;
    profile: IProfileInfo | null;
    error?: Error | true;
    search(this: void, opts: IProfileInfoOpts): Promise<boolean>;
} => {
    const [profile, setProfile] = useState<IProfileInfo | null>(null);

    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<Error | true | undefined>();
    const requestIdRef = useRef(0);

    const [updateQuery, updateResult] = useLatestResult<string | undefined, IProfileInfo | null>(setProfile);

    useEffect(() => {
        const reqRef = requestIdRef;
        return () => {
            reqRef.current += 1;
        };
    }, []);

    const search = useCallback(
        async ({ query: term }: IProfileInfoOpts): Promise<boolean> => {
            const reqId = ++requestIdRef.current;
            updateQuery(term);
            setError(undefined);
            if (!term?.length || !term.startsWith("@") || !term.includes(":")) {
                setProfile(null);
                setLoading(false);
                return true;
            }

            setLoading(true);
            try {
                const result = await MatrixClientPeg.safeGet().getProfileInfo(term);
                if (requestIdRef.current !== reqId) return false;
                updateResult(term, {
                    user_id: term,
                    avatar_url: result.avatar_url,
                    display_name: result.displayname,
                });
                return true;
            } catch (e) {
                if (requestIdRef.current !== reqId) return false;
                if (!(e instanceof MatrixError && (e.httpStatus === 404 || e.errcode === "M_NOT_FOUND"))) {
                    setError(e instanceof Error ? e : true);
                }
                console.error("Could not fetch profile info for params", { term }, e);
                updateResult(term, null);
                return false;
            } finally {
                if (requestIdRef.current === reqId) {
                    setLoading(false);
                }
            }
        },
        [updateQuery, updateResult],
    );

    return {
        ready: true,
        loading,
        profile,
        error,
        search,
    } as const;
};
