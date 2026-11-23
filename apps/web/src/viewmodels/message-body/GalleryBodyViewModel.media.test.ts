/*
Copyright 2026 sinkerine

SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE in the repository root for full details.
*/

// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { type MouseEvent } from "react";
import { createTestClient } from "test-utils";
import { waitFor } from "test-utils-rtl";

import { type GalleryEventContent } from "../../utils/MediaCaptionContent";

const content: GalleryEventContent = {
    msgtype: "dm.filament.gallery",
    body: "",
    itemtypes: [
        {
            itemtype: "m.audio",
            body: "sound.ogg",
            info: { mimetype: "audio/ogg", size: 8 },
            file: {
                url: "mxc://server/audio",
                key: { kty: "oct", alg: "A256CTR", ext: true, key_ops: ["encrypt", "decrypt"], k: "key" },
                iv: "iv",
                hashes: { sha256: "hash" },
                v: "v2",
            },
        },
    ],
};
const click = { preventDefault: vi.fn() } as unknown as MouseEvent<HTMLElement>;
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe("GalleryBodyViewModel real media and downloader", () => {
    let GalleryBodyViewModel: typeof import("./GalleryBodyViewModel").GalleryBodyViewModel;
    let vm: import("./GalleryBodyViewModel").GalleryBodyViewModel | undefined;
    let decrypt: MockInstance<typeof import("../../utils/DecryptFile").decryptFile>;
    let destroy: MockInstance<() => void>;
    let download: MockInstance<import("../../utils/FileDownloader").FileDownloader["download"]>;
    let dialog: MockInstance<typeof import("../../Modal").default.createDialog>;
    let iframe: HTMLIFrameElement;
    let iframeReady: (() => void) | undefined;
    const openLightbox = vi.fn();
    const postMessage = vi.fn();
    const blob = new Blob(["original"], { type: "audio/ogg" });

    beforeEach(async () => {
        // Real helpers and LazyValues get a fresh downloader singleton; only browser/crypto edges are replaced.
        vi.resetModules();
        const [model, helper, downloader, crypto, modal, peg] = await Promise.all([
            import("./GalleryBodyViewModel"),
            import("../../utils/MediaEventHelper"),
            import("../../utils/FileDownloader"),
            import("../../utils/DecryptFile"),
            import("../../Modal"),
            import("../../MatrixClientPeg"),
        ]);
        GalleryBodyViewModel = model.GalleryBodyViewModel;
        peg.MatrixClientPeg.set(createTestClient());
        decrypt = vi.spyOn(crypto, "decryptFile").mockResolvedValue(blob);
        destroy = vi.spyOn(helper.MediaEventHelper.prototype, "destroy");
        download = vi.spyOn(downloader.FileDownloader.prototype, "download");
        dialog = vi.spyOn(modal.default, "createDialog").mockImplementation(vi.fn());
        vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:audio");
        vi.spyOn(URL, "revokeObjectURL").mockImplementation(vi.fn());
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
        Object.defineProperty(iframe, "contentWindow", { configurable: true, value: { postMessage } });
        const createElement = document.createElement.bind(document);
        vi.spyOn(document, "createElement").mockImplementation((tag, options) =>
            tag === "iframe" ? iframe : createElement(tag, options),
        );
        openLightbox.mockClear();
        postMessage.mockClear();
        vm = undefined;
    });

    afterEach(async () => {
        vm?.dispose();
        iframeReady?.();
        await settle();
        iframe.remove();
        vi.restoreAllMocks();
    });

    function create(mediaVisible = true, gallery = content) {
        vm = new GalleryBodyViewModel({ content: gallery, mediaVisible, showMedia: vi.fn(), openLightbox });
        return vm;
    }

    it("should not save when disposed while the real downloader awaits its iframe", async () => {
        const model = create(false);
        model.onDownloadClick(0);
        await waitFor(() => expect(download).toHaveBeenCalledOnce());
        expect(postMessage).not.toHaveBeenCalled();
        model.dispose();
        iframeReady?.();
        await settle();
        expect(postMessage).not.toHaveBeenCalled();
        expect(dialog).not.toHaveBeenCalled();
    });

    it("should leave real audio and file acquisition lazy during construction and reveal", async () => {
        const model = create(false, {
            ...content,
            itemtypes: [...content.itemtypes, { ...content.itemtypes[0], itemtype: "m.file", body: "report.pdf" }],
        });
        model.setVisibility(true);
        await settle();
        expect(decrypt).not.toHaveBeenCalled();
        expect(URL.createObjectURL).not.toHaveBeenCalled();
        expect(download).not.toHaveBeenCalled();
    });

    it("should replace an audio helper after a cached rejection so the next name click recovers", async () => {
        decrypt.mockRejectedValueOnce(new Error("temporary crypto/media failure"));
        const model = create();
        model.onItemClick(0, click);
        await waitFor(() => expect(model.getSnapshot().items[0].error).toBe(true));
        expect(openLightbox).not.toHaveBeenCalled();
        expect(decrypt).toHaveBeenCalledOnce();
        model.onItemClick(0, click);
        await waitFor(() => expect(openLightbox).toHaveBeenCalledOnce());
        expect(decrypt).toHaveBeenCalledTimes(2);
        expect(model.getSnapshot().items[0]).toMatchObject({ error: false, contentUrl: "blob:audio" });
        expect(openLightbox.mock.calls[0][0][0]).toMatchObject({ src: "blob:audio", name: "sound.ogg" });
        expect(destroy).toHaveBeenCalledOnce();
        expect(dialog).not.toHaveBeenCalled();
    });

    it("should recover on the first Download after failed audio acquisition and clear its stale error", async () => {
        decrypt.mockRejectedValueOnce(new Error("temporary crypto/media failure"));
        const model = create();
        model.onItemClick(0, click);
        await waitFor(() => expect(model.getSnapshot().items[0].error).toBe(true));
        model.onDownloadClick(0);
        await waitFor(() => expect(download).toHaveBeenCalledOnce());
        iframeReady?.();
        await waitFor(() => expect(model.getSnapshot().items[0].downloading).toBe(false));
        expect(decrypt).toHaveBeenCalledTimes(2);
        expect(postMessage).toHaveBeenCalledWith(
            expect.objectContaining({ blob, download: "sound.ogg", auto: true }),
            "*",
        );
        expect(model.getSnapshot().items[0].error).toBe(false);
        expect(dialog).not.toHaveBeenCalled();
    });

    it("should replace a shared failed helper once when an audio click and Download fail together", async () => {
        let reject!: (error: Error) => void;
        decrypt.mockReturnValueOnce(
            new Promise((_, fail) => {
                reject = fail;
            }),
        );
        const model = create();
        model.onItemClick(0, click);
        await waitFor(() => expect(decrypt).toHaveBeenCalledOnce());
        model.onDownloadClick(0);
        expect(decrypt).toHaveBeenCalledOnce();
        reject(new Error("shared source failed"));
        await waitFor(() => expect(model.getSnapshot().items[0].downloading).toBe(false));
        await settle();
        expect(destroy).toHaveBeenCalledOnce();
        const failedHelper = destroy.mock.contexts[0];
        expect(openLightbox).not.toHaveBeenCalled();
        dialog.mockClear();
        model.onDownloadClick(0);
        await waitFor(() => expect(download).toHaveBeenCalledOnce());
        iframeReady?.();
        await waitFor(() => expect(postMessage).toHaveBeenCalledOnce());
        model.onItemClick(0, click);
        await waitFor(() => expect(openLightbox).toHaveBeenCalledOnce());
        const recoveredHelper = openLightbox.mock.calls[0][0][0].mediaEventHelper;
        expect(recoveredHelper).not.toBe(failedHelper);
        expect(destroy.mock.contexts).not.toContain(recoveredHelper);
        expect(model.getSnapshot().items[0].error).toBe(false);
        expect(dialog).not.toHaveBeenCalled();
        expect(decrypt).toHaveBeenCalledTimes(2);
    });

    it.each([false, true])("should suppress late acquisition effects after disposal (reject=%s)", async (reject) => {
        let resolve!: (value: Blob) => void;
        let fail!: (error: Error) => void;
        decrypt.mockReturnValueOnce(
            new Promise((r, j) => {
                resolve = r;
                fail = j;
            }),
        );
        const model = create();
        model.onItemClick(0, click);
        await waitFor(() => expect(decrypt).toHaveBeenCalledOnce());
        model.dispose();
        if (reject) fail(new Error("late acquisition"));
        else resolve(blob);
        await settle();
        expect(openLightbox).not.toHaveBeenCalled();
        expect(download).not.toHaveBeenCalled();
        expect(postMessage).not.toHaveBeenCalled();
        expect(dialog).not.toHaveBeenCalled();
        expect(model.getSnapshot().items[0].contentUrl).toBeNull();
        if (!reject) expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:audio");
    });
});
