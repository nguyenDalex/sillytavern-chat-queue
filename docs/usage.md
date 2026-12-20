# Using SillyTavern Chat Queue

[Installation and requirements](../README.md#install)

## Use the queue

1. Refresh SillyTavern after installation. Open an existing one-to-one chat with a local **Custom Chat Completion** model selected.
2. Type a message. Press **Enter** or choose **Queue** beside the composer. **Shift+Enter** inserts a new line. For an immediate foreground reply, use SillyTavern's own Send button with the model connected.
3. Wait for the preview above the composer to say **Queued** or **Generating** before closing the browser. If the queue is paused, check for **Message queued** and select **Resume** when you want generation to start. The preview leaves the conversation visible. The chat file receives your message and the reply together when the reply finishes.
4. Select the **numbered circle** at the end of the top bar to open the dropdown. The count includes waiting, generating and saving items. A moving ring indicates work in progress. An orange dot indicates a problem.
5. Click any row to open its original chat, including a waiting chat or a saved result. Clear or queue any unsent draft before switching. A strip above the composer shows progress for the current chat.

**Pause** lets the current generation finish. Keep adding messages with **Enter** or **Queue** in other chats. You can also pause an empty queue and build a list before starting. **Resume** starts the next waiting job immediately. Use the arrow beside it to [schedule a start](#schedule). Each chat can have one pending message or swipe batch at a time. Both use a snapshot of that chat and a completed save changes its version.

[<img src="paused.png" width="383" alt="Three paused jobs waiting for Resume">](paused.png)

You can cancel a waiting item or stop generation before the saving step. Stopping discards late output even if the model takes a while to stop.

## Finishing setup

After [installing the extension](../README.md#install), open **Set up Chat Queue** and choose **Installation type**.

- **[Standard](../README.md#standard)** — Copy the command and run it in the SillyTavern directory containing `server.js`. Review the preview, then type **yes** or press Enter to cancel. If needed, `--configure` backs up `config.yaml` and sets `enableServerPlugins: true`. If this would also activate other plugins, setup stops for your review. Restart SillyTavern after installation.
- **[Docker Compose](../README.md#docker-compose)** — Run the copied command in your Compose folder. It uses Node.js inside SillyTavern. Review the files, backup location and proposed change to `enableServerPlugins`. Type **yes** to approve or press Enter to cancel. Setup keeps recovery files in the mounted `config/.chat-queue-backups/` folder. [Restart and verify](../README.md#3-restart-and-verify). For read-only mounts, custom startup settings or other plugins, see [Docker troubleshooting](../README.md#if-automatic-setup-stops).
- **[Manual (no terminal)](../README.md#manual-setup)** — Copy the contents of the displayed `server/` folder into `plugins/ChatQueue/`. The matching GitHub source ZIP also includes these files. Only copy `client/` if you skipped Extension Manager. Review all plugins, set `enableServerPlugins: true` in the active `config.yaml`, save and restart from your hosting panel. Manual updates require copying the new plugin files again.

If the browser blocks clipboard access, select the command and copy it manually. Leave the guide open during restart. It checks the server automatically every four seconds until the matching worker is ready or paused. You can also choose **Verify setup** to retry immediately. Closing the guide stops these checks. See [uninstall and rollback](../README.md#uninstall-or-roll-back) for recovery. Verification checks the worker without generating a reply. If the guide is closed, select the **!** circle and choose **Set up server plugin**. When installed, use **Setup guide** in **Options → Diagnostics** to reopen the instructions.

### Installation conflicts

- **BackgroundGen** can run a server plugin even when its browser extension is disabled. The setup guide and diagnostics check the extension list and the local `/api/plugins/bg-gen/health` route independently. Finish its jobs, disable BackgroundGen in **Manage extensions**, and have the server owner move `SillyTavern-BackgroundGen-Server` completely outside `plugins/` before restarting. Renaming it inside the folder can still leave it active. Keep the folder private if you plan to restore it.
- **Multiple browser copies** can load when a ZIP and an Extension Manager install overlap. The installer checks standard shared and profile folders for `ChatQueue` and `sillytavern-chat-queue` before installing or updating. Keep one browser copy per account. Separate profiles may each have a local copy. If you keep the manager version, move the old ZIP client outside the extensions folder, refresh and install only the server component. Keep `plugins/ChatQueue` and the queue database intact.
- Select **Run checks** again from **Options → Diagnostics** after restarting. The checks cover known installation paths and BackgroundGen. Custom folders, other generation extensions and proxies can require manual review. Chat Queue never disables other plugins automatically. Conflict warnings are excluded from **Copy diagnostics**.

Until the first successful connection, the queue controls stay out of the composer and Enter keeps its normal behavior. If the connection drops later in the same tab, pressing Enter keeps your draft in the composer. Use **Send** for a foreground generation.

## Model connections

In **API Connections**, choose **Chat Completion → Custom (OpenAI-compatible)**. Use the model’s base URL as seen by the SillyTavern server. For example, [KoboldCpp](https://github.com/LostRuins/koboldcpp#apis-and-integrations) normally uses port 5001. SillyTavern appends `/chat/completions` for you.

| Where the model runs | Example base URL |
| --- | --- |
| On the same machine as native SillyTavern | `http://127.0.0.1:5001/v1` or `http://localhost:5001/v1` |
| On the Docker host, when the host alias is configured | `http://host.docker.internal:5001/v1` |
| On another computer on your trusted LAN | `http://192.168.1.50:5001/v1` |
| In a service named `koboldcpp` on a shared Docker network | `http://koboldcpp:5001/v1` |

Select the model, connect, let SillyTavern save the settings, then open **Options → Diagnostics → Run checks**. Normal Send can work with connections the queue rejects.

- **Invalid URL** — Use HTTP and a supported host. The private ranges are `10.0.0.0/8`, `172.16.0.0/12` and `192.168.0.0/16`. Public addresses, dotted service domains, IPv6, embedded credentials, query strings and fragments are unsupported.
- **Name unavailable** or **Blocked address** — Use a single service name such as `koboldcpp` and its container port. Check that both containers share a network. Every address returned to SillyTavern for that name must be a private IPv4 address.
- **Proxy enabled** or **Redirect blocked** — The queue needs a direct connection to the final private base URL. It does not follow redirects for LAN or service destinations.
- **Unverified** — Check that the model offers `/models` and that the server can reach it. If SillyTavern enforces `privateAddressWhitelist`, the administrator must allow the trusted model IP. Keep the whitelist enabled.

**Use a trusted, isolated network.** HTTP carries prompts, replies and any model API key in plaintext. A private address does not verify the model’s identity. [Read the network safeguards](../SECURITY.md#model-network-access).

## Updating the server plugin

Chat Queue compares the installed versions when SillyTavern loads and when you open the queue. A warning shows which component is behind. This check uses your own SillyTavern server and sends no model settings. It does not check GitHub for new releases.

[<img src="update.png" width="304" alt="Mobile queue showing a server plugin update warning and copy command button">](update.png)

1. Finish pending jobs and back up your chats. Update Chat Queue in **Manage extensions** and refresh. If the browser is behind the server, this may be all you need.
2. If the server is behind, open the queue and select **View update instructions**. You can also reach it through **Options → Diagnostics**. Give the version numbers to the server owner if you lack admin access.
3. For an Extension Manager install, select **Standard** or **Docker Compose** and **Copy update command**. Run it as the server owner from the SillyTavern folder or the Compose folder respectively. Check the Compose service name. Review the changes, type `yes` and restart SillyTavern. For a manual install, follow [the matching update method](../README.md#update-or-remove).
4. Keep the guide open. It checks every four seconds while waiting for the matching worker. Refresh and sign in again if needed. In **Options → Diagnostics**, select **Run checks** to check the model once both versions match.

If an older installation says **Choose a local HTTP Custom Chat Completion connection** for a Docker service such as `koboldcpp`, check **both** versions first. Docker service names and private IPv4 addresses require 1.12.0 or later on both sides. Two matching old versions will not trigger a mismatch warning.

## Queue diagnostics

Select the numbered circle and choose **Options → Diagnostics**. Checks run the first time you open this tab. Switch back to **General** to continue editing queue options. Select **Run checks** to refresh the checks and your [storage summary](#storage-and-access). When the server plugin is offline, **Options** opens directly to **Diagnostics**.

[<img src="diagnostics.png" width="464" alt="Queue diagnostics with the storage estimate, recovery window and history retention controls">](diagnostics.png)

- **Selected model unchecked** with a version warning means the model check was skipped until the browser and server versions match.
- **Server plugin unreachable** can mean that the server component is missing, old or disabled, the session has expired, or SillyTavern cannot be reached. Confirm both components are installed, check `enableServerPlugins`, restart the server and refresh. If the circle itself is missing, check the browser extension installation first.
- **Chat integrity disabled** means background writes are blocked. Enable `backups.chat.checkIntegrity` and restart. The database check reads your queue preferences. A paused worker can be resumed from the queue.
- **Selected model listed** means SillyTavern’s model list included the current model. This check uses the saved local connection and sends no prompt. Some servers support generation without a model list. If you see **Unverified** or **Unlisted**, check the connection and model ID in SillyTavern.
- **Privacy overview** explains where prompts go, what stays on the server and which records you can clear.
- **Preview report** shows the exact text before you choose **Copy diagnostics**. The report contains version numbers, predefined statuses and counts of held or unresolved jobs by category. It excludes conversations, character and account names, model IDs, API addresses, keys and raw errors. If the browser blocks clipboard access, select the report shown in the dialog. Review the report before sharing it. Nothing is posted automatically.

[<img src="privacy.png" width="422" alt="Privacy overview in the Diagnostics tab">](privacy.png)

[<img src="report.png" width="422" alt="Diagnostics report ready to review and copy">](report.png)

## Message controls

### Adding swipes

[<img src="extra.png" width="600" alt="Queue arrow with three extra swipes selected">](extra.png)

Open the arrow beside **Queue** to choose **0–9 extra swipes**. The arrow remembers the same count for new messages and saved chats on this browser. Choosing a number alone never starts a job.

**For a new message**, type your draft and press **Queue** or return to the composer and press **Enter**. **Queue +3** generates the first response and three alternatives in one queue item. The first response stays selected. Choose **0** for the first response only.

If the last saved message supports swipes, the menu stays open with one action below the numbers. That action always leaves your draft in the composer. Tap outside the menu or press **Escape** to close it. [See the mobile menu](swipe-mobile.png).

All choices answer the same message using the context captured when you queued it. By default, they are generated one at a time and saved together as one user turn and one assistant turn with native swipes. You can close the browser as soon as the batch is accepted. The server and model must stay running.

**When your own message is last**, choose **0–9** and tap **Queue reply to last message**. Two extra swipes give you three choices on one new character reply. Chat Queue uses your saved message once and preserves earlier replies and their swipe selections.

[<img src="last-user.png" width="285" alt="Queue a character reply with two extra swipes for the last saved user message">](last-user.png)

With an empty composer, you can also choose the count from the arrow beside **Queue** and click **Queue**. Pressing Enter with an empty composer does not queue a reply. If a job for this chat is already waiting or running, use **Adjust swipes** on that queue item. Canceling a queued reply keeps your saved message in the chat.

**When the character’s reply is last**, choose **1–9** and tap **Add swipes to last reply**. This works for a saved one-to-one chat ending in a plain text reply. A greeting by itself is ineligible. To add ten swipes, use **Adjust swipes** on the waiting or running batch and set the total to **10**.

[<img src="last-reply.png" width="285" alt="Extra swipes menu for adding two choices to an existing reply">](last-reply.png)

The count is the number of additional choices. If the reply already has two choices, adding three gives you five. The batch uses one queue slot and shows progress such as **Swipe 2 of 3**. When it finishes, use SillyTavern’s native arrows or swipe counter. The previously selected reply stays selected.

SillyTavern builds a swipe prompt without the final assistant reply. The server submits that same prompt once per choice. When a fixed seed is configured, the queue offsets it by the existing choice count and the index of the new choice. A model can still produce identical responses.

Each finished choice is checkpointed in the queue. The default mode appends the batch to the chat in one verified save. **Pause** takes effect between generations. **Stop** discards the in-flight response and saves any finished choices. **Retry generation** resumes unfinished work. If the conversation changes, the details view lets you copy any retained alternatives.

### Queue options

Open the circle and select **Options** at the bottom. **General** controls generation order and automatic retries. **Diagnostics** contains setup, checks, privacy and storage. These settings follow your SillyTavern account. Select **Save options** to apply changes.

[<img src="queue-options.png" width="360" alt="Generation order and automatic retries">](queue-options.png)

**Generation order** applies when a job starts. An existing batch keeps its original mode.

- **Complete each chat** (default) generates the entire batch, then saves it together.
- **First replies first** saves each choice as soon as it is ready and moves the remaining work to the back. With two chats and two extra swipes each, the order is A, B, A, B, A, B. New messages take priority over outstanding swipes unless you reorder them. The queue still uses one model call at a time.
- You can read the first response while swipes continue. To continue the conversation early, stop the remaining swipes first. Changing the saved chat, including its selected swipe, can prevent further writes. The queue checks the full file before each call and save. A conflicting response goes to **Needs review**. Completed batches get one History entry when History is enabled.

### Queue protection

You can close the browser completely after the server accepts your jobs. Keep the host awake and SillyTavern running. A server restart clears session credentials from memory. Reopen SillyTavern once to reconnect.

**Options → General → Queue protection** has three switches, all on by default.

- **Protect queue during outages** holds pending jobs on the affected connection for your account after a refused connection or unresolved service name. You can still queue more chats. Jobs on other connections can continue. Held jobs keep their prompts and finished swipes until they finish or you cancel them. Turning off protection releases existing holds.
- **Resume when the model returns** checks the captured connection’s model list after 30 seconds, then after 1 minute, 2 minutes and every 5 minutes. These checks send no chat prompt. When the next model is listed, processing resumes. Turn this off to wait for **Resume connection** after a successful check. Repeated refusals after successful checks eventually require manual approval.
- **Warn after 2 minutes without data** flags a quiet generation in the queue. New data clears the warning. The worker keeps waiting up to the existing three-hour generation limit.

[Queue protection settings](reliability.png) · [A connection on hold](hold.png)

**Pause** suspends new generations and connection checks across your queue. **Stay paused** suspends one connection. **Check now** requests a fresh model list. If the server can generate without listing the model, **Try anyway** lets you explicitly attempt generation after a failed check. A connection held manually still needs your approval after a successful check.

**Retry temporary connection failures** is a separate option, off by default. For busy responses (HTTP 429 or 503), it retries the original request after 30 seconds, then 2 minutes and optionally 5 minutes. The default limit is two retries. A longer server retry delay takes priority when SillyTavern passes it through. If retries are off or exhausted, the refused job goes to **Needs attention** and protection holds remaining jobs on that connection for an availability check.

### Retrying selected jobs

1. Open the queue and choose **Select** beside **Needs attention**.
2. **Select retryable** picks eligible requests refused before generation. For interrupted or uncertain requests, select each one yourself and confirm another generation. The model may already have processed the original.
3. Choose **Retry generation** for new attempts or **Retry saves** to save existing replies. A save retry reuses the finished reply. Any outstanding swipes follow the usual schedule.

The server rechecks each chat, available slots and recovery deadline. Jobs that changed in another tab or can no longer be retried are skipped with a reason. Retrying preserves a manual pause or scheduled start. Use SillyTavern’s **Send** for tool requests.

[<img src="selected.png" width="360" alt="Retry two refused jobs on mobile">](selected.png)

### Schedule

Choose **Pause**, then open the arrow beside **Resume**. If a generation is in progress, it finishes before the queue pauses. Choosing **In 30 minutes**, **In 1 hour** or **Next 11 PM** sets a one-time start for the whole queue. For a specific time, choose **Custom date and time**, enter your local date and time, then select **Schedule**.

[<img src="schedule.png" width="383" alt="Schedule dropdown beside Resume">](schedule.png)

The queue header shows the scheduled start. Use the arrow again to change it or choose **Cancel schedule and stay paused**. **Resume** clears the schedule and starts waiting jobs immediately.

You can keep adding other chats while the queue is paused. Changing the generation order or retry settings leaves the scheduled start in place.

Leave the host, SillyTavern and the model running. You can close every browser tab. The schedule survives a SillyTavern restart, but session credentials stay in memory. Reopen SillyTavern once after a restart to allow generation. A missed start runs when the worker is available and you reconnect.

### Time estimates

The header shows time remaining and the approximate finish time on your local clock. The estimates include scheduled waits, retry delays and swipe rotation. Each row estimates when that job will finish, including earlier jobs and all remaining swipes. Estimates use the median duration of up to 12 recent successful calls for this account and model. On upgrade, the queue can use saved history until the first new measurement.

**Learning model speed** means there are no samples yet. **Taking longer than usual** appears when the current generation passes its estimate. Unscheduled pauses and edit holds suspend forecasts for the affected jobs. Reply length, model loading and other workloads can change the actual time.

### Reading replies

A **blue dot** on the circle means you have unread replies. The number inside the circle always counts pending work. Open the menu to see how many replies are unread. Opening the menu leaves them unread.

Completed replies are saved in their original chats, including those you haven’t read yet. A **blue dot** on an avatar marks an unread reply. Opening the reply in the active chat removes the dot.

**Mark all read** appears beside **Clear history** when you have unread replies. It marks the current unread entries as read across your devices. Later replies stay unread. Use **×** to dismiss a single history entry. Both actions keep the saved conversation intact.

**Queue complete** appears when at least one saved reply is in History, the queue is unpaused and no jobs are pending or need attention. **Clear history** removes completed and cancelled entries and unread markers from this list. All chats and saved messages stay intact. Hover over, focus or tap the **ⓘ** beside **Clear history** for details. The history holds up to 20 completed or cancelled items. Set **History retention** in **Options → Diagnostics** to remove older entries automatically.

| History on desktop | Clear history tooltip on mobile |
| --- | --- |
| [<img src="history.png" width="383" alt="Two unread replies have blue dots and the read reply has no badge">](history.png) | [<img src="mobile-info.png" width="390" alt="The info icon explains that replies are saved and clearing history keeps chats intact">](mobile-info.png) |

### Editing and reordering

- **Adjust swipes** (stacked layers) changes the total extra swipes for a waiting or running job. The original response is separate. You can request 0–9 extras for a new message or 1–10 for a swipe-only batch. The total includes finished choices and the next or current generation. Use **Stop** to keep only finished choices. The original prompt, model and default swipe count stay the same.
- **Generate next** (⇈) moves a waiting job ahead of other work in your queue, including the remaining calls of an active batch. The in-flight generation finishes first. A paused or scheduled queue stays paused.

[<img src="adjust.png" width="360" alt="Adjusting a queued swipe count">](adjust.png)

- Use the **pencil** on a waiting message to edit it without leaving your current chat. **Save changes** or Ctrl/Cmd+Enter updates the queued text. **Cancel** keeps the original. The queue holds the message at its position while the editor is connected. Earlier messages can finish. Closing the browser without saving allows the original message to run once the hold expires, up to 90 seconds after the last renewal. A server restart also releases the hold.
- Changes use the original model, connection and prompt context. The edited text is literal. To rebuild context, expand macros or apply new instructions or settings, cancel the item and queue a new one. If the original prompt has no clearly identifiable user turn, the editor leaves it unchanged.
- When at least two messages are waiting, drag the **six-dot grip** onto another waiting row, or use the up and down arrows. On touchscreens, swipe elsewhere in the list to scroll. If the order changes during a drag, check the current list before trying again. Running or saving messages stay in place.

### Keyboard and mobile

In a [Chat Queue dropdown](select-open.png), press **Enter** or **Space** to open the list. Use **↑** and **↓**, **Home** and **End**, or type the start of an option. Press **Enter** or **Space** to choose it. **Escape** closes the list and **Tab** moves to the next control. Both keep the previous choice.

**Queue with Enter** is on by default for plain text in eligible chats. Switch it off at the bottom of the queue menu to use SillyTavern's own Enter setting on that browser. The extension leaves commands, attachments, other connection types and modified shortcuts such as **Alt+Enter** (Continue) and **Ctrl+Enter** to SillyTavern. A second queue attempt in a busy chat leaves the unsent draft in the composer.

On a phone, [tap a dropdown](select-mobile.png) to open it and scroll through longer lists. Tap the numbered circle to manage the queue. On the narrowest screens the stack icon beside the composer is the Queue button. The mobile keyboard's Send or Return key can queue a message. For a multiline draft on a keyboard without Shift+Enter, switch off **Queue with Enter** and use the on-screen Queue button. The phone needs access to the same SillyTavern server. Your computer's localhost address only works on the computer itself.

One message can be waiting, generating or saving per chat. Two separate chats for the same character count separately. Each user can have up to 20 active items and 40 unresolved items. Retrying an existing item reuses its unresolved slot. A request can run for up to three hours, subject to the model and connection timeouts.

## What gets saved

The client builds a prompt with SillyTavern's dry run, captures the selected model, saved local endpoint and supported request options, then waits for the server to accept the job before clearing the composer. SillyTavern supplies model credentials at execution time. Switching models after enqueueing leaves existing requests unchanged.

The server checks the current user's saved history and hashes the full chat file. It checks again before generation and before writing. It waits for native chat saves already in progress, then writes both messages using SillyTavern's atomic chat writer and backup mechanism. Both messages carry the job ID. The server changes the chat integrity ID to protect against a stale tab, then reads the file back to verify the pair.

Use the queue pencil to change a pending prompt. Avoid editing saved messages, renaming or continuing a chat that has pending work. If another tab offers to force an overwrite, reopen the chat and inspect the saved version first. Explicit forced overwrites, external edits during the write, and multiple SillyTavern processes sharing a data directory are outside the protection of the save handler.

### Recovery

**Retry or copy unsaved text before the deadline shown in your local time.** Open **Options → Diagnostics** and use **Recovery window** to choose how long future failed, interrupted and review items stay available. Changes save automatically for this SillyTavern account across devices.

- **1 hour**, **24 hours** (default) and **7 days** delete the recovery item automatically after that window.
- **Until dismissed** keeps unsaved text indefinitely until you retry successfully, dismiss the item or use **Clear data now**.

Changing the setting leaves existing items on their original schedules. A new failure after a retry uses the current setting. Completed and cancelled jobs always lose their message text immediately.

- **Needs review** means a generated reply could not be safely committed. Use the document icon to read or copy the message and reply. **Retry save** rechecks the original file without generating again. If the chat changed, review the text and apply it manually or start a new request. Dismiss the entry when you are done.
- **Failed** means the request could not start or finish. Check the connection and original conversation. Retry uses the captured request. To use a different model or changed chat, copy the message and queue it again.
- **Interrupted** means the server restarted during generation. Retry explicitly to avoid sending the same work twice.
- **Server restart** keeps the waiting list and pause state. Waiting jobs can resume once the user reconnects to SillyTavern. Completed replies awaiting a save recover automatically. A repeated save checks the job ID to avoid duplicate turns.
- **Token limit** flags a saved reply that reached the selected model's output limit. A disconnected stream with no completion signal is rejected.

### Storage and access

Chat Queue uses a local SQLite file at `data/_chat-queue/jobs.sqlite` by default. Temporary message storage is automatic. While needed, text is stored in plain text and survives closing the browser or restarting SillyTavern.

| Job state | What the queue keeps | When it’s removed |
| --- | --- | --- |
| Waiting, held, paused or generating | Message, prompt with chat context, request settings and unsaved swipes | Finishing the last generation removes the model request. Pausing keeps pending work until you resume or cancel. |
| Saving | Message, unsaved results and the prompt if more swipes remain | Each incremental save drops its output text. The final verified save removes all message and result text from the queue. The original chat keeps the saved turn. |
| Failed, interrupted or awaiting review | Text and request or result data needed for recovery | Retry successfully, dismiss the item or use **Clear data now**. Otherwise the recovery window applies. |
| Completed or cancelled | History details such as chat name, model, timing and unread status, without message previews | Dismiss the entry, clear history or let newer entries push it out of the latest 20 per account. Choose a shorter retention period or **No history** to skip these entries entirely. |

Cancelling discards the queued draft. Stopping a batch with finished choices saves those choices first. On upgrade, the plugin removes existing history previews and cancelled draft text and gives older recovery items 24 hours from first startup. Back up any wanted drafts before upgrading.

#### History retention

Open **Options → Diagnostics** and select **History retention**. The default is **Latest 20**, which keeps the 20-entry limit without an age limit. Choose **1 hour**, **24 hours**, **7 days** or **30 days**. The setting follows your account across devices.

Confirming applies the window to existing and future history, including unread entries. Older entries disappear immediately. Age starts when the job enters history after a verified save or cancellation. Switching back to **Latest 20** preserves remaining entries. This setting leaves pending jobs, recovery items, timing samples and saved chats alone.

Choose **No history** to skip completed and cancelled entries. Confirming immediately removes existing History for your account across devices, including unread entries. The queue no longer shows unread dots or **Queue complete**. Replies and swipes still appear in the original chat. Switching back only affects future entries. Timing samples for estimates remain separate and can be removed with **Clear data now**, which also removes unsaved recovery items.

The worker checks for expired items on startup and every minute, even with no tabs open. If the plugin is stopped or uninstalled, the database stays on disk and cleanup waits until the plugin runs again.

#### Estimated queue storage

**Options → Diagnostics** shows the number and approximate size of pending jobs, recovery items containing unsaved text and history entries. The total measures the two JSON records stored for each job on this account, including metadata. SQLite overhead, timing samples, settings, backups and saved chats are excluded. The SQLite file can stay the same size after cleanup because it can reuse freed space.

The figures refresh every five seconds while the Diagnostics tab is visible. The automatic request asks your SillyTavern server for counts and byte totals for your account. It does not fetch messages, names or settings, contact the model or start waiting jobs. If a refresh fails, the figures stay visible with a retry notice.

Choose **Run checks** to refresh the settings and rerun diagnostics. Changing either setting or clearing data also refreshes the estimate. **Copy diagnostics** excludes storage figures and both settings.

- **Clear history** removes only completed and cancelled entries.
- **Options → Diagnostics → Clear data now** shows how many history and recovery items will be removed. Confirming permanently discards those items, including unsaved replies, and resets timing estimates for your account. If the list changes, review it again. To remove pending work, cancel it separately.
- Both actions preserve SillyTavern chats, pending jobs, the pause setting, both cleanup preferences and browser preferences. Neither affects another account. The timing records hold up to 12 durations per account and model and contain no prompts or replies.

The plugin uses the current SillyTavern account and its authenticated local generation endpoint. Session headers stay in memory. The queue directory and file use owner-only permissions. Protect the data volume and backups like your original chats. Clearing queue records does not erase existing backups, SillyTavern logs or records kept by your model service.

## Compatibility

Tested on SillyTavern 1.19.1 on native Node.js and in a single Docker container with server plugins and native chat integrity checks enabled. Requires Node.js with built-in SQLite support (22.13+ on the Node 22 line, 24 or 26). There are no runtime npm dependencies. The server plugin checks for SillyTavern 1.19.x and wraps its native chat save handler in memory. Review that integration before upgrading. No SillyTavern source files are changed.

This version handles ordinary text turns in saved one-to-one chats. It supports HTTP on SillyTavern’s local IPv4 port and [local, LAN and Docker model connections](#model-connections). The custom endpoint must match the one saved in SillyTavern. Standard sampling settings and the single custom body option `reasoning_effort` are supported. Streaming shows elapsed time and character counts. Non-streaming replies show elapsed time until the response arrives.

**Reply formats.** The queue accepts a text string or a list of text blocks in a Chat Completion. It also accepts a complete JSON reply when the server ignores the streaming setting. The character count may stay at zero until that reply arrives. Empty tool lists such as `tool_calls: []` are normal. The queue keeps reasoning fields separate and only saves them when reasoning is enabled.

**If the model requests a tool**, open the chat and use SillyTavern’s native **Send** button. The queue cannot execute tools. It discards the incomplete reply, marks the job as failed and continues with the next job. Previously saved swipes remain in the chat. If an older plugin shows “Tool calls require a foreground chat” for plain text, [update both components](#updating-the-server-plugin) and retry the failed item.

Use foreground generation for groups, attachments, commands, tools, custom headers, proxies or custom prompt transformations. Dry runs skip extension generation interceptors. Background replies do not run browser-only output filters, post-generation macros or message-received automations. Keep other background-generation extensions disabled to avoid competing behavior.
