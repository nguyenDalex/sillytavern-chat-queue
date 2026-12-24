# Using SillyTavern Chat Queue

[Install](install.md) · [Connect a model](#model-connections) · [Commands](#slash-commands) · [Groups](#group-chats) · [Swipes](#adding-swipes) · [Schedule](#schedule) · [Troubleshooting](#queue-diagnostics) · [Recovery](#recovery) · [Privacy](#storage-and-access)

## Use the queue

1. Open a saved character or group chat and select a [supported model](#model-connections).
2. Type a message. Press **Enter** or choose **Queue**. Use **Shift+Enter** for a new line or **Send** for an immediate reply.
3. Wait for **Queued** or **Generating** above the message box. You can switch chats or quit the browser. Keep the host awake and SillyTavern and the model running.
4. Open the **numbered circle** to check progress. Select a row to open its chat. Save or clear any unsent draft before switching.

The number counts waiting, generating and saving jobs. A moving ring means work is in progress. A blue dot means you have [unread replies](#reading-replies). An orange dot means a job needs attention.

You can queue one job per chat, including separate chats with the same character. Each account supports 20 active jobs and 40 unresolved jobs, including recovery items. Retrying reuses the same slot.

[Desktop queue](queue.png) · [Mobile queue](mobile.png) · [Paused queue](paused.png)

## Queue indicator

Open the queue and select **Options → Display → [Queue indicator position](indicator.png)**. Changes apply immediately in this browser. You can use different positions on your phone and desktop.

| Position | Behavior |
| --- | --- |
| **Automatic** (default) | Keep the numbered circle in the top toolbar. Float it over the chat when the toolbar is hidden or the circle would be clipped. |
| **Top toolbar** | Hide and reveal the circle with the theme’s toolbar. If the circle falls outside a visible toolbar, it floats instead. |
| **Chat Top Info Bar** | Place the circle beside the chat title in the optional [Chat Top Bar extension](https://github.com/SillyTavern/Extension-TopInfoBar). If the bar is unavailable, the indicator follows Automatic until the bar returns. |
| [**Floating badge**](floating.png) | Drag the circle or focus it and use the arrow keys. Choose **Reset floating position** to restore the starting location. |
| [**Above message box**](above-message.png) | Show the count, queue status and available time estimate above the native editor. Tap the strip to open the queue. |

The [queue menu](floating-open.png) opens above, below or beside the indicator, depending on the space available. Themes that replace SillyTavern’s editor can hide the **Queue** and swipe buttons.

## Slash commands

Type `/chatqueue` to see [command suggestions](commands.png). Run a command with SillyTavern’s **Send** button (the paper plane) or a Quick Reply. **Queue** leaves slash commands in the message box. Once you see **Queued** or **Generating**, you can close every tab.

| Command | Result |
| --- | --- |
| `/chatqueue` | Open the queue, even if your theme hides the circle. |
| `/chatqueue-send What can we see tonight?` | Queue a message in the current character or group chat. |
| `/chatqueue-send swipes=2 What can we see tonight?` | Queue one reply and two extra swipes in a character chat. |
| `/chatqueue-reply` | Answer the last saved user message once, or continue a group without adding a user message. |
| `/chatqueue-swipes 3` | Add three swipes to the last saved character reply. Accepts 1–10. |
| `/chatqueue-pause` | Pause after the current generation. You can keep adding jobs. A scheduled start stays in place. |
| `/chatqueue-resume` | Resume now and clear any scheduled start. |
| `/chatqueue-status` | [Show progress](command-status.png) and return JSON with `paused`, `waiting`, `active`, `needsReview` and `unread`. |

In character chats, `/chatqueue-send` and `/chatqueue-reply` accept `swipes=0` through `swipes=9`. Both default to zero extra swipes and leave the picker unchanged. Groups use their normal [speaker rules](#group-chats). Complete any speaker or Auto Mode prompt before closing the browser.

| [Send a command](command-send.png) | [Browse the saved choices](command-result.png) |
| --- | --- |
| ![The mobile message box contains /chatqueue-send with swipes=2.](command-send.png) | ![The original chat shows the question and the first of three saved swipes.](command-result.png) |

To add two more choices to this reply, send `/chatqueue-swipes 2`. The counter changes from **1/3** to [**1/5**](command-more.png). The selected swipe stays the same.

### Quick Replies and STscript

Pass plain text into the queue from a script. For example, save this as a Quick Reply with automatic input injection off.

```text
/pass What can we see tonight? | /chatqueue-send swipes=2
```

SillyTavern runs the [script](https://docs.sillytavern.app/usage/st-script/) in the browser. The command finishes when the queue accepts the message. It does not wait for the model’s reply. Resolve macros before passing text into the queue. A rejected request stops the script. To cancel an accepted job, use the queue list.

To review the text first, use `/pass What can we see tonight? | /setinput` in an empty message box, then select **Queue**. Keep the chat open for commands such as `/gen` and [model tool calls](#compatibility). Chat Queue never runs arbitrary scripts on the server.

Use `/help slash` to check the commands available in your browser. Chat Queue skips names already registered by other extensions.

## Message controls

### Group chats

Update both components to 1.14.1 or later. If native **Auto Mode** is on, use the [shortcut above the message box](group-auto.png) to switch it off. Let any current generation finish.

| Action | Result |
| --- | --- |
| Leave the message box empty and click **Queue** | Continue from the last saved text with one character reply. Manual groups ask you to choose a speaker. Empty Enter does nothing. |
| Type a message and press **Enter** or click **Queue** | Send the message once and use the group's usual reply strategy. |
| Open the arrow beside **Queue**, with or without a draft | [Plan 1–10 replies](group-options.png). Accept the suggested order or tap speakers in the order you want. Review the preview and confirm. |

**Total replies** counts individual character messages. With four replies and two speakers selected, the order is Rowan → Piper → Rowan → Piper. Tap a selected name to remove it. Your choices apply to this job only. Muted members cannot reply.

With a typed message, List uses all enabled members in order, Natural uses mentions and talkativeness, Pooled picks one member and Manual opens the speaker picker. For a continuation, List advances from the previous speaker, Natural considers the last message and Pooled favors members who have yet to speak. Manual requires a selection.

The queue fixes the speaker order when you confirm. The server passes each reply to later speakers and leaves out private reasoning. Allow enough context for the conversation to grow. World Info and other prompt settings stay as captured.

One job uses one queue slot. Once it shows **Queued** or **Generating**, you can close the browser. Select the row to reopen the group. The server saves the replies together. **Pause** takes effect between speakers. **Stop** keeps finished replies. Retry resumes at the failed speaker. If the chat or group changes, review the job before retrying.

Cancel and queue again to change a pending plan. Editing a queued message and generating extra swipes are available in one-to-one chats only.

[Four-reply queue](group-progress.png) · [Group and character jobs](group.png) · [Manual speaker selection on mobile](group-manual.png)

### Adding swipes

In a one-to-one chat, open the arrow beside **Queue** and choose a count. Selecting a number alone never starts generation. The browser remembers your choice.

| What you want | Action | Result |
| --- | --- | --- |
| [Send a new message](extra.png) | Choose 0–9 extras, then **Queue** or **Enter**. | **Queue +3** gives one reply and three alternatives. |
| [Answer your last saved message](last-user.png) | Choose 0–9 extras, then **Queue reply to last message**. | Adds one character reply without repeating your message. |
| [Add alternatives to a saved reply](last-reply.png) | Choose 1–9, then **Add swipes to last reply**. | Adds choices without changing the selected swipe. A greeting alone is ineligible. |

Both saved-message actions preserve your draft. If your own message is last and the composer is empty, you can also click **Queue**. Enter alone does nothing in an empty composer.

Each batch uses one queue slot and the same captured context. For added swipes, SillyTavern excludes the last assistant reply from the prompt. The worker varies a fixed seed by choice, but a model can still return identical text.

Use SillyTavern’s arrows to browse saved choices. [See the mobile menu](swipe-mobile.png).

### Editing and reordering

| Control | Effect |
| --- | --- |
| Pencil | Edit a waiting message. Choose **Save changes** or press Ctrl+Enter or Cmd+Enter. **Cancel** keeps the original. |
| Six-dot grip or arrows | Move a waiting job. If the order changes while dragging, check the list and try again. |
| **Generate next** | Move a job ahead of the next generation, including remaining swipes. The current generation finishes first. |
| [Adjust swipes](adjust.png) | Set 0–9 extras for a new reply or 1–10 for an existing reply. Include finished choices and the current or next generation. |
| **Stop** | Discard the in-progress response and keep finished choices. Cancelling an unstarted job discards its draft. |

**While editing**, earlier jobs can finish. Closing the editor without saving leaves the original message queued. If you close the browser, the hold expires within 90 seconds of its last renewal. A server restart also releases it.

Edits replace only the identifiable user text. They preserve the original model, settings and context. Cancel and requeue to expand macros, change models or rebuild the prompt.

### Queue options

Choose **Options → General**, select a [generation order](queue-options.png) and choose **Save options**. Changes apply to batches that have yet to start.

- **Complete each chat** (default) generates all choices for one chat and saves them together.
- **First replies first** saves each choice immediately, then rotates through chats. For two chats with two extra swipes each, the order is A, B, A, B, A, B. New messages take priority over remaining swipes unless you reorder them.

Stop remaining swipes before continuing a conversation. Changing the chat or selected swipe can prevent the next save.

### Schedule

1. Choose **Pause**. The current generation finishes. You can keep adding chats while paused.
2. Use the arrow beside **Resume** to [schedule a start](schedule.png). Choose **In 30 minutes**, **In 1 hour**, **Next 11 PM** or **Custom date and time**. For a custom start, enter your local date and time and select **Schedule**.
3. Check the start time in the queue header. Use the arrow to reschedule or **Cancel schedule and stay paused**. **Resume** clears the schedule and starts waiting jobs immediately.

The schedule runs once, even with the browser closed. After a SillyTavern restart, reopen it once to reconnect. If the start time has passed, eligible jobs can then run.

### Time estimates

The queue shows the estimated finish time on your local clock. Estimates include scheduled waits, retries and swipe order. The worker uses the median of up to 12 recent successful generations per account and model. It can use existing history until it records a new sample.

**Learning model speed** means there are no samples yet. **Taking longer than usual** means the current call exceeded its estimate. Holds and unscheduled pauses can suspend estimates.

### Reading replies

A blue dot on an avatar marks an unread reply already saved in the original chat. Opening the menu leaves the dot in place. Open the chat to clear it.

- **Mark all read** clears current unread markers across your devices. Later replies remain unread.
- **×** dismisses one history entry. **Clear history** removes all completed and cancelled entries. Both preserve saved chats and pending work.
- **Queue complete** appears when the queue is running, no jobs remain active or need attention, and History contains a saved reply.

[History](history.png) · [Clear history tooltip](mobile-info.png)

### Keyboard and mobile

**Queue with Enter** is on by default for eligible text chats. Turn it off at the bottom of the queue to restore SillyTavern’s Enter setting on this browser. Commands, attachments and modified shortcuts still go to SillyTavern. A second attempt in a busy chat keeps the draft.

On a phone, use the same SillyTavern server. The phone’s localhost points to the phone itself. On narrow screens, tap the stack icon to queue. If Return sends the message and you need multiple lines, turn off **Queue with Enter**.

In a [dropdown](select-open.png), use Enter or Space to open and select. Navigate with the arrows, Home, End or the first letters of an option. Escape closes the list and Tab moves on without changing the selection. On mobile, [tap and scroll](select-mobile.png).

## Finishing setup

Open the **!** circle to [finish installation](install.md). Leave the guide open during restart. It checks the worker every four seconds without sending a prompt. Choose **Verify setup** to check immediately. Closing the guide stops these checks. Reopen it from **Options → Diagnostics → Setup guide**.

### Installation conflicts

- **BackgroundGen** can still run on the server after you disable the browser extension. Finish its jobs, disable it in **Manage extensions**, then ask the server owner to move `SillyTavern-BackgroundGen-Server` outside `plugins/` and restart. Renaming the folder in place is insufficient.
- **Duplicate copies** can result from mixing a ZIP and Extension Manager. Keep one browser copy per account. Follow the [migration instructions](install.md#update-by-installation-method) to switch methods.

Run diagnostics again after restarting. Checks cover known paths and BackgroundGen. Review custom folders and other generation plugins manually. Chat Queue never disables them for you.

## Model connections

In **API Connections**, select **Chat Completion → Custom (OpenAI-compatible)**. Enter the base URL reachable from the SillyTavern server. SillyTavern appends `/chat/completions`. These examples use [KoboldCpp](https://github.com/LostRuins/koboldcpp#apis-and-integrations).

| Model location | Example base URL |
| --- | --- |
| Same computer as native SillyTavern | `http://127.0.0.1:5001/v1` or `http://localhost:5001/v1` |
| Docker host with host alias configured | `http://host.docker.internal:5001/v1` |
| Trusted LAN | `http://192.168.1.50:5001/v1` |
| Shared Docker network | `http://koboldcpp:5001/v1` |

Select the model, connect and let SillyTavern save the settings. Choose **Options → Diagnostics → Run checks**. Native Send supports some connections the queue rejects.

**Use a trusted network.** HTTP exposes prompts, replies and any model API key to anyone who can read the traffic. Review the [network safeguards](../SECURITY.md#model-network-access).

## Updating the server plugin

The queue compares installed versions locally on load and when you open the menu. It does not check GitHub for new releases. Browser extension 1.15.0 also accepts server plugins 1.14.1 through 1.14.3. If you see a [version warning](update.png), [update the indicated component](install.md#update-or-remove). LAN and Docker service names require 1.12.0 or later on both sides.

## Queue diagnostics

Open **Options → Diagnostics**. Checks run when the tab opens. Choose **Run checks** to refresh. If the circle is missing, try `/chatqueue` and check **Display**. If the command is unavailable, check the browser installation.

| Status | What to check |
| --- | --- |
| Server plugin unreachable | Confirm the plugin is installed and `enableServerPlugins: true`. Restart SillyTavern, refresh and sign in again. |
| Chat integrity disabled | Enable `backups.chat.checkIntegrity` and restart. Background saves require it. |
| Selected model unchecked | Resolve any version warning before testing the model. |
| Invalid URL | Use HTTP and a supported host. Public IPs, IPv6, dotted service domains, embedded credentials, queries and fragments are unsupported. |
| Name unavailable or blocked address | Check the Docker network, service name and container port. All addresses must fall within `10.0.0.0/8`, `172.16.0.0/12` or `192.168.0.0/16`. |
| Proxy enabled or redirect blocked | Use a direct connection to the final private base URL. |
| Unverified or unlisted | Check the model ID and `/models` endpoint. If SillyTavern enforces `privateAddressWhitelist`, allow the trusted IP and keep the whitelist enabled. |
| Selected model listed | The model appeared in the server’s list. This check sends no prompt. |

Before sharing a report, choose **Preview report**. **Copy diagnostics** includes versions, predefined statuses and failure counts. It excludes chat text, names, model IDs, addresses, credentials and raw errors. Nothing is posted automatically.

[Diagnostics](diagnostics.png) · [Privacy overview](privacy.png) · [Sample report](report.png)

### Queue protection

Open **Options → General → Queue protection**. All three switches default to on.

| Setting | Behavior |
| --- | --- |
| Protect queue during outages | A refused connection or unresolved service name holds waiting jobs on that connection for your account. Other connections can continue. Disabling protection releases holds. |
| Resume when the model returns | Check the model list after 30 seconds, then 1 minute, 2 minutes and every 5 minutes. Resume when the model is listed. Turn this off to require approval. |
| Warn after 2 minutes without data | Show a warning until data arrives. Generation continues for up to three hours, subject to connection and model timeouts. |

Checks run on the server without sending chat prompts. **Pause** suspends checks for the queue. **Stay paused** holds one connection. **Check now** requests a new model list. If listing fails, **Try anyway** attempts generation. Manual holds and repeated refusals can require **Resume connection**.

**Retry temporary connection failures** is separate and off by default. For busy responses (HTTP 429 or 503), choose one to three retries (default two). Delays are 30 seconds, 2 minutes and 5 minutes. Longer server delays take priority when available. Once retries run out or if disabled, the job goes to **Needs attention**. Protection holds remaining jobs on that connection for a check.

[Protection settings](reliability.png) · [Connection on hold](hold.png)

### Retrying selected jobs

1. Choose **Needs attention → Select**. **Select retryable** picks requests refused before generation.
2. Select uncertain or interrupted jobs individually. Confirm before generating again because the model may have processed the original request.
3. Choose **Retry generation** for unfinished work or **Retry saves** to write existing replies. Finished choices are preserved.

The worker rechecks chat revisions, queue capacity and deadlines. It skips stale selections and explains why. Pauses and scheduled starts still apply to generation.

[Retry selected jobs on mobile](selected.png)

## What gets saved

The extension captures the prompt, model, connection and supported settings. It clears your draft only after the server accepts a new message. SillyTavern supplies credentials when the job runs. Switching models leaves queued requests unchanged.

The worker checks the chat before generating and again before saving. It waits for native saves, uses SillyTavern’s chat writer and verifies the saved result. A new message and reply share a job ID. Reply-only jobs preserve the existing user message.

Avoid editing, renaming or continuing a pending chat. If another tab offers to force an overwrite, reopen the saved chat first. External writes and forced overwrites can bypass the checks.

### Recovery

**Copy or retry unsaved text before the displayed deadline.**

| Status | Action |
| --- | --- |
| Needs review | Open the document icon to copy the reply. **Retry save** checks the original chat without regenerating. If the chat changed, apply the text manually. |
| Failed | Check the connection and chat. Retry uses the captured request. Queue a new request to change the model or context. |
| Interrupted | Check the model before retrying. A restart during generation requires confirmation. |
| Token limit | The reply was saved at the output limit. A stream that disconnects without a completion signal is rejected. |

After a server restart, reconnect once to resume waiting jobs. The worker automatically rechecks finished replies awaiting a save and uses job IDs to prevent duplicates.

### Storage and access

The queue stores plain text in `data/_chat-queue/jobs.sqlite`. Protect the file, host volume and backups. Session headers stay in memory.

| State | What stays in the queue |
| --- | --- |
| Pending, paused or held | Prompt, context, request settings and unsaved choices until the job finishes or you cancel it. Group turns include the speaker list, prompts and completed replies. |
| Saving | Unsaved results and any prompt needed for more swipes. Each verified incremental save releases its output text. |
| Failed, interrupted or awaiting review | Recovery data until successful retry, dismissal, manual cleanup or expiry. |
| Completed or cancelled | History metadata such as chat name, model, timing and unread status. Message text is removed. Saved replies stay in SillyTavern. |

In **Options → Diagnostics**, set **Recovery window** to 1 hour, 24 hours (default), 7 days or **Until dismissed**. The last option keeps unsaved text indefinitely. Changes apply to future failures across your account. Existing deadlines stay unchanged.

#### History retention

**Latest 20** keeps up to 20 entries without an age limit. Choose 1 hour, 24 hours, 7 days or 30 days to expire entries sooner. Confirming removes older entries immediately, including unread ones.

**No history** clears existing history and disables future entries, unread dots and **Queue complete**. Re-enabling history affects future entries only. Saved chats and timing samples remain.

The worker checks for expired records at startup and every minute. Stopping or uninstalling the plugin leaves the database on disk and suspends cleanup.

#### Estimated queue storage

**Options → Diagnostics** shows account totals every five seconds while visible. Estimates include job data and metadata. They exclude SQLite overhead, settings, timing samples, backups and saved chats. SQLite can reuse space without shrinking the file. Refreshing these totals sends no prompts and starts no jobs.

- **Clear history** removes completed and cancelled entries only.
- **Clear data now** also discards unsaved recovery items and resets timing estimates. Review the counts before confirming. Cancel pending jobs separately.

Both actions preserve saved chats, pending jobs, settings and other accounts. Neither removes existing backups, server logs or model service records.

## Compatibility

See [requirements](../README.md#requirements). Tested on SillyTavern 1.19.1 with native Node.js and Docker. The plugin wraps the character and group save handlers in memory without editing SillyTavern files.

- Standard sampling and `reasoning_effort` are supported. Streaming shows elapsed time and character counts. For a complete JSON response the count can stay at zero until it arrives.
- Replies can contain a text string or text blocks. Empty tool lists are valid. Reasoning stays separate and is saved only when enabled.
- For a real tool request, the worker rejects the partial reply and continues to the next job. Use **Send** in the open chat. Previously saved swipes remain intact.
- Use **Send** for attachments, commands, custom headers, proxies and prompt transformations. Background jobs skip generation interceptors, browser output filters, post-generation macros and message-received automations.
