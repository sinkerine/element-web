/*
Copyright 2026 sinkerine

SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE in the repository root for full details.
*/

import { type MediaEventInfo } from "matrix-js-sdk/src/types";
import { type MouseEvent } from "react";
import {
    BaseViewModel,
    type MGalleryBodyViewModel,
    type MGalleryBodyViewSnapshot,
} from "@element-hq/web-shared-components";

import {
    type GalleryEventContent,
    galleryItemToMediaContent,
    isVisualGalleryItemType,
} from "../../utils/MediaCaptionContent";
import { MediaEventHelper } from "../../utils/MediaEventHelper";
import { fileSize } from "../../utils/FileUtils";
import { FileDownloader } from "../../utils/FileDownloader";
import Modal from "../../Modal";
import ErrorDialog from "../../components/views/dialogs/ErrorDialog";
import { _t } from "../../languageHandler";
import { type LightboxGalleryItem } from "../../components/views/elements/ImageView";

interface Props {
    content: GalleryEventContent;
    mediaVisible: boolean;
    inhibitInteraction?: boolean;
    showMedia: () => void;
    openLightbox: (items: LightboxGalleryItem[], index: number) => void;
}

function dimensions(info?: MediaEventInfo): { width?: number; height?: number } {
    return {
        width: info && "w" in info && typeof info.w === "number" ? info.w : undefined,
        height: info && "h" in info && typeof info.h === "number" ? info.h : undefined,
    };
}

