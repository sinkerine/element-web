/*
Copyright 2026 sinkerine

SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE in the repository root for full details.
*/

// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_STYLES } from "./FileDownloader";

describe("FileDownloader", () => {
    let FileDownloader: typeof import("./FileDownloader").FileDownloader;
    let iframe: HTMLIFrameElement;
    let iframeReady: (() => void) | undefined;
    const postMessage = vi.fn();
    const blob = new Blob(["original bytes"]);

    beforeEach(async () => {
        // Reset only the real module's managed iframe singleton between platform-edge fixtures.
        vi.resetModules();
        ({ FileDownloader } = await import("./FileDownloader"));
        iframe = document.createElement("iframe");
        iframeReady = undefined;
        // Keep happy-dom's automatic about:blank load separate from the controlled usercontent readiness.
        Object.defineProperty(iframe, "onload", {
            configurable: true,
            get: () => null,
            set: (ready: () => void) => {
                iframeReady = ready;
            },
        });
        Object.defineProperty(iframe, "src", { configurable: true, set: vi.fn() });
        Object.defineProperty(iframe, "contentWindow", { value: { postMessage }, configurable: true });
        const createElement = document.createElement.bind(document);
        vi.spyOn(document, "createElement").mockImplementation((tag, options) =>
            tag === "iframe" ? iframe : createElement(tag, options),
        );
        postMessage.mockClear();
    });

    afterEach(() => {
        vi.restoreAllMocks();
        iframe.remove();
    });

    it("should cancel before creating a managed iframe", async () => {
        const controller = new AbortController();
        controller.abort();
        const pending = new FileDownloader().download({ blob, name: "report.pdf", signal: controller.signal });
        iframeReady?.();
        await pending;
        expect(document.createElement).not.toHaveBeenCalled();
        expect(postMessage).not.toHaveBeenCalled();
    });

    it("should cancel while waiting for managed iframe readiness", async () => {
        const controller = new AbortController();
        const pending = new FileDownloader().download({ blob, name: "report.pdf", signal: controller.signal });
        expect(iframe.isConnected).toBe(true);
        expect(postMessage).not.toHaveBeenCalled();
        controller.abort();
        iframeReady?.();
        await pending;
        expect(postMessage).not.toHaveBeenCalled();
    });

    it("should retain the existing no-signal download and reuse the ready managed iframe", async () => {
        const first = new FileDownloader().download({ blob, name: "report.pdf" });
        expect(postMessage).not.toHaveBeenCalled();
        iframeReady?.();
        await first;
        expect(postMessage).toHaveBeenLastCalledWith(
            { ...DEFAULT_STYLES, blob, download: "report.pdf", auto: true },
            "*",
        );
        await new FileDownloader().download({ blob, name: "second.pdf" });
        expect(document.createElement).toHaveBeenCalledOnce();
        expect(postMessage).toHaveBeenCalledTimes(2);
        expect(postMessage).toHaveBeenLastCalledWith(
            { ...DEFAULT_STYLES, blob, download: "second.pdf", auto: true },
            "*",
        );
    });

    it("should preserve a custom iframe, styles and autoDownload=false", async () => {
        const opts = { ...DEFAULT_STYLES, textContent: "Preview", style: "color: red" };
        const controller = new AbortController();
        await new FileDownloader(() => iframe).download({
            blob,
            name: "notes.txt",
            autoDownload: false,
            opts,
            signal: controller.signal,
        });
        expect(document.createElement).not.toHaveBeenCalled();
        expect(postMessage).toHaveBeenCalledExactlyOnceWith({ ...opts, blob, download: "notes.txt", auto: false }, "*");
    });
});
