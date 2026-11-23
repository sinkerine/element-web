/*
Copyright 2024 New Vector Ltd.
Copyright 2022 The Matrix.org Foundation C.I.C.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

// @vitest-environment happy-dom

import { describe, it, expect, beforeEach, vi } from "vitest";
import { waitFor, renderHook, act } from "test-utils-rtl";
import { type MatrixClient } from "matrix-js-sdk/src/matrix";
import { stubClient } from "test-utils";

import { useUserDirectory } from "./useUserDirectory";
import { MatrixClientPeg } from "../MatrixClientPeg";

function render() {
    return renderHook(() => useUserDirectory());
}

describe("useUserDirectory", () => {
    let cli: MatrixClient;

    beforeEach(() => {
        stubClient();
        cli = MatrixClientPeg.safeGet();

        cli.getDomain = () => "matrix.org";
        cli.getThirdpartyProtocols = () => Promise.resolve({});
        cli.searchUserDirectory = ({ term: query }) =>
            Promise.resolve({
                results: [
                    {
                        user_id: "@bob:matrix.org",
                        display_name: query,
                    },
                ],
                limited: false,
            });
    });

    it("search for users in the identity server", async () => {
        const query = "Bob";
        const { result } = render();

        await act(async () => {
            await result.current.search({ limit: 1, query });
        });
        await waitFor(() => {
            expect(result.current.ready).toBe(true);
            expect(result.current.loading).toBe(false);
        });

        expect(result.current.users[0].name).toBe(query);
    });

    it("should work with empty queries", async () => {
        const query = "";
        const { result } = render();

        await act(async () => {
            await result.current.search({ limit: 1, query });
        });
        await waitFor(() => expect(result.current.ready).toBe(true));

        expect(result.current.loading).toBe(false);
        expect(result.current.users).toEqual([]);
    });

    it("should recover from a server exception", async () => {
        cli.searchUserDirectory = () => {
            throw new Error("Oops");
        };
        const query = "Bob";

        const { result } = render();

        await act(async () => {
            await result.current.search({ limit: 1, query });
        });
        await waitFor(() => expect(result.current.ready).toBe(true));

        expect(result.current.loading).toBe(false);
        expect(result.current.users).toEqual([]);
    });

    it("ignores late fulfillment and rejection after unmount", async () => {
        const consoleErrSpy = vi.spyOn(console, "error").mockImplementation(() => {});
        let resolveSearch!: (val: {
            results: Array<{ user_id: string; display_name: string }>;
            limited: boolean;
        }) => void;
        cli.searchUserDirectory = () =>
            new Promise((resolve) => {
                resolveSearch = resolve;
            });

        const view1 = render();
        let p1!: Promise<boolean>;
        act(() => {
            p1 = view1.result.current.search({ limit: 10, query: "bob" });
        });
        view1.unmount();

        resolveSearch({ results: [{ user_id: "@bob:matrix.org", display_name: "Bob" }], limited: false });
        await expect(p1).resolves.toBe(false);

        let rejectSearch!: (err: Error) => void;
        cli.searchUserDirectory = () =>
            new Promise((_resolve, reject) => {
                rejectSearch = reject;
            });
        const view2 = render();
        let p2!: Promise<boolean>;
        act(() => {
            p2 = view2.result.current.search({ limit: 10, query: "bob" });
        });
        view2.unmount();

        rejectSearch(new Error("late failure"));
        await expect(p2).resolves.toBe(false);
        expect(consoleErrSpy).not.toHaveBeenCalled();
        consoleErrSpy.mockRestore();
    });
});
