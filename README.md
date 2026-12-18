# SillyTavern Chat Queue

Queue messages across character chats, close your browser and come back to saved replies. SillyTavern generates one response at a time and saves it in the original chat, including any extra swipes you requested.

**Keep SillyTavern, your local model server and the host computer running.** Once the queue accepts a message, you can close every browser tab.

[Install](#install) · [Privacy](#where-your-chats-go) · [Requirements](#requirements) · [User guide](docs/usage.md) · [Troubleshooting](docs/usage.md#queue-diagnostics) · [Changelog](CHANGELOG.md)

![Choose three extra swipes, queue three chats, close the browser and return to four choices in the first chat](docs/demo.gif)

[Desktop queue](docs/queue.png) · [Mobile queue](docs/mobile.png) · [Paused queue](docs/paused.png) · [History](docs/history.png) · [Clear history tooltip](docs/mobile-info.png)

## Where your chats go

**Chat Queue runs inside your own SillyTavern server.** It sends no chat content to GitHub or the developer and collects no analytics. You choose when to update from GitHub.

**Chat Queue has its own local SQLite database** (`data/_chat-queue/jobs.sqlite` by default). It stores prompts, including chat context, and unsaved replies in plain text so jobs can continue with the browser closed. There is no separate Chat Queue cloud service.

- **Temporary message storage is the default.** After the last successful save of a job, the original SillyTavern chat keeps the message, reply and swipes. The queue discards the model prompt and all message text. With first replies first, the queue keeps the original prompt until the remaining swipes finish or you stop the job. Cancelling a draft discards its text immediately. History keeps up to 20 entries per account with details such as chat names, model and timing, without message previews.
- **Recovery defaults to 24 hours.** Under **Options → Diagnostics**, set **Recovery window** to **1 hour**, **24 hours**, **7 days** or **Until dismissed**. This applies to future failures, interruptions and replies needing review across your devices. The last option keeps unsaved text indefinitely until you resolve or remove it. Pending work stays available while paused.
- **History retention** defaults to **Latest 20**. Choose **1 hour**, **24 hours**, **7 days** or **30 days** to expire older entries. Confirm **No history** to clear existing entries, including unread ones, and skip future completed and cancelled entries. Saved chats, recovery items, pending work and separate timing samples stay intact.
- **Options → Diagnostics → Estimated queue storage** shows counts and sizes for pending jobs, recovery items with unsaved text and history. These figures refresh every five seconds while the Diagnostics tab is visible. Automatic cleanup follows your recovery and history settings. Choose **Clear data now** to clean up manually. Confirm to remove your history, unsaved recovery items and timing samples. Saved chats, pending jobs and settings stay intact. [Storage and cleanup details](docs/usage.md#storage-and-access).
- **At the model** — Your configured model service receives the prompt. If that service forwards requests to a cloud provider, the provider can receive it too. Check your model service’s settings if you need local-only processing.

## Using the queue

| To do this | Use this control |
| --- | --- |
| Queue a new message | Press **Enter** or choose **Queue**. Each job remembers the selected model and saved connection. **Shift+Enter** adds a line. |
| Queue extra swipes | Open the [arrow beside Queue](docs/extra.png) and choose 0–9 extra swipes. **Queue +3** gives you the first response and three alternatives in one turn. |
| Add swipes to a saved reply | Open the **wand** beside the composer and select [Queue swipes for last reply](docs/last-reply.png). Choose 1–10 extra swipes. The current selection stays in place. |
| Adjust swipes | Select the stacked layers on a waiting or running item. Choose the total extra swipes for this job. |
| Prioritize a chat | Choose **Generate next** (⇈) to move it ahead of the remaining generations. |
| Read replies sooner | Choose **Options → First replies first** to save a reply for each chat before generating extra swipes in rounds. |
| Check progress | Open the **numbered circle** to see pending jobs, [time remaining and the estimated finish time](docs/usage.md#time-estimates). Select a row to open its chat. |
| Start a batch later | Choose **Pause**, then queue messages in different chats. Choose **Resume** to start now or use the [arrow beside Resume](docs/schedule.png) to schedule a start. You can [edit or reorder](docs/usage.md#editing-and-reordering) waiting messages. |

Open **Options** at the bottom of the queue to choose the generation order or enable retries for temporary connection failures. **Complete each chat** is the default.

[Scheduled starts](docs/usage.md#schedule) work with the browser closed. After a server restart, reopen SillyTavern once to reconnect.

**History** shows completed and cancelled entries. A blue dot marks an unread reply, already saved in its original chat. Open the chat to clear its dot, or choose **Mark all read** to clear every dot.

**Clear history** removes only History entries. It keeps your chats, saved messages and pending jobs. Hover over or tap **ⓘ** for a reminder.

If a chat changes during generation, check [Needs review](docs/usage.md#recovery) for an unsaved response.

## Requirements

| Component | Supported setup |
| --- | --- |
| SillyTavern | One server process on 1.19.x. Tested on 1.19.1 with native Node.js and Docker. |
| Node.js | Built-in SQLite. Use Node 22.13+ on the 22.x line, 24 or 26. Docker Compose users can use the Node.js runtime in the SillyTavern image. The extension has no runtime npm dependencies. |
| Model | A saved **Custom Chat Completion** connection to a local OpenAI-compatible HTTP endpoint on `127.0.0.1`, `localhost` or `host.docker.internal`. |
| Chats | Saved one-to-one text chats. One pending request per chat, up to 20 active per account. |

SillyTavern must accept local HTTP requests on `127.0.0.1`. The plugin checks the SillyTavern version and wraps the native chat save handler in memory. Use the native Send button for groups, files, slash commands and tools. See [connection and generation limits](docs/usage.md#compatibility) before installing.

## Install

Use **Extensions → Install extension** in SillyTavern 1.19.x. Paste this Git URL and leave the branch field empty.

```text
https://github.com/nguyenDalex/sillytavern-chat-queue
```

Choose **Install just for me** or **Install for all users**. The manager installs the browser controls and opens **Set up Chat Queue**. If the guide closes, open the **!** circle and choose **Set up server plugin**. You can keep using normal Send and Enter until the queue first connects.

Choose **Standard** for a native installation or **Docker Compose** for a [mounted host installation](#docker-compose). Reopen the instructions any time from **Options → Diagnostics → Setup guide**. The guide warns about BackgroundGen and multiple Chat Queue browser copies. [Resolve installation conflicts](docs/usage.md#installation-conflicts).

**Already using the ZIP?** Follow [Update or remove](#update-or-remove) to avoid loading the browser extension twice. The older 1.6.3 beta ZIP uses [manual setup](#manual-setup).

### Linux and other standard installations

1. Back up your chats, finish any queued work and disable other background generation extensions. Review the [installer](install.mjs), [configuration change](configure.mjs) and [plugin](server/). [Server plugins](https://docs.sillytavern.app/for-contributors/server-plugins/) run with SillyTavern’s file access.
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

![Setup guide showing the default profile command and Verify setup](docs/setup.png)

The command installs only `plugins/ChatQueue`. If server plugins are off, it saves the original configuration under `backups/config-before-chat-queue-*.yaml` and changes only `enableServerPlugins`. It leaves your chats alone. Running it again previews any updates. An identical install makes no changes. The browser cannot run this command or restart the server.

**If setup stops**, read the terminal message. Keep `backups.chat.checkIntegrity` enabled. When other plugins are present and currently disabled, review everything in `plugins/` before enabling server plugins yourself. The setting affects **all** plugins. If you share a server, the owner should install from their own trusted copy. Never run an installer from someone else's profile.

### Docker Compose

**No host Node.js installation is required for Extension Manager installs.** The setup command uses Node.js inside the running SillyTavern container. If an older guide shows a command starting with `node` and the host says `node: command not found`, use the commands below.

1. Open a terminal in the folder containing your Compose file (for example, `/silly`). Run `docker compose ps --services`. If your running service has another name, replace `sillytavern` in both commands.
2. Review all plugins and back up the mounted configuration. In `config/config.yaml`, check that `enableServerPlugins` and `backups.chat.checkIntegrity` are true. Enabling plugins affects every server plugin. Check the [volume mappings](#manual-setup), especially the persistent mount for `/home/node/app/plugins`.
3. Select **Docker Compose** in the setup guide and choose **Copy command**. Run the command for your installation scope from the Compose folder. The examples assume the [standard SillyTavern image and mounts](https://github.com/SillyTavern/SillyTavern/blob/1.19.1/docker/docker-compose.yml).

**Install just for me** (default profile)

```sh
docker compose exec sillytavern node ./data/default-user/extensions/sillytavern-chat-queue/install.mjs . server
```

**Install for all users**

```sh
docker compose exec sillytavern node ./public/scripts/extensions/third-party/sillytavern-chat-queue/install.mjs . server
```

Review the preview and type **yes** to apply. The installer leaves configuration unchanged. After installation, restart the service and leave the guide open to verify the worker.

```sh
docker compose restart sillytavern
```

**If the installer cannot be found**, check the installation scope and the volume destinations. The host folder can be named `./extension` or `./extensions` if it maps to `/home/node/app/public/scripts/extensions/third-party`. Keep the container path in the command. For a personal install, use your actual profile handle in place of `default-user`.

**Rollback backups** live under `/home/node/app/backups/chat-queue` for this method. Mount `/home/node/app/backups` if you want them to survive container replacement. If you used the old host command, its backups are in the host Compose folder. Use that original command for those rollbacks.

[View the Docker setup guide](docs/docker-setup.png)

### Manual setup

Use this for Docker, custom data or configuration paths, and ZIP installs. Docker is optional.

1. Review the plugin, back up your chats and set `enableServerPlugins: true` in the active `config.yaml`. Keep `backups.chat.checkIntegrity` enabled.
2. Open a terminal in the trusted checkout or extracted ZIP containing `install.mjs`. Replace the example path with the folder containing SillyTavern’s `server.js`. **If the manager already installed the browser extension**, install just the server component.

   ```sh
   node install.mjs "/path/to/SillyTavern" server
   ```

   For a **standalone ZIP install** without the extension manager, omit `server` to install both components. The installer copies the browser files to `public/scripts/extensions/third-party/ChatQueue` and the plugin to `plugins/ChatQueue`. Without `--configure`, it leaves your configuration alone. You can also copy the contents of `client/` and `server/` into those directories yourself.
3. Review the preview and type **yes** to apply. Restart SillyTavern, refresh and open **Options → Diagnostics** to run checks.

<details>
<summary>Using Docker Compose?</summary>

Use `config/config.yaml` on the host for step 1. In step 2, pass the host directory containing the `extensions/` and `plugins/` mounts. The installer recognizes this layout when there is no `server.js` in that directory. Compare your existing mounts with this example before installing.

```yaml
volumes:
  - ./config:/home/node/app/config
  - ./data:/home/node/app/data
  - ./extensions:/home/node/app/public/scripts/extensions/third-party
  - ./plugins:/home/node/app/plugins
```

This manual ZIP installer uses Node.js on the host. Without host Node.js, use the [Extension Manager instructions](#docker-compose) or copy the contents of `server/` to a new `plugins/ChatQueue/` folder and, for a standalone ZIP, `client/` to a new `extensions/ChatQueue/` folder in the corresponding host mounts. Manual copies do not have installer rollback. The running container needs Node.js with built-in SQLite. Restart the service from the Compose directory with `docker compose restart sillytavern` (adjust the service name if necessary). Refresh and check **Options → Diagnostics** as in step 3. For other layouts, copy the components manually into the corresponding mounted folders.

</details>

### Try it

With the queue running, open a disposable saved character chat, type a short message and press **Enter**. Wait for **Queued** or **Generating** above the composer before closing the tab. Reopen the chat to see your message and the saved response together. For more controls, see the [mobile and keyboard guide](docs/usage.md#keyboard-and-mobile).

## Update or remove

**Before upgrading from a version older than 1.9.0**, copy any cancelled drafts you want to keep. The first startup removes old history previews and cancelled draft text for all accounts. Existing recovery items without a deadline get the default 24-hour window. Rolling back the plugin cannot restore removed text.

Wait for the queue to finish and back up your chats before updating.

- **Manager install** — Use **Manage extensions** to update the browser files. Rerun the server command for your installation type and scope, restart and refresh. For Docker, use the [Compose commands](#docker-compose). **Options → Diagnostics** shows both versions.
- **ZIP install** — Repeat [manual setup](#manual-setup) with the new source. The installer recognizes previous installations by a marker file. It stops at an unrecognized directory.
- **Switching from ZIP to the manager** — Move the old browser folder `public/scripts/extensions/third-party/ChatQueue` (Compose host `extensions/ChatQueue`) outside the extensions directory, refresh and use the Git URL above. Keep the installed server folder and queue database. The server command updates the existing installer-managed plugin.

### Uninstall or roll back

Finish or cancel pending jobs and save any review text first. Use the **same installer path and component** you installed with. For [Docker Compose](#docker-compose), append `--uninstall` or `--rollback` to the same `docker compose exec` command and run it from the Compose folder. For a standard installation, replace `--configure` with **one** of the options below and run the command from your SillyTavern folder. The examples assume the default profile.

**Remove the server plugin**

```sh
node ./data/default-user/extensions/sillytavern-chat-queue/install.mjs . server --uninstall
```

**Undo the last install, update or uninstall for that component**

```sh
node ./data/default-user/extensions/sillytavern-chat-queue/install.mjs . server --rollback
```

For a ZIP installation, run `node install.mjs "/path/to/SillyTavern" both --uninstall` or use `--rollback` instead. Use `client` or `server` for a single-component operation. Add `--dry-run` to preview any command. Review the terminal prompt, type **yes** to apply, then restart SillyTavern for server changes.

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
