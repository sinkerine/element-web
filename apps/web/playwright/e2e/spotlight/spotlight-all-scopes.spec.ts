/*
Copyright 2026 sinkerine

SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

import type { RoomType, Visibility } from "matrix-js-sdk/src/matrix";
import { rejectToastIfExists } from "@element-hq/element-web-playwright-common";
import { test as base, expect } from "../../element-web-test";
import { Bot } from "../../pages/bot";
import { CommandOrControl } from "../utils";

const test = base.extend<{
    bot1: Bot;
    bot2: Bot;
}>({
    bot1: async ({ page, homeserver, user: _user }, use, testInfo) => {
        const bot = new Bot(page, homeserver, { displayName: `BotAlice_${testInfo.testId}`, autoAcceptInvites: true });
        await bot.prepareClient();
        await use(bot);
    },
    bot2: async ({ page, homeserver, user: _user }, use, testInfo) => {
        const bot = new Bot(page, homeserver, { displayName: "Ben BF16 Foster", autoAcceptInvites: true });
        await bot.prepareClient();
        await use(bot);
    },
});

test.describe("Spotlight all-scopes default search & empty-input threads", () => {
    test.use({
        displayName: "Jim",
    });

    test("searches all scopes by default, orders empty-input threads unread-first, and navigates directly", async ({
        page,
        app,
        bot1,
        bot2,
        axe,
    }) => {
        // 1. Setup joined rooms, threads, and discovery targets
        const roomAlpha = await app.client.createRoom({
            name: "Alpha Ops",
            invite: [bot1.credentials!.userId],
        });
        await bot1.joinRoom(roomAlpha);

        const roomBeta = await app.client.createRoom({
            name: "Beta Lab",
            invite: [bot1.credentials!.userId],
        });
        await bot1.joinRoom(roomBeta);

        // Joined public room (for deduplication check)
        await app.client.createRoom({
            name: "BF16 Joined Room",
            visibility: "public" as Visibility,
        });

        // Unjoined public room & public space & directory user
        await bot2.createRoom({
            name: "BF16 Quantization Room",
            visibility: "public" as Visibility,
        });
        await bot2.createRoom({
            name: "BF16 Open Space",
            visibility: "public" as Visibility,
            creation_content: { type: "m.space" as RoomType },
        });

        // 5 matching messages in roomAlpha (so unfiltered caps at 4 and Filter.Messages shows 5) + long multi-heading message
        await app.client.sendMessage(roomAlpha, "bf16 kernel benchmark 2");
        await app.client.sendMessage(roomAlpha, "bf16 kernel benchmark 3");
        await app.client.sendMessage(roomAlpha, "bf16 kernel benchmark 4");
        const longOutlineBody = [
            "# Section One",
            "Intro paragraph about bf16 training.",
            "# Section Two",
            "Detailed benchmarks. ".repeat(120),
            "# Section Three",
            "Final bf16 summary.",
        ].join("\n\n");
        await app.client.sendMessage(roomAlpha, {
            msgtype: "m.text",
            body: longOutlineBody,
            format: "org.matrix.custom.html",
            formatted_body:
                "<h1>Section One</h1><p>Intro paragraph about bf16 training.</p><h1>Section Two</h1><p>" +
                "Detailed benchmarks. ".repeat(120) +
                "</p><h1>Section Three</h1><p>Final bf16 summary.</p>",
        });
        const { event_id: targetJumpEventId } = await app.client.sendMessage(
            roomAlpha,
            "Migrating training to bf16 kernels now",
        );

        // Threads: T_read_old < T_read_new < T_unread_old < T_unread_new
        const sendReadReceiptStrict = async (roomId: string, eventId: string): Promise<void> => {
            await expect
                .poll(async () => {
                    return app.client.evaluate(
                        async (cli, { roomId, eventId }) => {
                            const ev = cli.getRoom(roomId)?.findEventById(eventId);
                            if (!ev) return false;
                            await cli.sendReadReceipt(ev);
                            return true;
                        },
                        { roomId, eventId },
                    );
                })
                .toBe(true);
        };

        const rootReadOld = await app.client.sendMessage(roomAlpha, "Read old root");
        const replyReadOld = await bot1.sendMessage(roomAlpha, "Read old reply", rootReadOld.event_id);
        await sendReadReceiptStrict(roomAlpha, replyReadOld.event_id);

        const rootReadNew = await app.client.sendMessage(roomAlpha, "Read new root");
        const replyReadNew = await bot1.sendMessage(roomAlpha, "Read new reply", rootReadNew.event_id);
        await sendReadReceiptStrict(roomAlpha, replyReadNew.event_id);

        const rootUnreadOld = await app.client.sendMessage(roomAlpha, "Unread old root");
        await bot1.sendMessage(roomAlpha, "Unread old reply", rootUnreadOld.event_id);

        const rootUnreadNew = await app.client.sendMessage(roomBeta, "Unread new root");
        await bot1.sendMessage(roomBeta, "Unread new reply", rootUnreadNew.event_id);

        // Visit roomAlpha once so Recently viewed is populated, then go to #/home
        await page.goto(`/#/room/${roomAlpha}`);
        await page.goto("/#/home");

        // J1: No SpacePanel Threads button; Ctrl/Cmd+K opens Spotlight with empty-input Threads at top & 0 remote requests
        const spacesNav = page.getByRole("navigation", { name: "Spaces" });
        await expect(spacesNav.getByRole("button", { name: "Threads" })).toHaveCount(0);

        const remoteRequests: string[] = [];
        page.on("request", (req) => {
            const url = req.url();
            if (url.includes("/search") || url.includes("/publicRooms") || url.includes("/user_directory/search")) {
                remoteRequests.push(url);
            }
        });

        await page.keyboard.press(`${CommandOrControl}+KeyK`);
        const dialog = page.getByRole("dialog", { name: "Search Dialog" });
        await expect(dialog).toBeVisible();

        const firstSection = dialog.locator("#mx_SpotlightDialog_content > .mx_SpotlightDialog_section").first();
        await expect(firstSection).toHaveClass(/mx_SpotlightDialog_threads/);

        const threadsGroup = dialog.getByRole("group", { name: "Threads" });
        await expect(threadsGroup).toBeVisible();
        await expect(threadsGroup.getByText(/^Unread \(2\)$/)).toBeVisible();
        await expect(threadsGroup.getByText("Read · Recent replies")).toBeVisible();

        const threadOptions = threadsGroup.getByRole("option");
        await expect(threadOptions).toHaveCount(4);
        await expect(threadOptions.nth(0)).toContainText("Unread new root");
        await expect(threadOptions.nth(0)).toContainText("Unread new reply");
        await expect(threadOptions.nth(0)).toHaveAttribute("aria-selected", "true");
        await expect(threadOptions.nth(0).locator(".mx_SpotlightDialog_result_threadDecoration")).toBeVisible();
        await expect(threadOptions.nth(1)).toContainText("Unread old reply");
        await expect(threadOptions.nth(2)).toContainText("Read new reply");
        await expect(threadOptions.nth(2).locator(".mx_SpotlightDialog_result_threadDecoration")).toHaveCount(0);
        await expect(threadOptions.nth(3)).toContainText("Read old reply");
        expect(remoteRequests).toHaveLength(0);

        // J8 (empty-state threads): axe accessibility check across full dialog
        axe.include(".mx_SpotlightDialog");
        axe.disableRules("nested-interactive");
        await expect(axe).toHaveNoViolations();

        // J2: Click T_unread_new -> opens roomBeta thread panel; re-opening Spotlight shows it moved to Read
        await threadOptions.nth(0).click();
        await expect(dialog).toHaveCount(0);
        await expect(page.getByRole("heading", { name: "Beta Lab", level: 1 })).toBeVisible();
        const threadPanel = page.getByRole("complementary").filter({
            has: page.getByRole("heading", { name: "Thread", exact: true }),
        });
        await expect(threadPanel).toBeVisible();
        await expect(threadPanel.getByText("Unread new reply")).toBeVisible();

        await page.keyboard.press(`${CommandOrControl}+KeyK`);
        await expect(dialog).toBeVisible();
        await expect(threadsGroup.getByText(/^Unread \(1\)$/)).toBeVisible();
        await expect(threadsGroup.getByRole("option").first()).toContainText("Unread old reply");
        // Verify T_unread_new moved into Read (index >= 1, after Read · Recent replies)
        await expect(threadsGroup.getByRole("option").nth(1)).toContainText("Unread new reply");
        await page.keyboard.press("Escape");
        await expect(dialog).toHaveCount(0);

        // J3 & J4: Return to #/home, open via Room List search button, type "bf16" without filter
        await page.goto("/#/home");
        await rejectToastIfExists(page, "Verify this device");
        await rejectToastIfExists(page, "Notifications");
        let publicRoomsRequestCount = 0;
        page.on("request", (req) => {
            if (req.url().includes("/publicRooms")) {
                publicRoomsRequestCount += 1;
            }
        });

        await page.getByRole("button", { name: "Search" }).click();
        await expect(dialog).toBeVisible();

        const searchInput = dialog.getByRole("textbox", { name: "Search" });
        await searchInput.fill("bf16");

        // Local joined room is selected immediately before remote scopes settle
        const firstLocalOption = dialog.getByRole("group", { name: "Rooms" }).getByRole("option").first();
        await expect(firstLocalOption).toContainText("BF16 Joined Room");
        await expect(firstLocalOption).toHaveAttribute("aria-selected", "true");

        await expect(dialog.getByRole("group", { name: "Messages" })).toContainText(
            "Migrating training to bf16 kernels now",
        );
        await expect(dialog.getByRole("group", { name: "People" })).toContainText("Ben BF16 Foster");
        await expect(dialog.getByRole("group", { name: "Public rooms" })).toContainText("BF16 Quantization Room");
        await expect(dialog.getByRole("group", { name: "Public spaces" })).toContainText("BF16 Open Space");
        await expect(dialog.getByText("No results found")).toHaveCount(0);
        expect(publicRoomsRequestCount).toBe(1);

        // Deduplication: joined public room must not duplicate in Public rooms
        await expect(dialog.getByRole("group", { name: "Public rooms" }).getByText("BF16 Joined Room")).toHaveCount(0);

        // Roving focus stays on top joined room after remote results settle
        await expect(firstLocalOption).toHaveAttribute("aria-selected", "true");

        // J8 (unified results): axe accessibility check across full dialog
        axe.include(".mx_SpotlightDialog");
        axe.disableRules("nested-interactive");
        await expect(axe).toHaveNoViolations();

        // J5: Click "See all" in Messages -> enters Filter.Messages with query preserved and expanded count; clear restores unified
        const unfilteredMessageCount = await dialog
            .getByRole("group", { name: "Messages" })
            .getByRole("option")
            .count();
        expect(unfilteredMessageCount).toBe(4);
        await dialog.getByRole("group", { name: "Messages" }).getByRole("button", { name: "See all" }).click();
        await expect(dialog.locator(".mx_SpotlightDialog_filter")).toContainText("Messages");
        await expect(searchInput).toHaveValue("bf16");
        await expect(dialog.getByRole("group", { name: "Messages" }).getByRole("option")).toHaveCount(5);

        await dialog.getByRole("button", { name: "Remove search filter for Messages" }).click();
        await expect(dialog.locator(".mx_SpotlightDialog_filter")).toHaveCount(0);
        await expect(dialog.getByRole("group", { name: "Public rooms" })).toContainText("BF16 Quantization Room");

        // J6: Click message result -> jumps to roomAlpha event, no outline UI in Spotlight or RoomSearchView
        await expect(dialog.getByText("In this message")).toHaveCount(0);
        await expect(dialog.getByText("Sections")).toHaveCount(0);
        await dialog
            .getByRole("group", { name: "Messages" })
            .getByRole("option")
            .filter({ hasText: "Migrating training to bf16 kernels now" })
            .click();
        await expect(dialog).toHaveCount(0);
        await expect(page.locator(".mx_RoomHeader_heading")).toContainText("Alpha Ops");
        const targetTile = page.locator(`[data-testid="event-tile"][data-event-id="${targetJumpEventId}"]`);
        await expect(targetTile).toBeVisible();
        await expect(targetTile).toHaveAttribute("class", /stateSelected/);
        await expect(targetTile).toContainText("Migrating training to bf16 kernels now");

        // Open in-room search via Room info panel and verify long multi-heading message has no outline UI
        await app.toggleRoomInfoPanel();
        const roomSearchInput = page.locator(".mx_RoomSummaryCard_search").getByRole("searchbox");
        await roomSearchInput.fill("bf16");
        await roomSearchInput.press("Enter");
        const roomSearchResults = page.locator(".mx_RoomView_searchResultsPanel");
        await expect(roomSearchResults).toContainText("Final bf16 summary.");
        await expect(roomSearchResults.getByText("In this message")).toHaveCount(0);
        await expect(roomSearchResults.getByText("Sections")).toHaveCount(0);

        // J7: Re-open Spotlight and search unmatched query -> "No results found" aria-disabled="true"
        await page.keyboard.press(`${CommandOrControl}+KeyK`);
        await expect(dialog).toBeVisible();
        await dialog.getByRole("textbox", { name: "Search" }).fill("zzzz_no_match_999");
        const noResultsOption = dialog.locator("#mx_SpotlightDialog_button_noResults");
        await expect(noResultsOption).toBeVisible();
        await expect(noResultsOption).toHaveAttribute("aria-disabled", "true");
        await page.keyboard.press("Enter");
        await expect(dialog.locator(".mx_SpotlightDialog_filter")).toHaveCount(0);
    });
});
