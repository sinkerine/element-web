/*
Copyright 2026 sinkerine

SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE in the repository root for full details.
*/

import { expect, it, onTestFinished } from "vitest";

import threadPanelStyles from "../../../res/css/views/right_panel/_ThreadPanel.pcss?raw";
import threadsStyles from "../../../res/css/structures/_RoomThreadsLayoutPane.pcss?raw";
import messageComposerStyles from "../../../res/css/views/rooms/_MessageComposer.pcss?raw";
import composerStyles from "../../../res/css/views/rooms/_SendMessageComposer.pcss?raw";
import wysiwygStyles from "../../../res/css/views/rooms/wysiwyg_composer/_SendWysiwygComposer.pcss?raw";

const classicComposerClasses = ["mx_SendMessageComposer", "mx_BasicMessageComposer", "mx_BasicMessageComposer_input"];
const richTextComposerClasses = [
    "mx_SendWysiwygComposer",
    "mx_WysiwygComposer_Editor",
    "mx_WysiwygComposer_Editor_container",
    "mx_WysiwygComposer_Editor_content",
];

function renderOverflowingComposer(classes: string[]): { container: HTMLElement; editor: HTMLElement } {
    const container = document.createElement("div");
    let editor = container;
    for (const className of classes) {
        const element = document.createElement("div");
        element.className = className;
        editor.append(element);
        editor = element;
    }
    editor.contentEditable = "true";
    editor.innerHTML = "<div>composer text</div>".repeat(32);

    const styles = document.createElement("style");
    // Match the component index order so the normal composer can override a selector of equal specificity.
    styles.textContent = `${threadsStyles}\n${composerStyles}\n${wysiwygStyles}`;
    document.head.append(styles);
    document.body.append(container);
    onTestFinished(() => {
        container.remove();
        styles.remove();
    });
    return { container, editor };
}

it("keeps the normal classic composer's 140px content cap and 146px rendered height", () => {
    const { editor } = renderOverflowingComposer(classicComposerClasses);
    expect(getComputedStyle(editor).maxHeight).toBe("140px");
    expect(editor.getBoundingClientRect().height).toBe(146);
});

it.each([
    { composer: "classic", classes: classicComposerClasses },
    { composer: "rich-text", classes: richTextComposerClasses },
])("caps the rendered $composer Threads composer at 45vh and scrolls the contents", ({ classes }) => {
    const { container, editor } = renderOverflowingComposer(classes);
    container.classList.add("mx_RoomThreadsLayout_newComposer");
    const cap = document.createElement("div");
    cap.style.height = "45vh";
    document.body.append(cap);
    onTestFinished(() => cap.remove());

    expect(editor.scrollHeight).toBeGreaterThan(editor.clientHeight);
    expect(editor.getBoundingClientRect().height).toBeCloseTo(cap.getBoundingClientRect().height, 1);
});

it.each([
    { pane: "new thread", className: "mx_RoomThreadsLayout_newComposer", composerClass: "mx_MessageComposer" },
    {
        pane: "selected thread",
        className: "mx_ThreadView mx_ThreadPanel",
        composerClass: "mx_MessageComposer mx_MessageComposer--compact",
    },
])(
    "keeps the $pane editor visible and its actions inside a narrow room split",
    ({ pane, className, composerClass }) => {
        const { container, editor } = renderOverflowingComposer(classicComposerClasses);
        const composer = container.firstElementChild!;
        const split = document.createElement("div");
        split.className = "mx_MainSplit_threadsLayout";
        split.style.width = "150px";
        split.style.setProperty("--cpd-space-2x", "8px");
        const narrow = document.createElement("div");
        narrow.dataset.narrow = "true";
        const paneBody = document.createElement("div");
        paneBody.className = className;
        paneBody.innerHTML = `
        <div class="${composerClass} mx_MessageComposer_e2eStatus">
            <div class="mx_MessageComposer_wrapper">
                <div class="mx_MessageComposer_row">
                    <div class="mx_MessageComposer_e2eIconWrapper"></div>
                    <div class="mx_MessageComposer_actions">
                        ${'<button type="button" style="flex: none; width: 28px">•</button>'.repeat(3)}
                    </div>
                </div>
            </div>
        </div>`;
        const main = document.createElement("main");
        // The new-thread stage supplies the gutter; the selected ThreadView takes the full width.
        main.style.paddingInline = pane === "new thread" ? "16px" : "0";
        main.append(paneBody);
        narrow.append(main);
        split.append(narrow);
        const row = split.querySelector(".mx_MessageComposer_row")!;
        const actions = split.querySelector(".mx_MessageComposer_actions")!;
        row.insertBefore(composer, actions);
        const styles = document.createElement("style");
        styles.textContent = `${threadPanelStyles}\n${messageComposerStyles}`;
        document.head.append(styles);
        document.body.append(split);
        onTestFinished(() => {
            split.remove();
            styles.remove();
        });

        const editorBox = editor.getBoundingClientRect();
        expect(editorBox.width).toBeGreaterThan(0);
        expect(editorBox.height).toBeGreaterThan(0);
        expect(actions.getBoundingClientRect().top).toBeGreaterThanOrEqual(editorBox.bottom);
        expect(actions.getBoundingClientRect().right).toBeLessThanOrEqual(split.getBoundingClientRect().right);

        // The same composer stays inline once there is room for both Threads panes.
        split.style.width = "800px";
        narrow.dataset.narrow = "false";
        expect(getComputedStyle(row).flexDirection).toBe("row");
        expect(editor.getBoundingClientRect().right).toBeLessThanOrEqual(actions.getBoundingClientRect().left);
    },
);
