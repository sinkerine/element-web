/*
Copyright 2026 sinkerine

SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE in the repository root for full details.
*/

import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { type Page, type Locator } from "@playwright/test";

import { test, expect } from "../../element-web-test";
import { getSampleFilePath } from "../../sample-files";
import { type Client } from "../../pages/client";
import { type ElementAppPage } from "../../pages/ElementAppPage";

interface FilePayload {
    name: string;
    mimeType: string;
    buffer: Buffer;
}

const pdf: FilePayload = {
    name: "report.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\n% mixed-file-gallery fixture\n%%EOF\n"),
};
const notes: FilePayload = {
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("mixed-file-gallery notes\n"),
};
const noext: FilePayload = { name: "noext", mimeType: "", buffer: Buffer.from([0, 1, 2, 3, 255]) };

async function sample(name: string, mimeType: string): Promise<FilePayload> {
    return { name, mimeType, buffer: await readFile(getSampleFilePath(name)) };
}

async function drop(page: Page, target: Locator, files: FilePayload[]): Promise<void> {
    const transfer = await page.evaluateHandle(
        (files) => {
            const transfer = new DataTransfer();
            for (const file of files) {
                transfer.items.add(
                    new File([Uint8Array.from(atob(file.data), (c) => c.charCodeAt(0))], file.name, {
                        type: file.mimeType,
                    }),
                );
            }
            return transfer;
        },
        files.map((file) => ({ name: file.name, mimeType: file.mimeType, data: file.buffer.toString("base64") })),
    );
    await target.dispatchEvent("drop", { dataTransfer: transfer });
    await transfer.dispose();
}

async function ownEvents(client: Client, roomId: string, sender?: string, rootId?: string) {
    return client.evaluate(
        async (client, { roomId, sender, rootId }) => {
            const room = client.getRoom(roomId)!;
            const events = rootId ? (room.getThread(rootId)?.events ?? []) : room.getLiveTimeline().getEvents();
            for (const event of events) await client.decryptEventIfNeeded(event);
            return events
                .filter(
                    (event) =>
                        event.getId() !== rootId &&
                        event.getSender() === (sender ?? client.getUserId()) &&
                        event.getType() === "m.room.message" &&
                        event.status === null &&
                        event.getId()?.startsWith("$"),
                )
                .map((event) => ({ id: event.getId()!, content: event.getOriginalContent() }));
        },
        { roomId, sender, rootId },
    );
}

async function paste(page: Page, target: Locator, files: FilePayload[]): Promise<void> {
    const transfer = await page.evaluateHandle(
        (files) => {
            const transfer = new DataTransfer();
            for (const file of files)
                transfer.items.add(
                    new File([Uint8Array.from(atob(file.data), (c) => c.charCodeAt(0))], file.name, {
                        type: file.mimeType,
                    }),
                );
            return transfer;
        },
        files.map((file) => ({ name: file.name, mimeType: file.mimeType, data: file.buffer.toString("base64") })),
    );
    await target.evaluate((element, clipboardData) => {
        element.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
    }, transfer);
    await transfer.dispose();
}

async function downloadOriginal(page: Page, button: Locator, file: FilePayload, targetPath: string): Promise<void> {
    const [download] = await Promise.all([page.waitForEvent("download"), button.click()]);
    expect(download.suggestedFilename()).toBe(file.name);
    await download.saveAs(targetPath);
    expect(await readFile(targetPath)).toEqual(file.buffer);
}

async function openThread(page: Page, app: ElementAppPage, rootId: string): Promise<void> {
    const tile = tileFor(page, rootId);
    await tile.hover();
    await tile.getByRole("button", { name: "Reply in thread", exact: true }).click();
    await expect(app.getComposerField(true)).toBeVisible();
}

const tileFor = (page: Page, id: string): Locator =>
    page.getByTestId("event-tile").and(page.locator(`[data-event-id=${JSON.stringify(id)}]`));

