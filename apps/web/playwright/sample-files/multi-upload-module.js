/*
Copyright 2026 sinkerine

SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE files in the repository root for full details.
*/

// Note: eslint-plugin-jsdoc doesn't like import types as parameters, so we
// get around it with @typedef
/**
 * @typedef {import("@element-hq/element-web-module-api").Api} Api
 */

export default class CustomComponentModule {
    static moduleApiVersion = "^*";
    /**
     * Basic module for testing.
     * @param {Api} api API object
     */
    constructor(api) {
        this.api = api;
    }
    async load() {
        this.api.composer.addFileUploadOption({
            type: "org.example.uploader",
            label: "Example multi uploader",
            onSelected: (_roomId, view) => {
                this.api.composer.openFileUploadConfirmation(
                    [
                        new File(["test"], "testfile.txt", { type: "text/plain" }),
                        new File(["# notes\n"], "notes.md", { type: "text/markdown" }),
                    ],
                    view,
                );
            },
        });
    }
}
