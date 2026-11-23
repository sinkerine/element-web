# Composer Features

## Auto Complete

- Hitting tab tries to auto-complete the word before the caret as a room member
    - If no matching name is found, a visual bell is shown
- @ + a letter opens auto complete for members starting with the given letter
    - When inserting a user pill at the start in the composer, a colon and space is appended to the pill
    - When inserting a user pill anywhere else in composer, only a space is appended to the pill
- # + a letter opens auto complete for rooms starting with the given letter
- : open auto complete for emoji
- Pressing arrow-up/arrow-down while the autocomplete is open navigates between auto complete options
- Pressing tab while the autocomplete is open goes to the next autocomplete option,
  wrapping around at the end after reverting to the typed text first.

## Formatting

- When selecting text, a formatting bar appears above the selection.
- The formatting bar allows to format the selected test as:
  bold, italic, strikethrough, a block quote, and a code block (inline if no linebreak is selected).
- Formatting is applied as markdown syntax.
- Hitting ctrl/cmd+B also marks the selected text as bold
- Hitting ctrl/cmd+I also marks the selected text as italic
- Hitting ctrl/cmd+> also marks the selected text as a blockquote

## Attachments and captions

Use the attachment button, paste files, or drag any mix of images, videos, audio and other files onto the timeline or
**Message composer** to open one media dialog. It shows image, video and audio previews, file rows, filenames and sizes,
per-item remove buttons, and a shared **Caption** field.
The caption starts with the composer draft, including Markdown and member mentions, and receives focus at the end.
Use **Add** or drop more files of any type onto the dialog to append them. Oversized additions are skipped with an
inline explanation. Removing the last item closes the dialog.

Press Enter or choose **Send** to send. Shift+Enter adds a caption line break. A nonempty caption clears the composer
draft; a failed upload restores it when the composer is still empty. An empty caption preserves the draft.
**Cancel**, Escape, or clicking outside closes the dialog without sending and keeps the draft.

With two or more files of any type, **Group items** is checked by default and sends one gallery with a shared caption.
Uncheck it to send separate messages in selection order, with the caption on the last file. Galleries support up to
60 items; remove items or uncheck **Group items** to send a larger selection. One remaining item sends a standard attachment.

Recipients see images and videos in the gallery grid, with audio and other files below in a **Files** list. Each row
shows its name, size and **Download** control, which saves the original file. Audio names open the viewer's audio
player. Hiding media hides only the image/video grid; file rows stay available for download.

Click an image in a gallery to open the image viewer. Use **Previous**, **Next**, or the Left/Right arrow keys to move
between items; the counter shows your position. Press Escape to close the viewer.

Use **Edit** on an attachment message to add, change, or remove its caption. Formatting and member mentions are
supported just as they are in the message composer. Saving an empty caption keeps the attachment or all gallery items,
and the message continues to show its edited marker.

Captioned attachments also work in replies, threads, and encrypted rooms. A reply keeps the quoted message above the
attachment; a thread attachment stays in its thread. In an encrypted room, the caption and every gallery attachment are
encrypted.

The media upload E2E journey runs only when this feature is first added, including initial repairs. Future pushes and
deployments do not rerun it. Existing unit tests must still run.

## Misc

- When hitting the arrow-up button while having the caret at the start in the composer,
  the last message sent by the syncing user is edited.
- Clicking a display name on an event in the timeline inserts a user pill into the composer
- Emoticons (like :-), >:-), :-/, ...) are replaced by emojis while typing if the relevant setting is enabled
- Typing in the composer sends typing notifications in the room
- Pressing ctrl/mod+z and ctrl/mod+y undoes/redoes modifications
- Pressing shift+enter inserts a line break
- Pressing enter sends the message.
- Choosing "Quote" in the context menu of an event inserts a quote of the event body in the composer.
- Choosing "Reply" in the context menu of an event shows a preview above the composer to reply to.
- Pressing alt+arrow up/arrow down navigates in previously sent messages, putting them in the composer.

## Bot commands

Bot command discovery is always enabled. Joined bots can advertise commands using the unstable MSC4391 state event
`org.matrix.msc4391.command_description`. The bot needs permission to send this state event in the room; room
administrators may need to adjust the room's power levels. Empty or invalid descriptions are ignored.

Element's enabled built-in commands take precedence over bot commands with the same name. Use `/name@bot` to
address a specific bot, for example `/help@hermes`. If bots share a localpart, use the full qualifier, for example
`/help@hermes:example.org`. Commands offered by multiple bots also require qualification.

Messages use the bot's published command name without the qualifier, mention that bot, and include the unstable
`org.matrix.msc4391.command` block when the arguments can be mapped to its published schema. Otherwise the bot can
parse the plain-text message body.
