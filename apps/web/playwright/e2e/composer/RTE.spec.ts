/*
Copyright 2024 New Vector Ltd.
Copyright 2022, 2023 The Matrix.org Foundation C.I.C.

SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

import { readFile } from "node:fs/promises";

import { closeReleaseAnnouncementIfExists } from "@element-hq/element-web-playwright-common";

import { test, expect } from "../../element-web-test";
import { SettingLevel } from "../../../src/settings/SettingLevel";
import { getSampleFilePath } from "../../sample-files";

const CtrlOrMeta = process.platform === "darwin" ? "Meta" : "Control";

test.describe("Composer", () => {
    test.use({
        displayName: "Janet",
    });

    test.use({
        room: async ({ app, user }, use) => {
            const roomId = await app.client.createRoom({ name: "Composing Room" });
            await app.viewRoomByName("Composing Room");
            await use({ roomId });
        },
    });

    test.beforeEach(async ({ room, page }) => {
        // trigger room fixture
        await closeReleaseAnnouncementIfExists(page, "Introducing Sections");
    });

    test.describe("Rich text editor", () => {
        test.use({
            labsFlags: ["feature_wysiwyg_composer"],
        });

        test.describe("Commands", () => {
            // TODO add tests for rich text mode

            test.describe("Plain text mode", () => {
                test("autocomplete behaviour tests", async ({ page }) => {
                    // Select plain text mode after composer is ready
                    await expect(page.locator("div[contenteditable=true]")).toBeVisible();
                    await page.getByRole("button", { name: "Hide formatting" }).click();

                    // Typing a single / displays the autocomplete menu and contents
                    await page.getByRole("textbox").press("/");

                    // Check that the autocomplete options are visible and there are more than 0 items
                    await expect(page.getByTestId("autocomplete-wrapper")).not.toBeEmpty();

                    // Entering `//` or `/ ` hides the autocomplete contents
                    // Add an extra slash for `//`
                    await page.getByRole("textbox").press("/");
                    await expect(page.getByTestId("autocomplete-wrapper")).toBeEmpty();
                    // Remove the extra slash to go back to `/`
                    await page.getByRole("textbox").press("Backspace");
                    await expect(page.getByTestId("autocomplete-wrapper")).not.toBeEmpty();
                    // Add a trailing space for `/ `
                    await page.getByRole("textbox").press(" ");
                    await expect(page.getByTestId("autocomplete-wrapper")).toBeEmpty();

                    // Typing a command that takes no arguments (/devtools) and selecting by click works
                    await page.getByRole("textbox").press("Backspace");
                    await page.getByRole("textbox").pressSequentially("dev");
                    await page.getByTestId("autocomplete-wrapper").getByText("/devtools").click();
                    // Check it has closed the autocomplete and put the text into the composer
                    await expect(page.getByTestId("autocomplete-wrapper")).not.toBeVisible();
                    await expect(page.getByRole("textbox").getByText("/devtools")).toBeVisible();
                    // Send the message and check the devtools dialog appeared, then close it
                    await page.getByRole("button", { name: "Send message" }).click();
                    await expect(page.getByRole("dialog").getByText("Developer Tools")).toBeVisible();
                    await page.getByRole("button", { name: "Close dialog" }).click();

                    // Typing a command that takes arguments (/spoiler) and selecting with enter works
                    await page.getByRole("textbox").pressSequentially("/spoil");
                    await expect(page.getByTestId("autocomplete-wrapper").getByText("/spoiler")).toBeVisible();
                    await page.getByRole("textbox").press("Enter");
                    // Check it has closed the autocomplete and put the text into the composer
                    await expect(page.getByTestId("autocomplete-wrapper")).not.toBeVisible();
                    await expect(page.getByRole("textbox").getByText("/spoiler")).toBeVisible();
                    // Enter some more text, then send the message
                    await page.getByRole("textbox").pressSequentially("this is the spoiler text ");
                    await page.getByRole("button", { name: "Send message" }).click();
                    // Check that a spoiler item has appeared in the timeline and contains the spoiler text
                    await expect(page.locator("button.mx_EventTile_spoiler")).toHaveText("this is the spoiler text");
                });
            });
        });

        test.describe("Mentions", () => {
            // TODO add tests for rich text mode

            test.describe("Plain text mode", () => {
                test.use({
                    botCreateOpts: {
                        displayName: "Bob",
                    },
                });

                test("autocomplete behaviour tests", async ({ page, app, bot: bob }) => {
                    // Set up a private room so we have another user to mention
                    const roomId = await app.client.createRoom({
                        is_direct: true,
                        invite: [bob.credentials!.userId],
                    });
                    await app.viewRoomByName("Bob");
                    const composer = app.getComposer().getByRole("textbox");
                    const sentMessages = () =>
                        app.client.evaluate(
                            (client, id) =>
                                client
                                    .getRoom(id)!
                                    .getLiveTimeline()
                                    .getEvents()
                                    .filter(
                                        (event) =>
                                            event.getSender() === client.getUserId() &&
                                            event.getType() === "m.room.message" &&
                                            event.status === null &&
                                            event.getId()?.startsWith("$"),
                                    )
                                    .map((event) => event.getContent()),
                            roomId,
                        );
                    const sendAndWaitForClear = async (count: number): Promise<void> => {
                        await app.getComposer().getByRole("button", { name: "Send message", exact: true }).click();
                        // Sending resets the editor asynchronously; observe its server echo before entering the next draft.
                        await expect.poll(async () => (await sentMessages()).length).toBe(count);
                        await expect(composer).toBeEmpty();
                        await expect(composer).toBeFocused();
                    };

                    // Select plain text mode after composer is ready
                    await expect(page.locator("div[contenteditable=true]")).toBeVisible();
                    await page.getByRole("button", { name: "Hide formatting" }).click();

                    // Typing a single @ does not display the autocomplete menu and contents
                    await composer.press("@");
                    await expect(page.getByTestId("autocomplete-wrapper")).toBeEmpty();

                    // Entering the first letter of the other user's name opens the autocomplete...
                    await composer.pressSequentially(bob.credentials!.displayName!.slice(0, 1));
                    // ...with the other user name visible, and clicking that username...
                    await page.getByTestId("autocomplete-wrapper").getByText(bob.credentials!.displayName!).click();
                    // ...inserts the username into the composer
                    const pill = composer.getByText(bob.credentials!.displayName!, { exact: false });
                    await expect(pill).toHaveAttribute("contenteditable", "false");
                    await expect(pill).toHaveAttribute("data-mention-type", "user");

                    // Send the message to clear the composer
                    await sendAndWaitForClear(1);

                    // Typing an @, then other user's name, then trailing space closes the autocomplete
                    await composer.pressSequentially(`@${bob.credentials!.displayName!} `);
                    await expect(page.getByTestId("autocomplete-wrapper")).toBeEmpty();

                    // Send the message to clear the composer
                    await sendAndWaitForClear(2);
                    expect((await sentMessages())[1].body.trim()).toBe(`@${bob.credentials!.displayName!}`);

                    // Moving the cursor back to an "incomplete" mention opens the autocomplete
                    await page
                        .getByRole("textbox")
                        .pressSequentially(`initial text @${bob.credentials!.displayName!.slice(0, 1)} abc`);
                    await expect(page.getByTestId("autocomplete-wrapper")).toBeEmpty();
                    // Move the cursor left by 4 to put it to: `@B| abc`, check autocomplete displays
                    await composer.press("ArrowLeft");
                    await composer.press("ArrowLeft");
                    await composer.press("ArrowLeft");
                    await composer.press("ArrowLeft");
                    await expect(page.getByTestId("autocomplete-wrapper")).not.toBeEmpty();

                    // Selecting the autocomplete option using Enter inserts it into the composer
                    await composer.press("Enter");
                    const pill2 = composer.getByText(bob.credentials!.displayName!, { exact: false });
                    await expect(pill2).toHaveAttribute("contenteditable", "false");
                    await expect(pill2).toHaveAttribute("data-mention-type", "user");
                });
            });
        });

        test("sends a message when you click send or press Enter", async ({ page }) => {
            // Type a message
            await page.locator("div[contenteditable=true]").pressSequentially("my message 0");
            // It has not been sent yet
            await expect(
                page.getByTestId("event-tile-slot-body").filter({ hasText: "my message 0" }),
            ).not.toBeVisible();

            // Click send
            await page.getByRole("button", { name: "Send message" }).click();
            // It has been sent
            await expect(
                page.locator(".mx_EventTile").last().getByTestId("event-tile-slot-body").getByText("my message 0"),
            ).toBeVisible();

            // Type another
            await page.locator("div[contenteditable=true]").pressSequentially("my message 1");
            // Send message
            await page.locator("div[contenteditable=true]").press("Enter");
            // It was sent
            await expect(
                page.locator(".mx_EventTile").last().getByTestId("event-tile-slot-body").getByText("my message 1"),
            ).toBeVisible();
        });

        test("sends only one message when you press Enter multiple times", async ({ page }) => {
            // Type a message
            await page.locator("div[contenteditable=true]").pressSequentially("my message 0");
            // It has not been sent yet
            await expect(
                page.getByTestId("event-tile-slot-body").filter({ hasText: "my message 0" }),
            ).not.toBeVisible();

            // Click send
            await page.locator("div[contenteditable=true]").press("Enter");
            await page.locator("div[contenteditable=true]").press("Enter");
            await page.locator("div[contenteditable=true]").press("Enter");
            // It has been sent
            await expect(
                page.locator(".mx_EventTile").last().getByTestId("event-tile-slot-body").getByText("my message 0"),
            ).toBeVisible();
            await expect(page.locator(".mx_EventTile").last().getByTestId("event-tile-slot-body")).toHaveCount(1);
        });

        test("can write formatted text", async ({ page }) => {
            await page.locator("div[contenteditable=true]").pressSequentially("my ");
            await page.locator("div[contenteditable=true]").press(`${CtrlOrMeta}+KeyB`);
            await page.locator("div[contenteditable=true]").pressSequentially("bold");
            await page.locator("div[contenteditable=true]").press(`${CtrlOrMeta}+KeyB`);
            await page.locator("div[contenteditable=true]").pressSequentially(" message");
            await page.getByRole("button", { name: "Send message" }).click();
            await expect(page.getByTestId("event-tile-slot-body").locator("strong").getByText("bold")).toBeVisible();
        });

        test("can paste a file", async ({ page, bot, app }) => {
            await app.composerDragAndPasteFile("room", getSampleFilePath("riot.png"), "image/png");
            await expect(page.locator(".mx_ImageBody")).toBeVisible();
        });

        test("can paste a file in a thread", async ({ page, app }) => {
            // Send a message
            const composer = page.locator("div[contenteditable=true]");
            await composer.pressSequentially("my first message");
            await page.getByRole("button", { name: "Send message" }).click();

            // Click reply
            const tile = page.locator(".mx_EventTile").last();
            await tile.hover();
            await tile.getByRole("button", { name: "Reply in thread" }).click();

            await app.composerDragAndPasteFile("thread", getSampleFilePath("riot.png"), "image/png");
            await expect(page.locator(".mx_ImageBody")).toBeVisible();
        });

        for (const rich of [true, false]) {
            for (const inThread of [false, true]) {
                test(`caption draft lifecycle in ${rich ? "rich" : "plain"} ${inThread ? "thread" : "room"} mode`, async ({
                    page,
                    app,
                    room,
                }) => {
                    test.setTimeout(120_000);
                    let rootId: string | undefined;
                    if (inThread) {
                        const main = app.getComposerField();
                        await expect(main).toBeEditable();
                        await main.pressSequentially("caption thread root");
                        await app.getComposer().getByRole("button", { name: "Send message", exact: true }).click();
                        await expect
                            .poll(() =>
                                app.client.evaluate(
                                    (client, id) =>
                                        client
                                            .getRoom(id)!
                                            .getLiveTimeline()
                                            .getEvents()
                                            .find(
                                                (event) =>
                                                    event.getContent().body === "caption thread root" &&
                                                    event.status === null,
                                            )
                                            ?.getId(),
                                    room.roomId,
                                ),
                            )
                            .toMatch(/^\$/);
                        rootId = await app.client.evaluate(
                            (client, id) =>
                                client
                                    .getRoom(id)!
                                    .getLiveTimeline()
                                    .getEvents()
                                    .find(
                                        (event) =>
                                            event.getContent().body === "caption thread root" && event.status === null,
                                    )!
                                    .getId(),
                            room.roomId,
                        );
                        // Thread activation moves focus, so establish the room draft before opening it.
                        await main.pressSequentially("untouched room draft");
                        await expect(main).toHaveText("untouched room draft");
                        const tile = page
                            .getByTestId("timeline")
                            .getByTestId("event-tile")
                            .filter({ hasText: "caption thread root" });
                        await tile.hover();
                        await tile.getByRole("button", { name: "Reply in thread", exact: true }).click();
                    }
                    const region = app.getComposer(inThread);
                    const composer = app.getComposerField(inThread);
                    await expect(composer).toBeEditable();
                    if (inThread) await expect(composer).toBeEmpty();
                    if (!rich) await region.getByRole("button", { name: "Hide formatting", exact: true }).click();
                    // Rich captions must keep their formatting even when plain-text Markdown is disabled.
                    await app.settings.setValue("MessageComposerInput.useMarkdown", null, SettingLevel.ACCOUNT, false);
                    await composer.pressSequentially("seed ");
                    if (rich) await composer.press(`${CtrlOrMeta}+KeyB`);
                    await composer.pressSequentially(rich ? "bold" : "**bold**");
                    if (rich) await composer.press(`${CtrlOrMeta}+KeyB`);
                    const expectedSeed = "seed **bold**";
                    const originalDraft = rich ? "seed bold" : expectedSeed;
                    const dialog = page.getByRole("dialog", { name: "Send an image", exact: true });
                    const caption = dialog.getByRole("textbox", { name: "Caption", exact: true });
                    const fileBytes = (await readFile(getSampleFilePath("riot.png"))).toString("base64");
                    const paste = async (): Promise<void> => {
                        await composer.evaluate((element, bytes) => {
                            const data = new DataTransfer();
                            data.items.add(
                                new File([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))], "riot.png", {
                                    type: "image/png",
                                }),
                            );
                            element.dispatchEvent(
                                new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
                            );
                        }, fileBytes);
                    };
                    const events = () =>
                        app.client.evaluate(
                            (client, { roomId, rootId }) => {
                                const room = client.getRoom(roomId)!;
                                return (rootId ? room.getThread(rootId)!.events : room.getLiveTimeline().getEvents())
                                    .filter(
                                        (event) =>
                                            event.getSender() === client.getUserId() &&
                                            event.getContent().msgtype === "m.image" &&
                                            event.status === null,
                                    )
                                    .map((event) => event.getContent());
                            },
                            { roomId: room.roomId, rootId },
                        );
                    const storageKey = `mx_wysiwyg_state_${room.roomId}${rootId ? `_${rootId}` : ""}`;

                    await test.step("Paste seeds the caption and Cancel preserves the draft", async () => {
                        await paste();
                        await expect(caption).toHaveText(expectedSeed);
                        await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
                        await expect(composer).toHaveText(originalDraft);
                        expect(await events()).toHaveLength(0);
                    });
                    await test.step("An empty confirmed caption preserves the draft", async () => {
                        await app.setComposerInputFiles(inThread ? "thread" : "room", getSampleFilePath("riot.png"));
                        await expect(caption).toHaveText(expectedSeed);
                        await caption.fill("");
                        await dialog.getByRole("button", { name: "Send", exact: true }).click();
                        await expect.poll(events).toHaveLength(1);
                        await expect(composer).toHaveText(originalDraft);
                        expect((await events())[0].body).toBe("riot.png");
                    });
                    await test.step("A captioned send clears the model, Undo and persistent draft", async () => {
                        await paste();
                        await expect(caption).toHaveText(expectedSeed);
                        await dialog.getByRole("button", { name: "Send", exact: true }).click();
                        await expect.poll(events).toHaveLength(2);
                        const content = (await events())[1];
                        expect(content.body).toBe(expectedSeed);
                        expect(content.formatted_body).toContain(rich ? "<strong>bold</strong>" : "**bold**");
                        if (rootId)
                            expect(content["m.relates_to"]).toMatchObject({ rel_type: "m.thread", event_id: rootId });
                        await expect(composer).toBeEmpty();
                        await expect
                            .poll(() => page.evaluate((key) => localStorage.getItem(key), storageKey))
                            .toBeNull();
                        await composer.press(`${CtrlOrMeta}+KeyZ`);
                        await expect(composer).toBeEmpty();
                        if (inThread) await expect(app.getComposerField()).toHaveText("untouched room draft");
                    });
                    if (!rich) {
                        await test.step("New plain text retains local Undo and Redo when history is exhausted", async () => {
                            await composer.press("x");
                            await expect(composer).toHaveText("x");
                            await composer.press(`${CtrlOrMeta}+KeyZ`);
                            await expect(composer).toBeEmpty();
                            // Exhausting this editor's history must not consume another editor's transaction.
                            await composer.press(`${CtrlOrMeta}+KeyZ`);
                            await expect(composer).toBeEmpty();
                            if (inThread) await expect(app.getComposerField()).toHaveText("untouched room draft");
                            await expect(composer).toBeFocused();
                            await composer.press(`${CtrlOrMeta}+Shift+KeyZ`);
                            await expect(composer).toHaveText("x");
                            await composer.press(`${CtrlOrMeta}+Shift+KeyZ`);
                            await expect(composer).toHaveText("x");
                            if (inThread) await expect(app.getComposerField()).toHaveText("untouched room draft");
                            await expect(composer).toBeFocused();
                            await composer.press(`${CtrlOrMeta}+KeyZ`);
                            await expect(composer).toBeEmpty();
                        });
                    }
                    for (const newerTyping of [false, true]) {
                        await test.step(`A failed upload ${newerTyping ? "keeps newer typing" : "restores the caption"}`, async () => {
                            // The previous failure restores this exact draft for the newer-typing case.
                            if (!newerTyping) await composer.pressSequentially("failed caption");
                            await expect(composer).toHaveText("failed caption");
                            await paste();
                            await expect(caption).toHaveText("failed caption");
                            const endpoint = /\/_matrix\/(?:client\/v1\/media|media\/v3)\/upload/;
                            let release!: () => void;
                            const hold = new Promise<void>((resolve) => {
                                release = resolve;
                            });
                            let requested!: () => void;
                            const started = new Promise<void>((resolve) => {
                                requested = resolve;
                            });
                            await page.route(endpoint, async (route) => {
                                requested();
                                await hold;
                                await route.fulfill({
                                    status: 500,
                                    json: { errcode: "M_UNKNOWN", error: "Upload rejected by caption test" },
                                });
                            });
                            try {
                                await dialog.getByRole("button", { name: "Send", exact: true }).click();
                                await started;
                                await expect(composer).toBeEditable();
                                await expect(composer).toBeEmpty();
                                if (newerTyping) await composer.pressSequentially("newer typing");
                                release();
                                const error = page.getByRole("dialog", { name: "Upload Failed", exact: true });
                                await expect(error).toBeVisible();
                                await error.getByRole("button", { name: "OK", exact: true }).click();
                                await expect(composer).toHaveText(newerTyping ? "newer typing" : "failed caption");
                                expect(await events()).toHaveLength(2);
                                if (!newerTyping)
                                    await expect
                                        .poll(() =>
                                            page.evaluate(
                                                (key) => JSON.parse(localStorage.getItem(key) ?? "null")?.content,
                                                storageKey,
                                            ),
                                        )
                                        .toContain("failed caption");
                            } finally {
                                release();
                                await page.unroute(endpoint);
                            }
                        });
                    }
                });
            }
        }

        test.describe(() => {
            test.use({
                lockLeftPanelWidth: false,
            });

            test("renders in narrow viewports", { tag: "@screenshot" }, async ({ page, bot, app }) => {
                await expect(page.getByTestId("WysiwygComposer").getByRole("textbox")).toBeEditable();
                // Shrink the viewport and wait for the responsive panel collapse before dragging its separator.
                await page.setViewportSize({ width: 750, height: 1080 });
                await expect(page.getByTestId("left-panel")).toHaveJSProperty("clientWidth", 0);
                await app.resizeLeftPanel(150);
                // Now take the screenshot
                await expect(page.locator(".mx_MessageComposer_wrapper")).toMatchScreenshot("narrow.png");
            });
        });

        test.describe("when Control+Enter is required to send", () => {
            test.beforeEach(async ({ app }) => {
                await app.settings.setValue("MessageComposerInput.ctrlEnterToSend", null, SettingLevel.ACCOUNT, true);
            });

            test("only sends when you press Control+Enter", async ({ page }) => {
                // Type a message and press Enter
                await page.locator("div[contenteditable=true]").pressSequentially("my message 3");
                await page.locator("div[contenteditable=true]").press("Enter");
                // It has not been sent yet
                await expect(
                    page.getByTestId("event-tile-slot-body").filter({ hasText: "my message 3" }),
                ).not.toBeVisible();

                // Press Control+Enter
                await page.locator("div[contenteditable=true]").press("Control+Enter");
                // It was sent
                await expect(
                    page.locator(".mx_EventTile").last().getByTestId("event-tile-slot-body").getByText("my message 3"),
                ).toBeVisible();
            });
        });

        test.describe("links", () => {
            test("create link with a forward selection", async ({ page }) => {
                // Type a message
                await page.locator("div[contenteditable=true]").pressSequentially("my message 0");
                await page.locator("div[contenteditable=true]").press(`${CtrlOrMeta}+A`);

                // Open link modal
                await page.getByRole("button", { name: "Link" }).click();
                // Fill the link field
                await page.getByRole("textbox", { name: "Link" }).pressSequentially("https://matrix.org/");
                // Click on save
                await page.getByRole("button", { name: "Save" }).click();
                // Send the message
                await page.getByRole("button", { name: "Send message" }).click();

                // It was sent
                await expect(
                    page.getByTestId("event-tile-slot-body").locator("a").getByText("my message 0"),
                ).toBeVisible();
                await expect(page.getByTestId("event-tile-slot-body").locator("a")).toHaveAttribute(
                    "href",
                    new RegExp("https://matrix.org/"),
                );
            });
        });

        test.describe("Drafts", () => {
            test("drafts with rich and plain text", async ({ page, app }) => {
                // Set up a second room to swtich to, to test drafts
                const firstRoomname = "Composing Room";
                const secondRoomname = "Second Composing Room";
                await app.client.createRoom({ name: secondRoomname });

                // Composer is visible
                const composer = page.locator("div[contenteditable=true]");
                await expect(composer).toBeVisible();

                // Type some formatted text
                await composer.pressSequentially("my ");
                await composer.press(`${CtrlOrMeta}+KeyB`);
                await composer.pressSequentially("bold");

                // Change to plain text mode
                await page.getByRole("button", { name: "Hide formatting" }).click();

                // Change to another room and back again
                await app.viewRoomByName(secondRoomname);
                await app.viewRoomByName(firstRoomname);

                // assert the markdown
                await expect(page.locator("div[contenteditable=true]", { hasText: "my __bold__" })).toBeVisible();

                // Change to plain text mode and assert the markdown
                await page.getByRole("button", { name: "Show formatting" }).click();

                // Change to another room and back again
                await app.viewRoomByName(secondRoomname);
                await app.viewRoomByName(firstRoomname);

                // Send the message and assert the message
                await page.getByRole("button", { name: "Send message" }).click();
                await expect(
                    page.locator(".mx_EventTile").last().getByTestId("event-tile-slot-body").getByText("my bold"),
                ).toBeVisible();
            });

            test("draft with replies", async ({ page, app }) => {
                // Set up a second room to swtich to, to test drafts
                const firstRoomname = "Composing Room";
                const secondRoomname = "Second Composing Room";
                await app.client.createRoom({ name: secondRoomname });

                // Composer is visible
                const composer = page.locator("div[contenteditable=true]");
                await expect(composer).toBeVisible();

                // Send a message
                await composer.pressSequentially("my first message");
                await page.getByRole("button", { name: "Send message" }).click();

                // Click reply
                const tile = page.locator(".mx_EventTile").last();
                await tile.hover();
                await tile.getByRole("button", { name: "Reply", exact: true }).click();

                // Type reply text
                await composer.pressSequentially("my reply");

                // Change to another room and back again
                await app.viewRoomByName(secondRoomname);
                await app.viewRoomByName(firstRoomname);

                // Assert reply mode and reply text
                await expect(page.getByText("Replying")).toBeVisible();
                await expect(page.locator("div[contenteditable=true]", { hasText: "my reply" })).toBeVisible();
            });

            test("draft in threads", async ({ page, app }) => {
                // Set up a second room to swtich to, to test drafts
                const firstRoomname = "Composing Room";
                const secondRoomname = "Second Composing Room";
                await app.client.createRoom({ name: secondRoomname });

                // Composer is visible
                const composer = page.locator("div[contenteditable=true]");
                await expect(composer).toBeVisible();

                // Send a message
                await composer.pressSequentially("my first message");
                await page.getByRole("button", { name: "Send message" }).click();

                // Click reply
                const tile = page.locator(".mx_EventTile").last();
                await tile.hover();
                await tile.getByRole("button", { name: "Reply in thread" }).click();

                const thread = page.locator(".mx_ThreadView");
                const threadComposer = thread.locator("div[contenteditable=true]");

                // Type threaded text
                await threadComposer.pressSequentially("my threaded message");

                // Change to another room and back again
                await app.viewRoomByName(secondRoomname);
                await app.viewRoomByName(firstRoomname);

                // Assert threaded draft
                await expect(
                    thread.locator("div[contenteditable=true]", { hasText: "my threaded message" }),
                ).toBeVisible();
            });
        });
    });
});
