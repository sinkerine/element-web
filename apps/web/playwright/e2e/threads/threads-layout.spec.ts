/*
Copyright 2026 sinkerine

SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE in the repository root for full details.
*/

import { type Locator } from "@playwright/test";
import { closeReleaseAnnouncementIfExists, rejectToastIfExists } from "@element-hq/element-web-playwright-common";

import { SettingLevel } from "../../../src/settings/SettingLevel";

import { test, expect } from "../../element-web-test";
import { getSampleFilePath } from "../../sample-files";

const sectionsAnnouncement = "Introducing Sections";

function editorScrollsAtCap(editor: Locator, viewportHeight: number): Promise<boolean> {
    return editor.evaluate((node, cap) => {
        const height = node.getBoundingClientRect().height;
        return Math.abs(height - cap) < 2 && node.scrollHeight > node.clientHeight;
    }, viewportHeight * 0.45);
}

test.use({
    displayName: "Tom",
    config: { force_verification: false, show_labs_settings: true, features: { feature_release_announcement: false } },
    botCreateOpts: { displayName: "Alice", autoAcceptInvites: true },
});

// Let the room list collapse and expand with the viewport instead of pinning its screenshot width.
const responsiveTest = test.extend({ lockLeftPanelWidth: false });

responsiveTest("uses a room-local Threads layout with live thread activity", async ({ page, app, bot }) => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width: 1280, height: 800 });
    const roomId = await app.client.createRoom({ name: "Room A" });
    await app.client.inviteUser(roomId, bot.credentials!.userId);
    await bot.joinRoom(roomId);
    const roomBId = await app.client.createRoom({ name: "Room B" });
    await app.viewRoomByName("Room A");
    await closeReleaseAnnouncementIfExists(page, sectionsAnnouncement);

    const modes = page.getByRole("group", { name: "Room layout" });
    const threads = modes.getByRole("button", { name: "Threads", exact: true });
    const timeline = modes.getByRole("button", { name: "Timeline", exact: true });
    const threadPanel = page
        .getByRole("banner")
        .getByRole("button", { name: "Threads", exact: true })
        .and(page.locator("button:not([aria-pressed])"));
    const list = page.getByRole("region", { name: "Room threads" });
    const rows = list.getByRole("listitem");
    const newThread = list.getByRole("button", { name: "New thread" });
    const composer = page.getByRole("textbox", { name: "Start a new thread…" });
    const reply = page.getByRole("main").getByRole("textbox", { name: "Send an unencrypted message…" });
    const send = async (input: typeof composer, body: string) => {
        const sent = page.waitForResponse((response) => {
            const request = response.request();
            return (
                request.method() === "PUT" &&
                request.url().includes("/send/m.room.message/") &&
                request.postDataJSON()?.body === body &&
                response.ok()
            );
        });
        await input.fill(body);
        await input.press("Enter");
        const response = await sent;
        const { event_id: eventId } = (await response.json()) as { event_id: string };
        return { eventId, content: response.request().postDataJSON() };
    };

    await expect(threads).toHaveAttribute("aria-pressed", "true");
    await expect(threadPanel).toHaveCount(0);
    await expect(newThread).toBeVisible();
    await expect(list.getByText("No threads yet")).toBeVisible();
    const hint = page.getByText("Start the first thread in this room.");
    await expect(hint).toBeVisible();
    const railBox = (await list.boundingBox())!;
    const buttonBox = (await newThread.boundingBox())!;
    const editorBox = (await composer.boundingBox())!;
    const hintBox = (await hint.boundingBox())!;
    expect(buttonBox.width).toBeGreaterThan(railBox.width * 0.9);
    expect(buttonBox.y + buttonBox.height).toBeLessThan((await list.getByRole("status").boundingBox())!.y);
    expect(railBox.x + railBox.width).toBeLessThanOrEqual(editorBox.x);
    expect(hintBox.y + hintBox.height).toBeLessThanOrEqual(editorBox.y);
    const height = (await composer.boundingBox())!.height;
    const lineHeight = await composer.evaluate((node) => parseFloat(getComputedStyle(node).lineHeight));
    expect(height).toBeGreaterThanOrEqual(Math.max(110, 6 * lineHeight));
    for (let line = 0; line < 8; line++) {
        await composer.press("a");
        await composer.press("Shift+Enter");
    }
    await expect.poll(async () => (await composer.boundingBox())!.height).toBeGreaterThan(height);
    for (let line = 0; line < 24; line++) {
        await composer.press("a");
        await composer.press("Shift+Enter");
    }
    await expect.poll(() => editorScrollsAtCap(composer, page.viewportSize()!.height)).toBe(true);
    const root = await send(composer, "Thread One root");
    expect(root.content).not.toHaveProperty("m.relates_to");
    await expect(rows.first()).toContainText("Thread One root");
    const firstReply = await send(reply, "First reply");
    expect(firstReply.content["m.relates_to"]).toMatchObject({ rel_type: "m.thread", event_id: root.eventId });
    await expect(rows.first()).toContainText("1 reply");
    await expect(rows.first()).toContainText("First reply");

    // A toast can defer the announcement until after room setup.
    await closeReleaseAnnouncementIfExists(page, sectionsAnnouncement);
    await newThread.click();
    const secondRoot = await send(composer, "Thread Two root");
    await expect(rows.first()).toContainText("Thread Two root");
    await send(reply, "Reply on two");
    await bot.sendMessage(roomId, "Alice reply on one", root.eventId);
    await expect(rows.first()).toContainText("Alice reply on one");
    const first = rows.first().getByRole("button");
    await expect(first).toHaveAttribute("data-unread", "true");
    await first.click();
    await expect(first).toHaveAttribute("aria-current", "true");
    await expect(first).toHaveAttribute("data-unread", "false");
    await send(reply, "Tom follow-up");
    await expect(page.getByRole("button", { name: /^(Expand|Collapse) thread$/ })).toHaveCount(0);

    await timeline.click();
    await expect(page.getByTestId("timeline")).toContainText("Thread One root");
    await expect(page.getByTestId("timeline")).toContainText("Thread Two root");
    await expect(page.getByRole("textbox", { name: "Send an unencrypted message…" })).toBeVisible();
    const roomTimeline = page.getByTestId("timeline");
    for (const [rootText, latest] of [
        ["Thread One root", "Tom follow-up"],
        ["Thread Two root", "Reply on two"],
    ]) {
        const tile = roomTimeline.getByTestId("event-tile").filter({
            has: page.getByTestId("event-tile-slot-body").getByText(rootText, { exact: true }),
        });
        await expect(tile.getByTestId("thread-summary")).toContainText(latest);
    }
    expect(secondRoot.content).not.toHaveProperty("m.relates_to");
    await threadPanel.click();
    const rightPanel = page.getByTestId("right-panel");
    await rightPanel.getByTestId("event-tile-slot-body").getByText("Thread One root", { exact: true }).click();
    await expect(rightPanel.getByText("Tom follow-up", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: /^(Expand|Collapse) thread$/ })).toHaveCount(0);
    await page.reload();
    await expect(timeline).toHaveAttribute("aria-pressed", "true");
    await app.viewRoomByName("Room B");
    await expect(threads).toHaveAttribute("aria-pressed", "true");
    // Start the first thread in Room B with an attachment, without a text-send callback.
    const [chooser] = await Promise.all([
        page.waitForEvent("filechooser"),
        page.getByRole("main").getByRole("button", { name: "Attachment", exact: true }).click(),
    ]);
    await chooser.setFiles(getSampleFilePath("riot.png"));
    const upload = page.getByRole("dialog", { name: "Send an image" });
    await upload.getByRole("button", { name: "Send", exact: true }).click();
    await expect(rows.first().getByRole("button")).toHaveAttribute("aria-current", "true");
    await expect(rows.first()).toContainText("riot.png");
    await expect(reply).toBeVisible();
    await app.viewRoomByName("Room A");
    await threads.click();
    await page.reload();
    await expect(threads).toHaveAttribute("aria-pressed", "true");

    await page.setViewportSize({ width: 600, height: 800 });
    const back = page.getByRole("button", { name: "Back to threads" });
    await expect(list).toHaveCount(0);
    // The last reload can bring back the verification prompt over the narrow Back button.
    await rejectToastIfExists(page, "Verify this device");
    await back.click();
    await expect(composer).toHaveCount(0);
    await newThread.click();
    await expect(list).toHaveCount(0);
    await expect(composer).toBeVisible();
    await back.click();
    await list.getByRole("button", { name: /Thread One root/ }).click();
    await expect(list).toHaveCount(0);
    await page.setViewportSize({ width: 1280, height: 800 });
    // Auto-expansion is delayed until the resizable panels have settled.
    await expect(page.getByTestId("left-panel")).not.toHaveAttribute("inert");
    await expect(list.getByRole("button", { name: /Thread One root/ })).toHaveAttribute("aria-current", "true");
    await expect(reply).toBeVisible();

    await app.viewRoomByName("Room B");
    await timeline.click();
    await app.viewRoomByName("Room A");
    await expect(threads).toHaveAttribute("aria-pressed", "true");
    await expect(threadPanel).toHaveCount(0);
    const settings = async (enabled: boolean): Promise<void> => {
        await page.getByRole("button", { name: "User menu" }).click();
        await page.getByRole("menuitem", { name: "All settings" }).click();
        const dialog = page.getByRole("dialog");
        await dialog.getByRole("tab", { name: "Labs" }).click();
        const toggle = dialog.getByRole("switch", { name: "Threads layout" });
        await expect(toggle).toBeChecked({ checked: !enabled });
        await toggle.setChecked(enabled);
        await dialog.getByRole("button", { name: "Close dialog", exact: true }).click();
    };
    await settings(false);
    const saved = await page.evaluate(
        (ids) => ids.map((id) => localStorage.getItem(`mx_setting_RoomView.mode_${id}`)),
        [roomId, roomBId],
    );
    expect(saved).toEqual(['{"value":"threads"}', '{"value":"timeline"}']);
    await expect(modes).toHaveCount(0);
    await expect(page.getByTestId("timeline")).toBeVisible();
    await expect(threadPanel).toBeVisible();
    await app.viewRoomByName("Room B");
    await expect(modes).toHaveCount(0);
    await expect(page.getByTestId("timeline")).toBeVisible();
    await expect(threadPanel).toBeVisible();
    await app.viewRoomByName("Room A");
    await settings(true);
    await expect(threads).toHaveAttribute("aria-pressed", "true");
    await app.viewRoomByName("Room B");
    await expect(timeline).toHaveAttribute("aria-pressed", "true");
});

test("caps the rich text new-thread composer at 45vh", async ({ page, app, user }) => {
    // The user fixture opens the app and waits for the client before createRoom.
    void user;
    await page.setViewportSize({ width: 1280, height: 800 });
    await app.client.createRoom({ name: "Rich text threads" });
    await app.settings.setValue("feature_wysiwyg_composer", null, SettingLevel.DEVICE, true);
    await app.viewRoomByName("Rich text threads");
    await closeReleaseAnnouncementIfExists(page, sectionsAnnouncement);
    const editor = page.getByRole("main").getByRole("textbox", { name: "Message composer" });
    await expect(editor).toBeEditable();
    const emptyHeight = (await editor.boundingBox())!.height;
    const lineHeight = await editor.evaluate((node) => parseFloat(getComputedStyle(node).lineHeight));
    expect(emptyHeight).toBeGreaterThanOrEqual(Math.max(110, 6 * lineHeight));
    for (let line = 0; line < 32; line++) {
        await editor.press("a");
        await editor.press("Shift+Enter");
    }
    await expect.poll(() => editorScrollsAtCap(editor, page.viewportSize()!.height)).toBe(true);
});