test.describe("Mixed-file galleries", () => {
    test.setTimeout(240_000);
    test.use({
        config: { modules: ["/modules/multi-upload-module.js"] },
        page: async ({ page }, use) => {
            await page.route("/modules/multi-upload-module.js", (route) =>
                route.fulfill({ path: getSampleFilePath("multi-upload-module.js") }),
            );
            await use(page);
        },
    });
    test.use({
        displayName: "Alice",
        actionTimeout: 15_000,
        botCreateOpts: { displayName: "Bob", autoAcceptInvites: true },
    });

    test("capability: image and video gallery round trip", async ({ page, app, bot, user }, testInfo) => {
        expect((await page.request.get("/config.json")).status()).toBe(200);
        console.log("C0 readiness: config.json HTTP 200");
        const roomId = await app.client.createRoom({ name: "Capability", invite: [bot.credentials!.userId] });
        console.log("C0 readiness: createRoom resolved", roomId);
        await bot.joinRoom(roomId);
        console.log("C0 readiness: bot.joinRoom resolved");
        await app.viewRoomById(roomId);
        await expect(page.getByTestId("timeline")).toBeVisible();
        console.log("C0 readiness: timeline visible");
        const image = await sample("riot.png", "image/png");
        await drop(page, page.getByTestId("timeline"), [image, await sample("5secvid.webm", "video/webm")]);
        const dialog = page.getByRole("dialog");
        await expect(dialog).toHaveAccessibleName("2 items selected");
        await dialog.getByRole("button", { name: "Send", exact: true }).click();
        await expect.poll(async () => (await ownEvents(app.client, roomId)).length).toBe(1);
        const [event] = await ownEvents(app.client, roomId);
        expect(event.content).toMatchObject({
            msgtype: "dm.filament.gallery",
            itemtypes: [
                { itemtype: "m.image", body: "riot.png", url: expect.stringMatching(/^mxc:\/\//) },
                { itemtype: "m.video", body: "5secvid.webm", url: expect.stringMatching(/^mxc:\/\//) },
            ],
        });
        expect(event.content.itemtypes).toHaveLength(2);
        await expect
            .poll(async () => (await ownEvents(bot, roomId, user.userId)).map((e) => e.content))
            .toEqual([event.content]);
        const botPath = testInfo.outputPath("bot-gallery-capability.json");
        await writeFile(botPath, JSON.stringify((await ownEvents(bot, roomId, user.userId))[0].content, null, 2));
        await testInfo.attach("bot-gallery-capability.json", { path: botPath, contentType: "application/json" });
        await tileFor(page, event.id).getByRole("button", { name: "riot.png", exact: true }).click();
        const lightbox = page.getByRole("dialog", { name: "Image view", exact: true });
        const [download] = await Promise.all([
            page.waitForEvent("download"),
            lightbox.getByRole("button", { name: "Download", exact: true }).click(),
        ]);
        expect(download.suggestedFilename()).toBe("riot.png");
        const downloadPath = testInfo.outputPath("original-riot.png");
        await download.saveAs(downloadPath);
        const bytes = await readFile(downloadPath);
        expect(bytes).toEqual(image.buffer);
        const hash = createHash("sha256").update(bytes).digest("hex");
        console.log("C0 original download", bytes.length, hash);
        await testInfo.attach("original-download-sha256.txt", {
            body: `${bytes.length} ${hash}\n`,
            contentType: "text/plain",
        });
    });

    test("plaintext mixed gallery", async ({ page, app, bot, user }, testInfo) => {
        const roomId = await app.client.createRoom({ name: "Files", invite: [bot.credentials!.userId] });
        await bot.joinRoom(roomId);
        await app.viewRoomById(roomId);
        await expect(page.getByTestId("timeline")).toBeVisible();
        await app.getComposerField().fill("Q3 **docs**");
        await drop(page, page.getByTestId("timeline"), [
            await sample("riot.png", "image/png"),
            pdf,
            await sample("1sec.ogg", "audio/ogg"),
            notes,
            noext,
        ]);
        const dialog = page.getByRole("dialog");
        await expect(dialog).toHaveAccessibleName("5 items selected");
        const selected = dialog.getByRole("list", { name: "Selected files" });
        await expect(selected.getByRole("listitem")).toHaveCount(5);
        await expect(selected.getByRole("listitem")).toContainText([
            "riot.png",
            "report.pdf",
            "1sec.ogg",
            "notes.txt",
            "noext",
        ]);
        await expect(selected.getByRole("img", { name: "riot.png", exact: true })).toBeVisible();
        await expect(selected.getByLabel("1sec.ogg", { exact: true })).toHaveJSProperty("tagName", "AUDIO");
        for (const name of ["report.pdf", "notes.txt", "noext"]) {
            const row = selected.getByRole("listitem").filter({ hasText: name });
            await expect(row.locator("img, video, audio")).toHaveCount(0);
        }
        await expect(dialog.getByRole("checkbox", { name: "Group items" })).toBeChecked();
        const caption = dialog.getByRole("textbox", { name: "Caption", exact: true });
        await expect(caption).toHaveText("Q3 **docs**");
        await expect(caption).toBeFocused();
        await expect(page.getByRole("dialog", { name: "Upload files", exact: true })).toHaveCount(0);
        const mediaRequests: string[] = [];
        page.on("request", (request) => {
            if (request.url().includes("/_matrix/client/v1/media/download/")) mediaRequests.push(request.url());
        });
        await caption.press("Enter");
        await expect.poll(async () => (await ownEvents(app.client, roomId)).length).toBe(1);
        const [event] = await ownEvents(app.client, roomId);
        expect(event.content).toMatchObject({
            msgtype: "dm.filament.gallery",
            body: "Q3 **docs**",
            format: "org.matrix.custom.html",
            formatted_body: "Q3 <strong>docs</strong>",
            itemtypes: [
                { itemtype: "m.image", body: "riot.png", info: { mimetype: "image/png", size: 13818 } },
                {
                    itemtype: "m.file",
                    body: "report.pdf",
                    info: { mimetype: "application/pdf", size: pdf.buffer.length },
                },
                {
                    itemtype: "m.audio",
                    body: "1sec.ogg",
                    info: { mimetype: "audio/ogg", size: 3650, duration: expect.any(Number) },
                },
                { itemtype: "m.file", body: "notes.txt", info: { mimetype: "text/plain", size: notes.buffer.length } },
                { itemtype: "m.file", body: "noext", info: { size: 5 } },
            ],
        });
        expect(event.content.itemtypes).toHaveLength(5);
        for (const item of event.content.itemtypes) {
            expect(item.url).toMatch(/^mxc:\/\//);
            expect(item).not.toHaveProperty("file");
            expect(item).not.toHaveProperty("filename");
        }
        expect(event.content.itemtypes[4].info).not.toHaveProperty("mimetype");
        await expect(app.getComposerField()).toBeEmpty();
        await expect(page.getByRole("dialog", { name: "Upload files", exact: true })).toHaveCount(0);
        await expect
            .poll(async () => (await ownEvents(bot, roomId, user.userId)).map((e) => e.content))
            .toEqual([event.content]);
        const botPath = testInfo.outputPath("bot-gallery-plaintext.json");
        await writeFile(botPath, JSON.stringify((await ownEvents(bot, roomId, user.userId))[0].content, null, 2));
        await testInfo.attach("bot-gallery-plaintext.json", { path: botPath, contentType: "application/json" });
        await test.step("J2: rows remain lazy and download original bytes, audio opens at its gallery index", async () => {
            const tile = tileFor(page, event.id);
            await expect(tile.getByRole("button", { name: "riot.png", exact: true })).toBeVisible();
            await expect(tile.getByRole("list", { name: "Files" }).getByRole("listitem")).toHaveCount(4);
            for (const item of event.content.itemtypes.slice(1)) {
                expect(mediaRequests.some((url) => url.includes(item.url.split("/").at(-1)))).toBe(false);
            }
            for (const file of [pdf, noext, await sample("1sec.ogg", "audio/ogg")]) {
                await downloadOriginal(
                    page,
                    tile.getByRole("button", { name: `Download ${file.name}`, exact: true }),
                    file,
                    testInfo.outputPath(`download-${file.name}`),
                );
            }
            await tile.getByRole("button", { name: "1sec.ogg", exact: true }).click();
            const lightbox = page.getByRole("dialog", { name: "Image view", exact: true });
            await expect(lightbox.getByLabel("1sec.ogg", { exact: true })).toHaveJSProperty("tagName", "AUDIO");
            await expect(lightbox.getByText("3 of 5", { exact: true })).toBeVisible();
            await lightbox.getByRole("button", { name: "Close", exact: true }).click();
        });
        await test.step("J3: hidden media keeps downloadable rows", async () => {
            const tile = tileFor(page, event.id);
            await tile.hover();
            await tile.getByRole("button", { name: "Hide", exact: true }).click();
            await expect(tile.getByRole("button", { name: "Show media", exact: true })).toBeVisible();
            await expect(tile.getByRole("list", { name: "Files" })).toBeVisible();
            await downloadOriginal(
                page,
                tile.getByRole("button", { name: "Download report.pdf", exact: true }),
                pdf,
                testInfo.outputPath("hidden-report.pdf"),
            );
        });
        await test.step("J8: mixed gallery in a thread preserves its relation", async () => {
            await openThread(page, app, event.id);
            await drop(page, app.getComposer(true), [pdf, await sample("riot.png", "image/png")]);
            await dialog.getByRole("textbox", { name: "Caption", exact: true }).fill("in thread");
            await dialog.getByRole("textbox", { name: "Caption", exact: true }).press("Enter");
            await expect.poll(async () => (await ownEvents(app.client, roomId, undefined, event.id)).length).toBe(1);
            const [reply] = await ownEvents(app.client, roomId, undefined, event.id);
            expect(reply.content).toMatchObject({
                "msgtype": "dm.filament.gallery",
                "body": "in thread",
                "m.relates_to": { rel_type: "m.thread", event_id: event.id },
                "itemtypes": [
                    { itemtype: "m.file", body: "report.pdf" },
                    { itemtype: "m.image", body: "riot.png" },
                ],
            });
            await expect(
                page
                    .getByTestId("right-panel")
                    .getByTestId("event-tile")
                    .and(page.locator(`[data-event-id=${JSON.stringify(reply.id)}]`))
                    .getByRole("list", { name: "Files" })
                    .getByText("report.pdf", { exact: true }),
            ).toBeVisible();
        });
    });

    test("single, ungrouped, files-only and cancelled selections", async ({ page, app, bot }) => {
        const roomId = await app.client.createRoom({ name: "File controls", invite: [bot.credentials!.userId] });
        await bot.joinRoom(roomId);
        await app.viewRoomById(roomId);
        const dialog = page.getByRole("dialog");
        const caption = dialog.getByRole("textbox", { name: "Caption", exact: true });
        await test.step("J4: Add and remove to a standard captioned file", async () => {
            await drop(page, page.getByRole("region", { name: "Message composer", exact: true }), [pdf]);
            await expect(dialog).toHaveAccessibleName("Send a file");
            const [chooser] = await Promise.all([
                page.waitForEvent("filechooser"),
                dialog.getByRole("button", { name: "Add", exact: true }).click(),
            ]);
            await chooser.setFiles(notes);
            await expect(dialog).toHaveAccessibleName("2 files selected");
            await expect(dialog.getByRole("alert")).toHaveCount(0);
            await dialog.getByRole("button", { name: "Remove notes.txt", exact: true }).click();
            await expect(dialog).toHaveAccessibleName("Send a file");
            await expect(dialog.getByRole("checkbox", { name: "Group items" })).toHaveCount(0);
            await caption.fill("solo");
            await dialog.getByRole("button", { name: "Send", exact: true }).click();
            await expect.poll(async () => (await ownEvents(app.client, roomId)).length).toBe(1);
            expect((await ownEvents(app.client, roomId))[0].content).toMatchObject({
                msgtype: "m.file",
                filename: "report.pdf",
                body: "solo",
                url: expect.stringMatching(/^mxc:\/\//),
            });
        });
        await test.step("J5: ungrouped CIDER paste captions only the last file", async () => {
            await paste(page, app.getComposerField(), [notes, await sample("riot.png", "image/png")]);
            await expect(dialog).toHaveAccessibleName("2 items selected");
            await dialog.getByRole("checkbox", { name: "Group items" }).uncheck();
            await expect(dialog.getByText("The caption is sent with the last file", { exact: true })).toBeVisible();
            await caption.fill("last only");
            await caption.press("Enter");
            await expect.poll(async () => (await ownEvents(app.client, roomId)).length).toBe(3);
            const events = await ownEvents(app.client, roomId);
            expect(events[1].content).toMatchObject({
                msgtype: "m.file",
                body: "notes.txt",
                url: expect.stringMatching(/^mxc:\/\//),
            });
            expect(events[1].content).not.toHaveProperty("filename");
            expect(events[2].content).toMatchObject({ msgtype: "m.image", filename: "riot.png", body: "last only" });
        });
        await test.step("J6: files-only picker has no grid or Hide action", async () => {
            await app.setComposerInputFiles("room", [pdf, await sample("1sec.ogg", "audio/ogg")]);
            await expect(dialog).toHaveAccessibleName("2 files selected");
            await caption.fill("");
            await dialog.getByRole("button", { name: "Send", exact: true }).click();
            await expect.poll(async () => (await ownEvents(app.client, roomId)).length).toBe(4);
            const event = (await ownEvents(app.client, roomId))[3];
            expect(event.content).toMatchObject({
                msgtype: "dm.filament.gallery",
                body: "",
                itemtypes: [{ itemtype: "m.file" }, { itemtype: "m.audio" }],
            });
            const tile = tileFor(page, event.id);
            await expect(tile.getByRole("list", { name: "Files" }).getByRole("listitem")).toHaveCount(2);
            await expect(tile.getByRole("button", { name: "Show media", exact: true })).toHaveCount(0);
            await expect(tile.locator("img, video")).toHaveCount(0);
            await tile.hover();
            await expect(tile.getByRole("button", { name: "Hide", exact: true })).toHaveCount(0);
        });
        await test.step("Cancel and Escape preserve the draft", async () => {
            await app.getComposerField().fill("keep me");
            await drop(page, page.getByTestId("timeline"), [pdf, notes]);
            await page.keyboard.press("Escape");
            await expect(dialog).not.toBeVisible();
            await expect(app.getComposerField()).toHaveText("keep me");
            expect(await ownEvents(app.client, roomId)).toHaveLength(4);
        });
    });

    test("failure, retry and UploadBar cancellation", async ({ page, app, bot }) => {
        const roomId = await app.client.createRoom({ name: "Failures", invite: [bot.credentials!.userId] });
        await bot.joinRoom(roomId);
        await app.viewRoomById(roomId);
        const files = [await sample("riot.png", "image/png"), pdf];
        const uploadUrl = /\/_matrix\/(?:client\/v1\/media|media\/v3)\/upload/;
        let count = 0;
        await page.route(uploadUrl, async (route) => {
            if (route.request().method() === "POST" && ++count === 2)
                await route.fulfill({ status: 500, json: { errcode: "M_UNKNOWN", error: "fixture upload failure" } });
            else await route.continue();
        });
        await app.getComposerField().fill("fail me");
        await drop(page, page.getByTestId("timeline"), files);
        await page.getByRole("dialog").getByRole("button", { name: "Send", exact: true }).click();
        const error = page.getByRole("dialog", { name: "Upload Failed", exact: true });
        await expect(error).toBeVisible();
        expect(await ownEvents(app.client, roomId)).toHaveLength(0);
        await error.getByRole("button", { name: "OK", exact: true }).click();
        await expect(app.getComposerField()).toHaveText("fail me");
        await page.unroute(uploadUrl);
        await drop(page, page.getByTestId("timeline"), files);
        await page.getByRole("dialog").getByRole("button", { name: "Send", exact: true }).click();
        await expect.poll(async () => (await ownEvents(app.client, roomId)).length).toBe(1);
        expect((await ownEvents(app.client, roomId))[0].content).toMatchObject({
            msgtype: "dm.filament.gallery",
            body: "fail me",
            itemtypes: [{ itemtype: "m.image" }, { itemtype: "m.file" }],
        });
        let release!: () => void;
        const pending = new Promise<void>((r) => {
            release = r;
        });
        await page.route(uploadUrl, async (route) => {
            await pending;
            await route.abort().catch(() => {});
        });
        await drop(page, page.getByTestId("timeline"), files);
        await page.getByRole("dialog").getByRole("button", { name: "Send", exact: true }).click();
        const uploading = page.getByText(/Uploading riot.png, report.pdf/);
        await expect(uploading).toBeVisible();
        await uploading.locator("..").getByRole("button").click();
        release();
        await expect(uploading).not.toBeVisible();
        await expect(error).not.toBeVisible();
        expect(await ownEvents(app.client, roomId)).toHaveLength(1);
    });

    for (const thread of [false, true]) {
        test(`entry paths in ${thread ? "a thread" : "the room"} (CIDER)`, async ({ page, app, bot }) => {
            const roomId = await app.client.createRoom({ name: "Entry paths", invite: [bot.credentials!.userId] });
            await bot.joinRoom(roomId);
            await app.viewRoomById(roomId);
            let rootId: string | undefined;
            if (thread) {
                await app.getComposerField().fill("root");
                await app.getComposerField().press("Enter");
                await expect.poll(async () => (await ownEvents(app.client, roomId)).length).toBe(1);
                rootId = (await ownEvents(app.client, roomId))[0].id;
                await openThread(page, app, rootId);
            }
            for (const [i, path] of ["timeline drop", "composer drop", "paste", "picker", "module"].entries()) {
                await test.step(`M${i + (thread ? 7 : 1)} ${path}`, async () => {
                    const caption = `M${i + (thread ? 7 : 1)}`;
                    const composer = app.getComposerField(thread);
                    await composer.fill(caption);
                    const files = [await sample("riot.png", "image/png"), pdf];
                    if (path === "timeline drop")
                        await drop(
                            page,
                            thread
                                ? page.getByTestId("right-panel").locator(".mx_ThreadPanel")
                                : page.getByTestId("timeline"),
                            files,
                        );
                    else if (path === "composer drop") await drop(page, app.getComposer(thread), files);
                    else if (path === "paste") await paste(page, composer, files);
                    else if (path === "picker") await app.setComposerInputFiles(thread ? "thread" : "room", files);
                    else {
                        const attachment = thread
                            ? (await app.openMessageComposerOptions(true)).getByRole("menuitem", {
                                  name: "Attachment",
                                  exact: true,
                              })
                            : app.getComposer().getByRole("button", { name: "Attachment", exact: true });
                        await attachment.click();
                        await page.getByRole("menuitem", { name: "Example multi uploader", exact: true }).click();
                    }
                    const dialog = page.getByRole("dialog");
                    await expect(dialog).toHaveAccessibleName(
                        path === "module" ? "2 files selected" : "2 items selected",
                    );
                    await expect(
                        dialog.getByRole("list", { name: "Selected files" }).getByRole("listitem"),
                    ).toHaveCount(2);
                    await expect(dialog.getByRole("checkbox", { name: "Group items" })).toBeChecked();
                    await expect(page.getByRole("dialog", { name: "Upload files", exact: true })).toHaveCount(0);
                    await dialog.getByRole("button", { name: "Send", exact: true }).click();
                    await expect
                        .poll(async () => (await ownEvents(app.client, roomId, undefined, rootId)).length)
                        .toBe(i + 1);
                    const event = (await ownEvents(app.client, roomId, undefined, rootId))[i];
                    expect(event.content).toMatchObject({
                        msgtype: "dm.filament.gallery",
                        body: caption,
                        itemtypes:
                            path === "module"
                                ? [
                                      { itemtype: "m.file", body: "testfile.txt" },
                                      { itemtype: "m.file", body: "notes.md" },
                                  ]
                                : [
                                      { itemtype: "m.image", body: "riot.png" },
                                      { itemtype: "m.file", body: "report.pdf" },
                                  ],
                    });
                    expect(event.content.itemtypes).toHaveLength(2);
                    for (const item of event.content.itemtypes) expect(item.url).toMatch(/^mxc:\/\//);
                    if (thread)
                        expect(event.content["m.relates_to"]).toMatchObject({ rel_type: "m.thread", event_id: rootId });
                    else expect(event.content["m.relates_to"]?.rel_type).not.toBe("m.thread");
                    await expect(page.getByRole("dialog", { name: "Upload files", exact: true })).toHaveCount(0);
                    if (!thread) await app.timeline.scrollToBottom();
                    const context = thread ? page.getByTestId("right-panel") : page.getByTestId("timeline");
                    await expect(
                        context
                            .getByTestId("event-tile")
                            .filter({ hasText: caption })
                            .getByRole("list", { name: "Files" })
                            .getByText(path === "module" ? "testfile.txt" : "report.pdf", { exact: true }),
                    ).toBeVisible();
                });
            }
        });
    }

    test.describe("WYSIWYG", () => {
        test.use({ labsFlags: ["feature_wysiwyg_composer"] });
        for (const thread of [false, true]) {
            test(`entry paths in ${thread ? "a thread" : "the room"} (WYSIWYG)`, async ({ page, app, bot }) => {
                const roomId = await app.client.createRoom({ name: "Rich paste", invite: [bot.credentials!.userId] });
                await bot.joinRoom(roomId);
                await app.viewRoomById(roomId);
                let rootId: string | undefined;
                if (thread) {
                    await app.getComposerField().fill("root");
                    await app.getComposerField().press("Enter");
                    await expect.poll(async () => (await ownEvents(app.client, roomId)).length).toBe(1);
                    rootId = (await ownEvents(app.client, roomId))[0].id;
                    await openThread(page, app, rootId);
                }
                const caption = thread ? "M12" : "M6";
                const composer = app.getComposerField(thread);
                await expect(composer).toHaveAttribute("contenteditable", "true");
                await composer.fill(caption);
                await paste(page, composer, [await sample("riot.png", "image/png"), pdf]);
                const dialog = page.getByRole("dialog");
                await expect(dialog).toHaveAccessibleName("2 items selected");
                await expect(dialog.getByRole("list", { name: "Selected files" }).getByRole("listitem")).toHaveCount(2);
                await expect(dialog.getByRole("checkbox", { name: "Group items" })).toBeChecked();
                await expect(page.getByRole("dialog", { name: "Upload files", exact: true })).toHaveCount(0);
                await dialog.getByRole("button", { name: "Send", exact: true }).click();
                await expect.poll(async () => (await ownEvents(app.client, roomId, undefined, rootId)).length).toBe(1);
                const [event] = await ownEvents(app.client, roomId, undefined, rootId);
                expect(event.content).toMatchObject({
                    msgtype: "dm.filament.gallery",
                    body: caption,
                    itemtypes: [
                        { itemtype: "m.image", body: "riot.png" },
                        { itemtype: "m.file", body: "report.pdf" },
                    ],
                });
                for (const item of event.content.itemtypes) expect(item.url).toMatch(/^mxc:\/\//);
                if (thread)
                    expect(event.content["m.relates_to"]).toMatchObject({ rel_type: "m.thread", event_id: rootId });
                else expect(event.content["m.relates_to"]?.rel_type).not.toBe("m.thread");
                await expect(page.getByRole("dialog", { name: "Upload files", exact: true })).toHaveCount(0);
                const context = thread ? page.getByTestId("right-panel") : page.getByTestId("timeline");
                await expect(
                    context
                        .getByTestId("event-tile")
                        .filter({ hasText: caption })
                        .getByRole("list", { name: "Files" })
                        .getByText("report.pdf", { exact: true }),
                ).toBeVisible();
            });
        }
    });

    test("encrypted mixed gallery", async ({ page, app, bot, user }, testInfo) => {
        const roomId = await app.client.createRoom({
            name: "Secret files",
            invite: [bot.credentials!.userId],
            initial_state: [
                { type: "m.room.encryption", state_key: "", content: { algorithm: "m.megolm.v1.aes-sha2" } },
            ],
        });
        await bot.joinRoom(roomId);
        await app.viewRoomById(roomId);
        await app.getComposerField().fill("secret");
        await drop(page, page.getByTestId("timeline"), [
            await sample("riot.png", "image/png"),
            pdf,
            await sample("1sec.ogg", "audio/ogg"),
        ]);
        const dialog = page.getByRole("dialog");
        await expect(dialog).toHaveAccessibleName("3 items selected");
        await expect(dialog.getByRole("checkbox", { name: "Group items" })).toBeChecked();
        await dialog.getByRole("button", { name: "Send", exact: true }).click();
        await expect.poll(async () => (await ownEvents(app.client, roomId)).length).toBe(1);
        const [event] = await ownEvents(app.client, roomId);
        expect(event.content).toMatchObject({
            msgtype: "dm.filament.gallery",
            body: "secret",
            itemtypes: [
                { itemtype: "m.image", body: "riot.png", info: { size: 13818 } },
                { itemtype: "m.file", body: "report.pdf", info: { size: 44 } },
                { itemtype: "m.audio", body: "1sec.ogg", info: { size: 3650 } },
            ],
        });
        expect(event.content.itemtypes).toHaveLength(3);
        for (const item of event.content.itemtypes) {
            expect(item).not.toHaveProperty("url");
            expect(item.file.url).toMatch(/^mxc:\/\//);
            for (const key of [item.file.key.k, item.file.iv, item.file.hashes.sha256])
                expect(key).toEqual(expect.stringMatching(/.+/));
            expect(item.file.v).toBe("v2");
        }
        expect(
            await app.client.evaluate(
                (client, { roomId, id }) => client.getRoom(roomId)!.findEventById(id)!.getWireType(),
                { roomId, id: event.id },
            ),
        ).toBe("m.room.encrypted");
        await expect
            .poll(async () => (await ownEvents(bot, roomId, user.userId)).map((e) => e.content))
            .toEqual([event.content]);
        const botPath = testInfo.outputPath("bot-gallery-encrypted.json");
        await writeFile(botPath, JSON.stringify((await ownEvents(bot, roomId, user.userId))[0].content, null, 2));
        await testInfo.attach("bot-gallery-encrypted.json", { path: botPath, contentType: "application/json" });
        const requests: string[] = [];
        page.on("request", (r) => requests.push(r.url()));
        await page.reload();
        const tile = tileFor(page, event.id);
        await expect(tile.getByRole("list", { name: "Files" })).toBeVisible();
        expect(requests.some((url) => url.includes(event.content.itemtypes[1].file.url.split("/").at(-1)))).toBe(false);
        await downloadOriginal(
            page,
            tile.getByRole("button", { name: "Download report.pdf", exact: true }),
            pdf,
            testInfo.outputPath("encrypted-report.pdf"),
        );
        await test.step("J10: encrypted caption edit retains every original item", async () => {
            await tile.hover();
            await tile.getByRole("button", { name: "Edit", exact: true }).click();
            const editor = tile.getByRole("textbox", { name: "Edit message", exact: true });
            await editor.fill("secret v2");
            await editor.press("Enter");
            await expect(tile).toContainText("secret v2");
            await expect.poll(async () => (await ownEvents(app.client, roomId)).length).toBe(2);
            const edit = (await ownEvents(app.client, roomId))[1].content;
            expect(edit["m.relates_to"]).toMatchObject({ rel_type: "m.replace", event_id: event.id });
            expect(edit["m.new_content"].itemtypes).toEqual(event.content.itemtypes);
            await expect(tile.getByRole("list", { name: "Files" }).getByRole("listitem")).toHaveCount(2);
        });
        await test.step("E2: encrypted thread composer drop", async () => {
            await openThread(page, app, event.id);
            await app.getComposerField(true).fill("E2");
            await drop(page, app.getComposer(true), [await sample("riot.png", "image/png"), pdf]);
            await expect(dialog).toHaveAccessibleName("2 items selected");
            await expect(dialog.getByRole("list", { name: "Selected files" }).getByRole("listitem")).toHaveCount(2);
            await expect(dialog.getByRole("checkbox", { name: "Group items" })).toBeChecked();
            await expect(page.getByRole("dialog", { name: "Upload files", exact: true })).toHaveCount(0);
            await dialog.getByRole("button", { name: "Send", exact: true }).click();
            await expect.poll(async () => (await ownEvents(app.client, roomId, undefined, event.id)).length).toBe(1);
            const [reply] = await ownEvents(app.client, roomId, undefined, event.id);
            expect(reply.content).toMatchObject({
                "msgtype": "dm.filament.gallery",
                "body": "E2",
                "m.relates_to": { rel_type: "m.thread", event_id: event.id },
                "itemtypes": [
                    { itemtype: "m.image", body: "riot.png" },
                    { itemtype: "m.file", body: "report.pdf" },
                ],
            });
            for (const item of reply.content.itemtypes) {
                expect(item).not.toHaveProperty("url");
                expect(item.file.url).toMatch(/^mxc:\/\//);
            }
            await expect(
                page
                    .getByTestId("right-panel")
                    .getByTestId("event-tile")
                    .and(page.locator(`[data-event-id=${JSON.stringify(reply.id)}]`))
                    .getByRole("list", { name: "Files" })
                    .getByText("report.pdf", { exact: true }),
            ).toBeVisible();
        });
    });
});
