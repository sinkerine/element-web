/*
Copyright 2026 sinkerine

SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE in the repository root for full details.
*/

// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { type MouseEvent } from "react";
import { waitFor } from "test-utils-rtl";
import { MsgType } from "matrix-js-sdk/src/matrix";

import { GalleryBodyViewModel } from "./GalleryBodyViewModel";
import { MediaEventHelper } from "../../utils/MediaEventHelper";
import { GALLERY_MSGTYPE, type GalleryEventContent } from "../../utils/MediaCaptionContent";
import { FileDownloader } from "../../utils/FileDownloader";
import Modal from "../../Modal";
import ErrorDialog from "../../components/views/dialogs/ErrorDialog";

vi.mock("../../utils/MediaEventHelper");
vi.mock("../../utils/FileDownloader");

const content: GalleryEventContent = {
    msgtype: GALLERY_MSGTYPE,
    body: "caption",
    itemtypes: [
        { itemtype: MsgType.Image, body: "one.png", url: "mxc://server/one" },
        { itemtype: MsgType.Video, body: "two.mp4", url: "mxc://server/two" },
        { itemtype: MsgType.File, body: "report.pdf", url: "mxc://server/three" },
        { itemtype: MsgType.Audio, body: "sound.ogg", url: "mxc://server/four" },
    ],
};
const click = { preventDefault: vi.fn() } as unknown as MouseEvent<HTMLElement>;

