/*
Copyright 2026 sinkerine

SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

// @vitest-environment happy-dom

import { describe, it, expect, beforeEach, vi } from "vitest";
import { renderHook, act } from "test-utils-rtl";
import { type MatrixClient } from "matrix-js-sdk/src/matrix";
import { stubClient } from "test-utils";

import { useProfileInfo } from "./useProfileInfo";
import { MatrixClientPeg } from "../MatrixClientPeg";

describe("useProfileInfo", () => {
    let cli: MatrixClient;

    beforeEach(() => {
        stubClient();
        cli = MatrixClientPeg.safeGet();
    });

    it("ignores late fulfillment and rejection after unmount", async () => {
        const consoleErrSpy = vi.spyOn(console, "error").mockImplementation(() => {});
        let resolveProfile!: (val: { displayname?: string; avatar_url?: string }) => void;
        cli.getProfileInfo = () =>
            new Promise((resolve) => {
                resolveProfile = resolve;
            });

        const view1 = renderHook(() => useProfileInfo());
        let p1!: Promise<boolean>;
        act(() => {
            p1 = view1.result.current.search({ query: "@bob:matrix.org" });
        });
        view1.unmount();

        resolveProfile({ displayname: "Bob" });
        await expect(p1).resolves.toBe(false);

        let rejectProfile!: (err: Error) => void;
        cli.getProfileInfo = () =>
            new Promise((_resolve, reject) => {
                rejectProfile = reject;
            });
        const view2 = renderHook(() => useProfileInfo());
        let p2!: Promise<boolean>;
        act(() => {
            p2 = view2.result.current.search({ query: "@bob:matrix.org" });
        });
        view2.unmount();

        rejectProfile(new Error("late profile failure"));
        await expect(p2).resolves.toBe(false);
        expect(consoleErrSpy).not.toHaveBeenCalled();
        consoleErrSpy.mockRestore();
    });
});