/** Resolves each attachment independently, only after media visibility permits loading. */
export class GalleryBodyViewModel
    extends BaseViewModel<MGalleryBodyViewSnapshot, Props>
    implements MGalleryBodyViewModel
{
    private helpers: MediaEventHelper[];
    private readonly downloader = new FileDownloader();
    private readonly downloadAbortController = new AbortController();
    private disposed = false;
    private loading?: Promise<void>;

    public constructor(props: Props) {
        super(props, {
            mediaVisible: props.mediaVisible,
            inhibitInteraction: !!props.inhibitInteraction,
            items: props.content.itemtypes.map((item, index) => {
                const { width, height } = dimensions(item.info);
                return {
                    id: String(index),
                    itemtype: item.itemtype as "m.image" | "m.video" | "m.audio" | "m.file",
                    fileName: item.filename || item.body,
                    fileSize: fileSize(item.info?.size ?? 0),
                    thumbnailUrl: null,
                    contentUrl: null,
                    aspectRatio: width && height ? width / height : undefined,
                    placeholder: isVisualGalleryItemType(item.itemtype) ? "loading" : "none",
                    blurhashUrl: null,
                    isAnimated: item.info?.mimetype === "image/gif",
                    error: false,
                    downloading: false,
                };
            }),
        });
        this.helpers = props.content.itemtypes.map((item) => new MediaEventHelper(galleryItemToMediaContent(item)));
        this.disposables.track(() => {
            this.disposed = true;
            this.downloadAbortController.abort();
            this.helpers.forEach((helper) => helper.destroy());
        });
        if (props.mediaVisible) void this.load();
    }

    public setVisibility = (mediaVisible: boolean, inhibitInteraction = false): void => {
        this.snapshot.merge({ mediaVisible, inhibitInteraction });
        if (mediaVisible) void this.load();
    };

    private load = (): Promise<void> => {
        return (this.loading ??= Promise.all(
            this.helpers.map(async (helper, index) => {
                if (!isVisualGalleryItemType(this.props.content.itemtypes[index].itemtype)) return;
                try {
                    const results = await Promise.allSettled([helper.sourceUrl.value, helper.thumbnailUrl.value]);
                    const [source, thumbnail] = results;
                    if (source.status === "rejected") throw source.reason;
                    if (thumbnail.status === "rejected") throw thumbnail.reason;
                    const contentUrl = source.value;
                    const thumbnailUrl = thumbnail.value;
                    if (this.disposed) return;
                    const items = [...this.getSnapshot().items];
                    const visual = items[index].itemtype === "m.image";
                    items[index] = {
                        ...items[index],
                        contentUrl,
                        thumbnailUrl,
                        placeholder: visual || thumbnailUrl ? "loading" : "none",
                    };
                    this.snapshot.merge({ items });
                } catch {
                    if (!this.disposed) this.onItemError(index);
                } finally {
                    // destroy() also runs after pending URL creation, which may finish after disposal.
                    if (this.disposed) helper.destroy();
                }
            }),
        ).then(() => undefined));
    };

    public onShowMediaClick = (): void => {
        this.props.showMedia();
    };
    public onItemLoad = (index: number): void => {
        const items = [...this.getSnapshot().items];
        items[index] = { ...items[index], placeholder: "none" };
        this.snapshot.merge({ items });
    };
    public onItemError = (index: number): void => {
        const items = [...this.getSnapshot().items];
        items[index] = { ...items[index], error: true, placeholder: "none" };
        this.snapshot.merge({ items });
    };
    private replaceFailedHelper(index: number, helper: MediaEventHelper): boolean {
        // A concurrent operation may already have replaced this helper's cached rejection.
        if (this.helpers[index] !== helper) return false;
        helper.destroy();
        this.helpers[index] = new MediaEventHelper(galleryItemToMediaContent(this.props.content.itemtypes[index]));
        const items = [...this.getSnapshot().items];
        items[index] = { ...items[index], contentUrl: null, error: true, placeholder: "none" };
        this.snapshot.merge({ items });
        return true;
    }

    public onDownloadClick = (index: number): void => {
        const snapshot = this.getSnapshot();
        if (this.disposed || snapshot.inhibitInteraction || !snapshot.items[index] || snapshot.items[index].downloading)
            return;
        const setDownloading = (downloading: boolean): void => {
            const items = [...this.getSnapshot().items];
            items[index] = { ...items[index], downloading };
            this.snapshot.merge({ items });
        };
        setDownloading(true);
        const helper = this.helpers[index];
        void (async () => {
            try {
                const blob = await helper.sourceBlob.value;
                if (this.disposed || this.helpers[index] !== helper) return;
                const items = [...this.getSnapshot().items];
                items[index] = { ...items[index], error: false };
                this.snapshot.merge({ items });
                await this.downloader.download({
                    blob,
                    name: helper.fileName,
                    signal: this.downloadAbortController.signal,
                });
            } catch {
                if (!this.disposed && this.replaceFailedHelper(index, helper)) {
                    Modal.createDialog(ErrorDialog, {
                        title: _t("timeline|download_failed"),
                        description: _t("timeline|download_failed_description"),
                    });
                }
            } finally {
                if (!this.disposed) setDownloading(false);
            }
        })();
    };

    public onItemClick = (index: number, event: MouseEvent<HTMLElement>): void => {
        const canOpen = (): boolean => {
            const { items, mediaVisible, inhibitInteraction } = this.getSnapshot();
            if (this.disposed || inhibitInteraction || !items[index]) return false;
            if (isVisualGalleryItemType(items[index].itemtype)) return mediaVisible;
            return (
                items[index].itemtype === "m.audio" &&
                (mediaVisible || !items.some((item) => isVisualGalleryItemType(item.itemtype)))
            );
        };
        if (!canOpen()) return;
        event.preventDefault();
        void (async () => {
            if (this.getSnapshot().mediaVisible) await this.load();
            if (!canOpen()) return;
            await Promise.all(
                this.helpers.map(async (helper, i) => {
                    if (this.props.content.itemtypes[i].itemtype !== "m.audio") return;
                    try {
                        const contentUrl = await helper.sourceUrl.value;
                        if (this.disposed) return;
                        if (this.helpers[i] !== helper) {
                            helper.destroy();
                            return;
                        }
                        const items = [...this.getSnapshot().items];
                        items[i] = { ...items[i], contentUrl, error: false };
                        this.snapshot.merge({ items });
                    } catch {
                        if (!this.disposed) this.replaceFailedHelper(i, helper);
                    } finally {
                        if (this.disposed) helper.destroy();
                    }
                }),
            );
            if (!canOpen()) return;
            const items = this.getSnapshot().items;
            if (!items[index].contentUrl) return;
            this.props.openLightbox(
                items.map((item, i) => ({
                    src: item.contentUrl ?? "",
                    name: item.fileName,
                    itemtype: item.itemtype,
                    ...dimensions(this.props.content.itemtypes[i].info),
                    fileSize: this.props.content.itemtypes[i].info?.size,
                    mediaEventHelper: this.helpers[i],
                })),
                index,
            );
        })();
    };
}