describe("GalleryBodyViewModel", () => {
    const destroy = vi.fn();
    const fetchSource = vi.fn<(type: string) => Promise<string>>();
    const fetchBlob = vi.fn<() => Promise<Blob>>();
    const download = vi.fn();
    const dialog = vi.spyOn(Modal, "createDialog").mockImplementation(vi.fn());
    beforeEach(() => {
        vi.clearAllMocks();
        fetchSource.mockResolvedValue("blob:source");
        fetchBlob.mockResolvedValue(new Blob(["original"]));
        vi.mocked(FileDownloader).mockImplementation(function () {
            return { download } as unknown as FileDownloader;
        });
        vi.mocked(MediaEventHelper).mockImplementation(function (source) {
            const item = source as { msgtype: string; body: string };
            return {
                sourceUrl: {
                    get value() {
                        return fetchSource(item.msgtype);
                    },
                },
                sourceBlob: {
                    get value() {
                        return fetchBlob();
                    },
                },
                thumbnailUrl: { value: Promise.resolve("blob:thumb") },
                fileName: item.body,
                destroy,
            } as unknown as MediaEventHelper;
        });
    });
    const create = (mediaVisible = true, items = content.itemtypes) => {
        const openLightbox = vi.fn();
        const vm = new GalleryBodyViewModel({
            content: { ...content, itemtypes: items },
            mediaVisible,
            showMedia: vi.fn(),
            openLightbox,
        });
        return { vm, openLightbox };
    };

    it("should resolve only visual sources on render and reveal", async () => {
        const { vm } = create(false);
        expect(fetchSource).not.toHaveBeenCalled();
        vm.setVisibility(true);
        await waitFor(() => expect(vm.getSnapshot().items[1].contentUrl).toBe("blob:source"));
        expect(fetchSource.mock.calls).toEqual([["m.image"], ["m.video"]]);
        expect(fetchBlob).not.toHaveBeenCalled();
        expect(vm.getSnapshot().items[2]).toMatchObject({ placeholder: "none", downloading: false, contentUrl: null });
        vm.onItemLoad(0);
        expect(vm.getSnapshot().items[0].placeholder).toBe("none");
        vm.dispose();
        expect(destroy).toHaveBeenCalledTimes(4);
    });

    it("should resolve audio only when the lightbox opens and keep files unresolved", async () => {
        const { vm, openLightbox } = create();
        vm.onItemClick(3, click);
        await waitFor(() =>
            expect(openLightbox).toHaveBeenCalledWith(
                expect.arrayContaining([
                    expect.objectContaining({ itemtype: "m.file", name: "report.pdf", src: "" }),
                    expect.objectContaining({ itemtype: "m.audio", name: "sound.ogg", src: "blob:source" }),
                ]),
                3,
            ),
        );
        expect(fetchSource.mock.calls).toEqual([["m.image"], ["m.video"], ["m.audio"]]);
        expect(fetchBlob).not.toHaveBeenCalled();
        vm.setVisibility(true, true);
        openLightbox.mockClear();
        vm.onItemClick(0, click);
        expect(openLightbox).not.toHaveBeenCalled();
        vm.dispose();
    });

    it.each([true, false])("should allow hidden audio only without visuals (visual=%s)", async (visual) => {
        const { vm, openLightbox } = create(false, visual ? content.itemtypes : content.itemtypes.slice(2));
        vm.onItemClick(visual ? 3 : 1, click);
        if (visual) expect(openLightbox).not.toHaveBeenCalled();
        else await waitFor(() => expect(openLightbox).toHaveBeenCalledOnce());
        vm.dispose();
    });

    it("should report visual and lazy audio errors without fetching files", async () => {
        fetchSource.mockRejectedValue(new Error("decrypt failed"));
        const { vm, openLightbox } = create();
        vm.onItemClick(3, click);
        await waitFor(() =>
            expect(vm.getSnapshot().items.map((item) => item.error)).toEqual([true, true, false, true]),
        );
        expect(openLightbox).not.toHaveBeenCalled();
        vm.dispose();
    });

    it.each([0, 1, 3])("should not open a failed clicked item at index %s", async (index) => {
        fetchSource.mockRejectedValue(new Error("source unavailable"));
        const { vm, openLightbox } = create();
        vm.onItemClick(index, click);
        await waitFor(() => expect(vm.getSnapshot().items[index].error).toBe(true));
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(openLightbox).not.toHaveBeenCalled();
        vm.dispose();
    });

    it.each([0, 3])("should open healthy clicked media when another item failed (index=%s)", async (index) => {
        fetchSource.mockImplementation((type) =>
            type === "m.video" ? Promise.reject(new Error("bad video")) : Promise.resolve("blob:source"),
        );
        const { vm, openLightbox } = create();
        vm.onItemClick(index, click);
        await waitFor(() => expect(openLightbox).toHaveBeenCalledWith(expect.anything(), index));
        expect(vm.getSnapshot().items[1].error).toBe(true);
        vm.dispose();
    });

    it("should ignore double downloads and save the original blob and filename", async () => {
        let resolve!: (blob: Blob) => void;
        fetchBlob.mockReturnValueOnce(
            new Promise((r) => {
                resolve = r;
            }),
        );
        const { vm } = create(false);
        vm.onDownloadClick(2);
        vm.onDownloadClick(2);
        expect(vm.getSnapshot().items[2].downloading).toBe(true);
        expect(fetchBlob).toHaveBeenCalledOnce();
        const blob = new Blob(["original"]);
        resolve(blob);
        await waitFor(() =>
            expect(download).toHaveBeenCalledExactlyOnceWith({
                blob,
                name: "report.pdf",
                signal: expect.any(AbortSignal),
            }),
        );
        expect(download.mock.calls[0][0].signal.aborted).toBe(false);
        await waitFor(() => expect(vm.getSnapshot().items[2].downloading).toBe(false));
        expect(dialog).not.toHaveBeenCalled();
        vm.dispose();
        expect(download.mock.calls[0][0].signal.aborted).toBe(true);
    });

    it("should replace a failed helper so rejected lazy values can be retried", async () => {
        fetchBlob.mockRejectedValueOnce(new Error("network"));
        const { vm } = create(false);
        vm.onDownloadClick(2);
        await waitFor(() =>
            expect(dialog).toHaveBeenCalledWith(ErrorDialog, expect.objectContaining({ title: "Download failed" })),
        );
        expect(MediaEventHelper).toHaveBeenCalledTimes(5);
        expect(destroy).toHaveBeenCalledOnce();
        expect(vm.getSnapshot().items[2].downloading).toBe(false);
        vm.onDownloadClick(2);
        await waitFor(() => expect(download).toHaveBeenCalledOnce());
        expect(fetchBlob).toHaveBeenCalledTimes(2);
        vm.dispose();
    });

    it.each([false, true])("should suppress saves and dialogs after disposal (reject=%s)", async (reject) => {
        let resolve!: (blob: Blob) => void;
        let fail!: (error: Error) => void;
        fetchBlob.mockReturnValueOnce(
            new Promise((r, j) => {
                resolve = r;
                fail = j;
            }),
        );
        const { vm } = create(false);
        vm.onDownloadClick(2);
        vm.dispose();
        if (reject) fail(new Error("late"));
        else resolve(new Blob(["late"]));
        await new Promise((r) => setTimeout(r, 0));
        expect(download).not.toHaveBeenCalled();
        expect(dialog).not.toHaveBeenCalled();
        vm.onDownloadClick(2);
        vm.onItemClick(0, click);
        expect(fetchBlob).toHaveBeenCalledOnce();
    });

    it("should destroy URLs resolved after disposal and never open a late lightbox", async () => {
        const resolve: ((value: string) => void)[] = [];
        fetchSource.mockImplementation(
            () =>
                new Promise((r) => {
                    resolve.push(r);
                }),
        );
        const { vm, openLightbox } = create();
        vm.onItemClick(0, click);
        vm.dispose();
        resolve.forEach((r) => r("blob:late"));
        await waitFor(() => expect(destroy.mock.calls.length).toBeGreaterThanOrEqual(6));
        expect(vm.getSnapshot().items[0].contentUrl).toBeNull();
        expect(openLightbox).not.toHaveBeenCalled();
    });
});
