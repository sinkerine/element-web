/*
Copyright 2024 New Vector Ltd.
Copyright 2022 The Matrix.org Foundation C.I.C.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

import { useCallback, useEffect, useRef, useState } from "react";

import { MatrixClientPeg } from "../MatrixClientPeg";
import { DirectoryMember } from "../utils/direct-messages";
import { useLatestResult } from "./useLatestResult";

export interface IUserDirectoryOpts {
    limit: number;
    query: string;
}

export const useUserDirectory = (): {
    ready: boolean;
    loading: boolean;
    users: DirectoryMember[];
    error?: Error | true;
    search(this: void, opts: IUserDirectoryOpts): Promise<boolean>;
} => {
    const [users, setUsers] = useState<DirectoryMember[]>([]);

    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<Error | true | undefined>();
    const requestIdRef = useRef(0);

    const [updateQuery, updateResult] = useLatestResult<{ term: string; limit?: number }, DirectoryMember[]>(setUsers);

    useEffect(() => {
        const reqRef = requestIdRef;
        return () => {
            reqRef.current += 1;
        };
    }, []);

    const search = useCallback(
        async ({ limit = 20, query: term }: IUserDirectoryOpts): Promise<boolean> => {
            const reqId = ++requestIdRef.current;
            const opts = { limit, term };
            updateQuery(opts);
            setError(undefined);

            if (!term?.length) {
                setUsers([]);
                setLoading(false);
                return true;
            }

            try {
                setLoading(true);
                const { results } = await MatrixClientPeg.safeGet().searchUserDirectory(opts);
                if (requestIdRef.current !== reqId) return false;
                updateResult(
                    opts,
                    results.map((user) => new DirectoryMember(user)),
                );
                return true;
            } catch (e) {
                if (requestIdRef.current !== reqId) return false;
                setError(e instanceof Error ? e : true);
                console.error("Could not fetch user in user directory for params", { limit, term }, e);
                updateResult(opts, []);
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
        users,
        error,
        search,
    } as const;
};
