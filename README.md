# SillyTavern Chat Queue

Queue messages across character chats, close your browser and come back to saved replies. Chat Queue generates one response at a time and saves each reply and its swipes in the original SillyTavern chat.

**Keep SillyTavern, your local model server and the host computer running.** Once the queue accepts a message, you can close every browser tab.

[Install](#install) · [Update](#update-or-remove) · [Using the queue](#using-the-queue) · [Privacy](#where-your-chats-go) · [Requirements](#requirements) · [User guide](docs/usage.md) · [Troubleshooting](docs/usage.md#queue-diagnostics) · [Changelog](CHANGELOG.md)

![Queue chats, close the browser and return to saved replies. Choose extra swipes, use the mobile menu and retry selected jobs.](docs/demo.gif)

[Desktop queue](docs/queue.png) · [Mobile queue](docs/mobile.png) · [Paused queue](docs/paused.png) · [History](docs/history.png) · [Clear history tooltip](docs/mobile-info.png)

## Closed-browser recovery in 1.13.0

**You can quit the browser as soon as the queue accepts your jobs.** The server handles generation, swipes, saves, schedules and outage checks by default. If a model connection goes offline before generation starts, the server holds that connection’s waiting jobs. Other connections can keep running. When the model appears in the server’s model list again, the queue resumes automatically. A manual pause takes priority.

- [Queue protection](docs/usage.md#queue-protection) is on by default. Busy-request retries are a separate opt-in setting. A stream that ends unexpectedly needs your confirmation before another generation.
- Open **Needs attention → Select** to [retry several jobs](docs/usage.md#retrying-selected-jobs). You can retry a save using the existing reply.
- After a SillyTavern restart, reopen it once to reconnect your session. Closing the browser alone needs no follow-up.

## Updating Chat Queue

**Updating Chat Queue in Manage extensions updates only the browser extension.** Refresh the page and open the queue circle. If the server plugin is older, choose **View update instructions**. The guide covers Standard, Docker Compose and manual installs.

[See the update prompt](docs/update.png) · [Update both components](#update-or-remove) · [Troubleshoot a version mismatch](docs/usage.md#updating-the-server-plugin)

Leave the guide open while the server owner updates the plugin and restarts SillyTavern. It verifies the installation automatically. In [Options → Diagnostics](docs/diagnostics.png), check that **Extension** and **Server plugin** show the same version (**1.13.0** for this release), then select **Run checks** to test the model connection.

**Using a LAN or Docker model?** If normal Send works but an older queue reports an unsupported connection, check both versions first. Support for private IPv4 addresses and Docker service names such as `koboldcpp` requires 1.12.0 or later on both sides. See [model connections](docs/usage.md#model-connections).

## Extra swipes

Open the arrow beside **Queue** on [desktop](docs/extra.png) or [mobile](docs/swipe-mobile.png). Choose a number, then use the button below it to work with the last saved message.

| Your message is last | The character’s reply is last |
| --- | --- |
| [<img src="docs/last-user.png" width="285" alt="Queue a reply with two extra swipes">](docs/last-user.png) | [<img src="docs/last-reply.png" width="285" alt="Add two swipes to four saved choices">](docs/last-reply.png) |
| **Queue reply to last message** uses your saved message once. Choose **0** for just the first reply. | **Add swipes to last reply** adds choices and keeps the current swipe selected. |

Both actions leave your draft untouched. To send the draft instead, use the main **Queue** button. This browser remembers the same count for new messages and both actions.

## Where your chats go

**Chat Queue runs inside your own SillyTavern server.** It sends no chat content to GitHub or the developer and collects no analytics. You choose when to update from GitHub.

**Chat Queue has its own local SQLite database** (`data/_chat-queue/jobs.sqlite` by default). It stores prompts, including chat context, and unsaved replies in plain text so jobs can continue with the browser closed. There is no separate Chat Queue cloud service.

- **Temporary message storage is the default.** After the last successful save of a job, the original SillyTavern chat keeps the message, reply and swipes. The queue discards the model prompt and all message text. With first replies first, the queue keeps the original prompt until the remaining swipes finish or you stop the job. Cancelling a draft discards its text immediately. History keeps up to 20 entries per account with details such as chat names, model and timing, without message previews.
- **Recovery defaults to 24 hours.** Under **Options → Diagnostics**, set **Recovery window** to **1 hour**, **24 hours**, **7 days** or **Until dismissed**. This applies to future failures, interruptions and replies needing review across your devices. The last option keeps unsaved text indefinitely until you resolve or remove it. Pending work stays available while paused or on hold.
- **History retention** defaults to **Latest 20**. Choose **1 hour**, **24 hours**, **7 days** or **30 days** to expire older entries. Confirm **No history** to clear existing entries, including unread ones, and skip future completed and cancelled entries. Saved chats, recovery items, pending work and separate timing samples stay intact.
- **Options → Diagnostics → Estimated queue storage** shows counts and sizes for pending jobs, recovery items with unsaved text and history. These figures refresh every five seconds while the Diagnostics tab is visible. Automatic cleanup follows your recovery and history settings. Choose **Clear data now** to clean up manually. Confirm to remove your history, unsaved recovery items and timing samples. Saved chats, pending jobs and settings stay intact. [Storage and cleanup details](docs/usage.md#storage-and-access).
- **At the model** — Your configured model service receives the prompt. If that service forwards requests to a cloud provider, the provider can receive it too. Check your model service’s settings if you need local-only processing.

## Using the queue

| To do this | Use this control |
| --- | --- |
| Queue a new message | Press **Enter** or choose **Queue**. Each job remembers the selected model and saved connection. **Shift+Enter** adds a line. |
| Queue extra swipes | Open the [arrow beside Queue](docs/extra.png) and choose 0–9 extra swipes. **Queue +3** gives you the first response and three alternatives in one turn. |
| Use the last saved message | In the [Extra swipes menu](docs/usage.md#adding-swipes), choose 0–9 for an unanswered message or 1–9 to add choices to an existing reply. Tap the action below the numbers. |
| Adjust swipes | Select the stacked layers on a waiting or running item. Set the total for this job, up to 10 when adding swipes to an existing reply. |
| Prioritize a chat | Choose **Generate next** (⇈) to move it ahead of the remaining generations. |
| Read replies sooner | Choose **Options → General → First replies first** to save a reply for each chat before generating extra swipes in rounds. |
| Check progress | Open the **numbered circle** to see pending jobs, [time remaining and the estimated finish time](docs/usage.md#time-estimates). Select a row to open its chat. |
| Start a batch later | Choose **Pause**, then queue messages in different chats. Choose **Resume** to start now or use the [arrow beside Resume](docs/schedule.png) to schedule a start. You can [edit or reorder](docs/usage.md#editing-and-reordering) waiting messages. |

Open **Options → General** to choose the [generation order](docs/queue-options.png) or configure [outage checks and busy retries](docs/reliability.png). You can use the new [dropdowns](docs/select-mobile.png) by touch or keyboard. **Complete each chat** is the default.

[Scheduled starts](docs/usage.md#schedule) work with the browser closed. After a server restart, reopen SillyTavern once to reconnect.

**History** shows completed and cancelled entries. A blue dot marks an unread reply, already saved in its original chat. Open the chat to clear its dot, or choose **Mark all read** to clear every dot.

**Clear history** removes only History entries. It keeps your chats, saved messages and pending jobs. Hover over or tap **ⓘ** for a reminder.

If a chat changes during generation, check [Needs review](docs/usage.md#recovery) for an unsaved response.

## Requirements

| Component | Supported setup |
| --- | --- |
| SillyTavern | One server process on 1.19.x. Tested on 1.19.1 with native Node.js and Docker. |
| Node.js | Built-in SQLite. Use Node 22.13+ on the 22.x line, 24 or 26. Docker Compose users can use the Node.js runtime in the SillyTavern image. The extension has no runtime npm dependencies. |
| Model | A saved **Chat Completion → Custom (OpenAI-compatible)** connection over HTTP. Use loopback, `host.docker.internal`, a [private IPv4 address or Docker service name](docs/usage.md#model-connections). |
| Chats | Saved one-to-one text chats. One pending request per chat, up to 20 active per account. |

SillyTavern must accept local HTTP requests on `127.0.0.1`. The plugin checks the SillyTavern version and wraps the native chat save handler in memory. Use the native Send button for groups, files, slash commands and tools. See [connection and generation limits](docs/usage.md#compatibility) before installing.

For KoboldCpp, use a base URL such as `http://koboldcpp:5001/v1` on a shared Docker network or `http://192.168.1.50:5001/v1` for a trusted LAN host. Substitute your server’s address and port. **HTTP sends prompts and any model API key without encryption.** Use a trusted network and keep SillyTavern’s access controls in place.

## Install

Chat Queue has two parts. The browser extension adds the controls. The server plugin runs the queue while your browser is closed. Choose one setup method for both parts.

**All three methods require `enableServerPlugins: true`.** The Standard and Docker Compose commands include `--configure` and can enable plugins after you confirm. With Manual, you edit the setting yourself. Review every server plugin before enabling them.

| Method | Choose this if… |
| --- | --- |
| [Standard](#standard) | You run SillyTavern directly and can use a terminal with Node.js. |
| [Docker Compose](#docker-compose) | You can run Compose commands. The container supplies Node.js. |
| [Manual (no terminal)](#manual-setup) | You can copy files, edit the server configuration and restart from a hosting panel or desktop. |

**Start with the browser extension.** In SillyTavern 1.19.x, choose **Extensions → Install extension**. Paste this Git URL and leave the branch field empty.

```text
https://github.com/nguyenDalex/sillytavern-chat-queue
```

Choose **Install just for me** or **Install for all users**. The manager downloads both sets of files and opens **Set up Chat Queue**. Select your method under **Installation type**. The server owner completes the plugin installation. Reopen the guide from the **!** circle or **Options → Diagnostics → Setup guide**.

**No Extension Manager?** Use [Manual setup](#manual-setup) with GitHub’s [Source code (zip) for 1.13.0](https://github.com/nguyenDalex/sillytavern-chat-queue/archive/refs/tags/v1.13.0.zip). If you already have Chat Queue, see [Update or remove](#update-or-remove) to avoid duplicate copies.

Before installing, finish any queued work, back up your chats and review the [server plugin](server/). [Server plugins](https://docs.sillytavern.app/for-contributors/server-plugins/) run with SillyTavern’s file access. Enabling them affects all plugins in the folder. [Resolve conflicts with BackgroundGen or duplicate copies](docs/usage.md#installation-conflicts).

### Standard

1. Choose **Standard**. Review the [installer](install.mjs) and [configuration change](configure.mjs).
2. Choose **Copy command** in the guide. On the machine running SillyTavern, open a terminal in the folder containing `server.js` and `config.yaml`. Run the copied command as the account that runs SillyTavern. For **Install just for me** with the default profile, the command is

   ```sh
   node ./data/default-user/extensions/sillytavern-chat-queue/install.mjs . server --configure
   ```

   For **Install for all users**, use

   ```sh
   node ./public/scripts/extensions/third-party/sillytavern-chat-queue/install.mjs . server --configure
   ```

3. Review the file list and configuration change in the terminal. Type **yes** to apply. Enter alone cancels. Append `--dry-run` to preview without a prompt or changes.
4. Restart SillyTavern as usual. Leave the guide open to verify the server automatically. If your session expired, refresh and sign back in. Select your saved local **Custom Chat Completion** connection and check [Options → Diagnostics](docs/usage.md#queue-diagnostics).

[<img src="docs/setup.png" width="478" alt="Setup guide showing the default profile command and Verify setup">](docs/setup.png)

The command installs only `plugins/ChatQueue`. If server plugins are off, it saves the original configuration under `backups/config-before-chat-queue-*.yaml` and changes only `enableServerPlugins`. It leaves your chats alone. Running it again previews any updates. An identical install makes no changes. The browser cannot run this command or restart the server.

**If setup stops**, read the terminal message. Keep `backups.chat.checkIntegrity` enabled. When other plugins are present and currently disabled, review everything in `plugins/` before enabling server plugins yourself. The setting affects **all** plugins. If you share a server, the owner should install from their own trusted copy. Never run an installer from someone else's profile.

### Docker Compose

**No host Node.js installation or manual configuration edit is needed with the default Compose setup.** The installer runs inside SillyTavern. If server plugins are disabled, it offers to back up the mounted `config.yaml` and set `enableServerPlugins: true`. It leaves an already enabled setting alone.

#### 1. Check your Compose service

In the folder containing your Compose file (for example, `/silly`), run `docker compose ps --services`. If the running service has another name, replace `sillytavern` in both commands below.

Use the [standard SillyTavern image and mounts](https://github.com/SillyTavern/SillyTavern/blob/1.19.1/docker/docker-compose.yml) with writable, persistent directories for `/home/node/app/config` and `/home/node/app/plugins`. Review every server plugin before enabling them. [See the folder mappings](#docker-folders).

#### 2. Install and confirm

Choose **Docker Compose → Copy command** in the setup guide. Run the command for your installation scope from the Compose folder. Use only your own trusted checkout.

**Install just for me** (default profile)

```sh
docker compose exec sillytavern node ./data/default-user/extensions/sillytavern-chat-queue/install.mjs . server --configure
```

**Install for all users**

```sh
docker compose exec sillytavern node ./public/scripts/extensions/third-party/sillytavern-chat-queue/install.mjs . server --configure
```

Review the plugin files, configuration change and backup location. Type **yes** to apply or press Enter to cancel. Add `--dry-run` to preview without a prompt. If the installer finds other plugins that would also be enabled, it stops for review.

**Backups** are in `./config/.chat-queue-backups/` on the host with the default mounts. This hidden directory holds the rollback records and a copy of the original YAML whenever setup changes it. Keep it private because the file can contain secrets. Retain the config and plugins volumes when replacing the container.

#### 3. Restart and verify

From the Compose folder, restart the service to load the saved configuration and plugin. Replace `sillytavern` with your service name if needed.

```sh
docker compose restart sillytavern
```

Leave the setup guide open for automatic verification, or refresh and open **Options → Diagnostics**. If the worker is still unreachable, confirm that the mounted `config.yaml` contains `enableServerPlugins: true` and that `plugins/ChatQueue/index.mjs` exists in your plugins mount.

**If the installer cannot be found**, check the installation scope and the volume destinations. The host folder can be named `./extension` or `./extensions` if it maps to `/home/node/app/public/scripts/extensions/third-party`. Keep the container path in the command. For a personal install, use your actual profile handle in place of `default-user`.

#### If automatic setup stops

- **Other plugins present** — Review everything in `plugins/`. If you trust all of it, back up the active `./config/config.yaml`, change the existing `enableServerPlugins: false` line to `enableServerPlugins: true`, save and rerun the installer. Keep `backups.chat.checkIntegrity` enabled.
- **Custom paths, startup arguments, environment overrides or read-only mounts** — Use [Manual setup](#manual-setup) with your hosting panel or server owner. Make changes at the source of the active configuration. A read-only container mount may still be editable from the host.
- **Permission errors** — Run the installer as the account that owns the configuration. For a custom container user, use `docker compose exec --user UID:GID sillytavern node …` with the actual numeric IDs. Avoid broadening file permissions.
- **Already installed on 1.10.2 or earlier** — Update Chat Queue in Extension Manager before copying the new command. Rerunning it can enable the worker even if the plugin files are already current.

[View the Docker setup guide](docs/docker-setup.png)

### Manual setup

Choose **Manual (no terminal)**. Use a file manager on the server or your hosting panel. You need access to the plugins folder, the active configuration file and a restart control. SillyTavern still uses its own Node.js runtime.

**1. Locate the files.** If you used Extension Manager, open the folder shown in the guide. You already have the matching server files.

| Installation scope | Folder containing the server files |
| --- | --- |
| Just for me | `data/<your-profile>/extensions/sillytavern-chat-queue/server/` |
| All users, standard | `public/scripts/extensions/third-party/sillytavern-chat-queue/server/` |
| All users, Docker host | `extensions/sillytavern-chat-queue/server/` in the default layout. Use your actual mount name. |

The default profile is `default-user`. On a shared server, the owner should use their own trusted checkout or the matching release archive.

**Using the ZIP instead?** Open [release 1.13.0](https://github.com/nguyenDalex/sillytavern-chat-queue/releases/tag/v1.13.0), select **Source code (zip)** and extract it. Open the extracted `sillytavern-chat-queue-1.13.0/` folder. Use the same version for both components. GitHub includes both `client/` and `server/` in this archive.

**2. Copy the files.** Create `plugins/ChatQueue/` and copy the **contents** of `server/` into it. If Extension Manager already installed the browser extension, skip the client copy. For a standalone ZIP install, copy the **contents** of `client/` into `public/scripts/extensions/third-party/ChatQueue/` or your Docker host’s `extensions/ChatQueue/`.

Check the final paths. An extra `server/` or `client/` level prevents loading.

```text
plugins/ChatQueue/index.mjs
public/scripts/extensions/third-party/ChatQueue/manifest.json   (standalone client)
```

**3. Enable and restart.** Back up the active `config.yaml` (usually `config/config.yaml` on Docker). Review every plugin in `plugins/` first. Change the existing `enableServerPlugins: false` line to `enableServerPlugins: true` if needed, keep `backups.chat.checkIntegrity` enabled and save the file. Restart SillyTavern or the container from your control panel. Leave the guide open for verification or refresh and check **Options → Diagnostics**. Both versions should read **1.13.0**.

[View the manual setup guide](docs/manual-setup.png)

#### Docker folders

For a Compose project in `/silly`, the usual host destination is `/silly/plugins/ChatQueue/`. Follow your actual volume mappings. A host folder named `extension` works if it maps to the same container destination as `extensions` below.

```yaml
volumes:
  - ./config:/home/node/app/config
  - ./data:/home/node/app/data
  - ./extensions:/home/node/app/public/scripts/extensions/third-party
  - ./plugins:/home/node/app/plugins
```

<details>
<summary>Using the command-line installer from a source ZIP?</summary>

With Node.js on the host, open the extracted folder containing `install.mjs`. Run `node install.mjs "/path/to/SillyTavern" server` for the plugin alone, or replace `server` with `both` for a standalone install. Use the path containing `server.js` or the Compose folder containing the standard `extensions/` and `plugins/` mounts. Review the preview, approve with **yes** and follow step 3 above. These commands leave configuration unchanged.

</details>

### Try it

With the queue running, open a disposable saved character chat, type a short message and press **Enter**. Wait for **Queued** or **Generating** above the composer before closing the tab. Reopen the chat to see your message and the saved response together. For more controls, see the [mobile and keyboard guide](docs/usage.md#keyboard-and-mobile).

## Update or remove

**Before upgrading from a version older than 1.9.0**, copy any cancelled drafts you want to keep. The first startup removes old history previews and cancelled draft text for all accounts. Existing recovery items without a deadline get the default 24-hour window. Rolling back the plugin cannot restore removed text.

Wait for the queue to finish and back up your chats before updating. Chat Queue compares the installed versions locally when SillyTavern loads and when you open the queue. It does not check GitHub for releases. If both components are on the same older version, start the update in **Manage extensions** or download the [matching source ZIP](#manual-setup).

**Server plugin update required** — Open the queue circle and choose **View update instructions**. Administrators with a recognized Extension Manager installation can also choose **Copy update command** and pick **Standard** or **Docker Compose**. Run the command as the server owner in the SillyTavern folder for Standard or the Compose folder for Docker. Review the preview, type `yes` and restart SillyTavern. The browser cannot run the command or restart the server. Leave the guide open for [automatic verification](docs/usage.md#updating-the-server-plugin).

**Browser extension update required** — Refresh first. If the server is still newer, update the browser extension in **Manage extensions** or replace the manual browser copy with the matching release. Refresh again.

- **Standard or Docker Compose** — Update the browser files in **Manage extensions**. Rerun the [Standard](#standard) or [Compose](#docker-compose) server command, restart and refresh. Check both versions in **Options → Diagnostics**.
- **Manual copies** — Update the browser extension in the manager or download the matching GitHub source ZIP. Stop SillyTavern, move the old manually copied folders outside the plugin and extension directories, and repeat [Manual setup](#manual-setup). Keep the old copies for manual rollback. Updating the browser alone leaves the copied server files at their previous version.
- **ZIP installed by command** — Repeat the installer command from the newly extracted source. Keep using the same method so the installer can recognize its own folders and backups.
- **Switching from ZIP to the manager** — Move the old browser folder `public/scripts/extensions/third-party/ChatQueue` (Compose host `extensions/ChatQueue`) outside the extensions directory, refresh and use the Git URL above. Keep the installed server folder and queue database. The server command updates the existing installer-managed plugin.

### Uninstall or roll back

Finish or cancel pending jobs and save any review text first. Use the **same installer path and component** you installed with. For **Standard and Docker Compose**, replace the final `--configure` with `--uninstall` or `--rollback`. Review the preview, type **yes** and restart. Use your original installation scope. The examples assume the default profile.

**Docker Compose** — Run from your Compose folder. Choose one command.

```sh
docker compose exec sillytavern node ./data/default-user/extensions/sillytavern-chat-queue/install.mjs . server --uninstall
```

```sh
docker compose exec sillytavern node ./data/default-user/extensions/sillytavern-chat-queue/install.mjs . server --rollback
```

For guided installs from 1.10.3 onward, rollback reads `config/.chat-queue-backups/`. Before the first guided change, older in-container records remain under `/home/node/app/backups/chat-queue/` if that directory survived container replacement. For installs made with the old host command, run that original command on the host with the appropriate option.

**Standard** — Run from your SillyTavern folder.

**Remove the server plugin**

```sh
node ./data/default-user/extensions/sillytavern-chat-queue/install.mjs . server --uninstall
```

**Undo the last install, update or uninstall for that component**

```sh
node ./data/default-user/extensions/sillytavern-chat-queue/install.mjs . server --rollback
```

For a ZIP installed by command, run `node install.mjs "/path/to/SillyTavern" both --uninstall` or use `--rollback` instead. Use `client` or `server` for a single-component operation. Add `--dry-run` to preview any command. Review the terminal prompt, type **yes** to apply, then restart SillyTavern for server changes.

- **Uninstall** preserves chats, the queue database and the shared server plugin switch. For a manager installation, remove the browser extension separately in **Manage extensions**, after running the server command. Removing only the browser extension leaves the worker running.
- **Rollback** uses the newest available backup for the specified component from version 1.8.0 onward. Undoing a fresh installation removes the installed files. If setup changed the plugin switch, rollback restores that setting only when the configuration is unchanged and no other plugins would be affected. Later edits or an invalid backup stop the operation. The extension manager controls browser updates separately.
- **Manual copies** without an installer marker are left alone. To remove them, move the corresponding `ChatQueue` directories outside the extension and plugin folders and restart.
- Keep `backups/chat-queue/` and configuration backups private. Recovery restores program files and the setup change only. It leaves `data/_chat-queue/` intact, including any private prompts and replies. See [storage and access](docs/usage.md#storage-and-access).

### Security approach

We use [zero-trust principles](SECURITY.md#setup-and-recovery) to limit what setup changes. The browser checks status, the server owner approves local changes, and the installer checks again for edits before it writes. The plugin still runs with SillyTavern’s permissions. Review the source before running any installer. Releases are currently unsigned.

## Support

If the queue is offline, open **Options → Diagnostics** and choose **Run checks**. Open **Privacy overview** to see how the queue handles your data. Choose **Preview report** to review the exact versions and check results before using **Copy diagnostics** for a bug report. Keep private chat content, server logs and the queue database out of public issues.

[Security and private reporting](SECURITY.md) · [Contributing and testing](CONTRIBUTING.md)

## License

SillyTavern Chat Queue is an independent extension by [@nguyenDalex](https://github.com/nguyenDalex). It uses the [GNU Affero General Public License version 3](LICENSE), matching [SillyTavern](https://github.com/SillyTavern/SillyTavern/blob/release/LICENSE).
