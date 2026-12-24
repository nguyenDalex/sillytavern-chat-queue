# Changelog

## 1.15.0

- Queue plain text from [slash commands and Quick Replies](docs/usage.md#slash-commands) with `/chatqueue-send`. Add `swipes=2` for two extra choices.
- Use `/chatqueue-reply` to answer a saved user turn or continue a group. Use `/chatqueue-swipes` to add choices to a saved character reply.
- Check progress with `/chatqueue-status`, pause with `/chatqueue-pause` and start now with `/chatqueue-resume`.
- Keep server plugins 1.14.1 through 1.14.3 when updating the browser extension.

## 1.14.3

- Keep the numbered circle in the toolbar by default. When a theme hides it or runs out of space, the circle floats over the chat.
- Choose a position in **Options → Display**. Move the floating badge by touch, mouse or arrow keys. Each browser remembers its own choice.
- Open the queue above, below or beside the indicator, depending on the available space. Use `/chatqueue` to open it from the message box.
- Keep server plugin 1.14.1 or 1.14.2 when updating the browser extension.

## 1.14.2

- Keep the queue badge alongside the toolbar icons in Moonlit Echoes. On mobile, keep Queue and Send together and leave room for Input History.
- Keep the swipe picker above the draft in stacked layouts when space allows.
- Update just the browser extension if you already have server plugin 1.14.1.

## 1.14.1

- Click **Queue** in an empty group composer to continue from the last saved message. Only character replies are added.
- Open the arrow beside **Queue** to plan 1–10 replies with or without a draft. Pick a speaker order for this job or use the suggested order.
- Show a shortcut above the composer to turn off native Auto Mode. Let an active generation finish before queuing.

## 1.14.0

- Queue native group chats alongside character chats. List, Natural, Pooled and Manual groups can finish a turn with the browser closed.
- Show the current speaker and progress. Open the original group conversation from the queue or History.
- Pass earlier replies to later speakers, skip muted members and keep finished replies across retries.
- Verify the group, speaker list and saved chat before writing a turn. Preserve unsaved replies for review if the chat changes.

## 1.13.0

- Keep waiting chats on the server during connection outages. Check the model list and resume by default with the browser closed. Other connections can continue.
- Show connection controls and a warning after two minutes without data. Support one to three optional busy retries and respect available retry delays.
- Retry selected jobs on desktop and mobile. Separate save retries from generation, confirm uncertain requests and skip stale selections.
- Reject malformed or contradictory replies before saving. Include counts by failure category in diagnostics without exposing chat content.
- Refresh the documentation with high-resolution desktop and mobile screenshots.

## 1.12.2

- Accept ordinary text replies when an OpenAI-compatible server returns empty tool metadata, including `tool_calls: []` from KoboldCpp and some vLLM versions.
- Read text blocks and complete JSON replies from servers that ignore the streaming setting. Keep reasoning separate from the visible reply.
- Stop a job if a tool request arrives mid-reply. The queue leaves that partial reply out of the chat and moves on to the next job.
- Keep keyboard focus on Schedule when SillyTavern refocuses the composer immediately after Escape.

## 1.12.1

- Show both installed versions in the queue when they differ. Point users to the older component and skip model checks until the versions match.
- Guide server owners through Standard, Docker Compose and manual updates. Offer copyable commands for recognized manager installs and clear the warning after verification.

## 1.12.0

- Queue Chat Completion requests to saved private IPv4 addresses and single Docker service names. Check the destination for every request and block redirects on these connections.
- Explain invalid URLs, DNS failures, blocked addresses, redirects and proxy settings separately in Diagnostics.
- Keep the Schedule menu open and preserve keyboard navigation when SillyTavern refocuses the composer after loading a chat.

## 1.11.0

- Open the arrow beside Queue to choose extra swipes on desktop or mobile. The menu now shows the action for the last saved message in place of the separate wand action.
- Queue a character reply and up to nine extra swipes when your own saved message is last. The original message and unsent draft stay intact.
- Use the same keyboard and touch controls in dropdowns for installation, generation order, extra swipes and retention settings.

## 1.10.3

- Docker Compose now previews and backs up the configuration before enabling server plugins with confirmation. Standard Docker installs use the container’s Node.js runtime.
- Keep Docker rollback records and configuration backups in the mounted `config/.chat-queue-backups/` folder so they survive container replacement.
- Stop for review if other plugins would be activated, and explain manual setup for custom or read-only configurations.

## 1.10.2

- Clarify when Standard setup can enable server plugins automatically and show the exact setting for manual installations.
- Make enabling server plugins the first Docker Compose setup step. Show the configuration file and exact setting in the guide, installer preview and troubleshooting instructions.

## 1.10.1

- Choose Standard, Docker Compose or Manual in the setup guide. Manual setup shows where to copy the server files and links to the matching GitHub source ZIP.
- Use GitHub’s **Source code (zip)** for standalone installs. Existing Extension Manager installs already include the server files.
- Run Docker Compose setup through the running SillyTavern container so Extension Manager users can install the server plugin without installing Node.js on the host.

## 1.10.0

- Use shared dropdowns and action buttons across queue settings, diagnostics, swipe controls and setup.
- Combine General and Diagnostics under **Options**, add dropdown arrows and label the manual cleanup action **Clear data now**.
- Add optional **First replies first** with verified incremental saves and rotation between chats.
- Adjust waiting or running swipe counts and choose **Generate next** for a waiting chat.
- Pause the queue and use the arrow beside **Resume** to set, change or cancel a one-time start.
- Opt into two bounded retries for explicit connection refusals or busy responses.
- Show the estimated local finish time and account for rotation, scheduled starts and retry delays.

## 1.9.0

- Choose Standard or Docker Compose in the setup guide. Reopen the guide from the queue gear.
- Warn about BackgroundGen browser and server components independently. Detect duplicate ZIP and manager installs before copying files.
- Remove message text on save or cancellation. First startup also removes old previews and cancelled drafts. Copy wanted drafts before upgrading.
- Set a recovery window per account for future failures, interruptions and review items. Choose 1 hour, 24 hours (default), 7 days or until dismissed. Show the deadline and clean up expired items on the server.
- Add **History retention** per account. Keep the latest 20 entries by default, set an age limit or choose **No history**. Open chats can pick up verified replies and swipes without a History entry.
- Add a **Privacy overview** and show the exact diagnostics report before copying.
- Show estimated storage and counts for pending jobs, recovery items and history in the queue gear. Refresh totals every five seconds while the dialog is visible. Omit these figures from copied diagnostics.
- Add **Clear data** under the queue gear for account history, recovery items and timing samples. Pending work and saved chats stay intact.

## 1.8.0

- Preview all local installer operations. Type **yes** to apply changes or add `--dry-run` to inspect them without writing files. Unattended invocations without confirmation now cancel.
- Verify the matching background worker automatically while the setup window is open.
- Back up installer-managed components and support `--uninstall` and `--rollback` without removing chat or queue data.

## 1.7.0

- Install the browser extension from the repository URL in SillyTavern’s extension manager. The setup guide opens after installation and can be reopened from the offline queue.
- Copy one command for a standard Linux installation. It installs the server plugin and backs up the configuration before enabling server plugins. Restart SillyTavern and choose **Verify setup**.
- Keep native Enter behavior until the queue connects for the first time. Keep ZIP installs and manual Docker setup available.

## 1.6.3

- Show a blue dot only for unread replies. The info icon beside **Clear history** explains where replies are saved and what clearing removes.

## 1.6.2

- Show unread dots and saved checkmarks on avatars. Open a chat to mark its reply read or choose **Mark all read** in History.
- Highlight Dismiss in red on hover, keyboard focus and touch.

## 1.6.1

- Show saved and unread results as compact icons alongside the dismiss button. Move the Clear history explanation into a tooltip that works with touch and keyboard input.
- Move extra swipes for an existing response to the wand menu. Keep the Queue arrow for new messages.
- Show when the queue is paused and whether the current chat already has a pending message or swipe batch.

## 1.6.0

- Install both components with a single command for native SillyTavern or Docker mounts.
- Check the installation and model list from the queue gear, including when the worker is unavailable. Copy a report containing versions and predefined results.
- Show the first response once in recovery, followed by just the extra swipes.
- Add screenshots, a demo and browser regression tests covering mobile input and background processing after Chromium exits.

## 1.5.0

- Use the arrow on Queue to select extra swipes. The button shows the number of alternatives and keeps your previous total.

## 1.4.1

- Renamed the extension and server plugin to SillyTavern Chat Queue. Existing installations keep their folders, settings and queue history.

## 1.4.0

- Choose 1–10 total reply choices when queueing a new message, with a remembered composer selector.
- Generate the first reply and its alternatives as one recoverable queue item and save them as native swipes.

## 1.3.0

- Queue 1–10 new native swipes on a saved character reply and keep the current selection.
- Pause between choices, stop and keep completed swipes, or retry unfinished work after a failure.
- Show estimated time to completion for queued items and the whole queue using per-account model timings.

## 1.2.1

- Separated SQLite persistence from scheduling, model generation and verified chat saves.
- Split the queue interface into smaller modules and isolated temporary prompt cleanup.
- Fixed retries at the unresolved-item limit. A retry now reuses its existing slot.
- Added regression tests and documented installation, privacy and recovery for the public source distribution.

## 1.2.0

- Added editing of waiting messages, touch and mouse reordering, and unread indicators shared across devices.
- Protected edited items with a renewable hold and rejected stale queue order changes.
