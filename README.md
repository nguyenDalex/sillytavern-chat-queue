# SillyTavern Chat Queue

Queue messages across character and group chats, then close your browser. The server generates one reply at a time and saves the results in the original chats.

**Keep the host awake and leave SillyTavern and the model server running.** If you restart SillyTavern, reopen it once to reconnect the queue.

[Install](#install) · [Slash commands](#slash-commands) · [Update](#update-or-remove) · [User guide](docs/usage.md) · [Troubleshooting](#troubleshooting) · [Changelog](CHANGELOG.md)

![Queue chats and close the browser, use a slash command to get three choices, plan group replies, move the queue indicator and retry failed jobs.](docs/demo.gif)

## Requirements

- **SillyTavern 1.19.x** with one server process, local HTTP access on `127.0.0.1` and chat integrity checks enabled.
- **Node.js** 22.13 or later in the 22.x series, 24.x or 26.x. Docker users can use the container’s runtime.
- **Chat Completion → Custom (OpenAI-compatible)** with a saved [local, LAN or Docker model connection](docs/usage.md#model-connections). Use a trusted network. HTTP sends prompts and API keys without encryption.
- **Saved text chats.** Use SillyTavern’s **Send** button for [slash commands](docs/usage.md#slash-commands), attachments and [tools](docs/usage.md#compatibility).

## Install

Install both the browser extension and the server plugin. If you share a server, ask its owner to [install the plugin](docs/install.md).

### 1. Install the browser extension

In SillyTavern, select **Extensions → Install extension**. Paste this URL, leave the branch blank and choose who can use the extension.

```text
https://github.com/nguyenDalex/sillytavern-chat-queue
```

### 2. Install the server plugin

In **Set up Chat Queue**, choose the method that matches your server. Back up your chats and review every plugin in `plugins/` first. All methods require `enableServerPlugins: true`, which enables every plugin in that folder.

| Method | What to do |
| --- | --- |
| [Standard](docs/install.md#standard) | Run the copied command in the folder containing `server.js`. Review the changes and type `yes`. |
| [Docker Compose](docs/install.md#docker-compose) | Run the copied command in your Compose folder. Review the changes and type `yes`. The container supplies Node.js. |
| [Manual setup](docs/install.md#manual-setup) | Copy the contents of `server/` into `plugins/ChatQueue/`. Set `enableServerPlugins: true` in the active `config.yaml`. This method also supports the [GitHub source ZIP](https://github.com/nguyenDalex/sillytavern-chat-queue/releases/latest). |

The Standard and Docker Compose installers can back up the configuration and enable plugins after confirmation. **Restart SillyTavern** and leave the setup guide open to verify the installation.

## Try it

1. Open a saved character or group chat. Type a message and press **Enter** or select **Queue**.
2. Wait for **Queued** or **Generating** above the message box. You can now queue another chat or close the browser.
3. Open the **numbered circle** to check progress. Select a row to open its chat. A blue dot marks an unread reply.

By default, the circle floats over the chat if the toolbar is hidden or too narrow. Use [Options → Display](docs/usage.md#queue-indicator) to move it or [show progress above the message box](docs/above-message.png).

You can queue one job per chat and up to 20 active jobs per account. Each job uses the model and connection selected when you queued it. In a group, each speaker sees the replies that came before theirs.

### Slash commands

In a character chat, paste this command and press SillyTavern’s **Send** button.

```text
/chatqueue-send swipes=2 What can we see tonight?
```

You’ll get [one reply and two extra swipes](docs/command-result.png). SillyTavern runs the command in your browser. Once you see **Queued** or **Generating**, you can close every tab.

Type `/chatqueue` to see the suggestions. Send it to open the list. Use `/chatqueue-status` to check progress.

![SillyTavern autocomplete showing all seven Chat Queue commands above the message box.](docs/commands.png)

[Command reference](docs/usage.md#slash-commands) · [Quick Replies and STscript](docs/usage.md#quick-replies-and-stscript)

### Continue a group chat

If Auto Mode is on, [turn it off above the message box](docs/group-auto.png) and let the current reply finish.

- **One reply** — Leave the message box empty and select **Queue**. Manual groups ask you to choose a speaker.
- **Plan 1–10 replies** — Open the arrow beside **Queue**, with or without a draft. Choose a count, then accept the suggested order or tap speakers in order. Review the preview and confirm.

The order applies to this job only. With four replies and two speakers, Rowan and Piper each take two turns.

[Group options](docs/group-options.png) · [Progress in the queue](docs/group-progress.png)

[Group chat guide](docs/usage.md#group-chats) · [Add extra swipes](docs/usage.md#adding-swipes) · [Edit or reorder jobs](docs/usage.md#editing-and-reordering) · [Schedule a start](docs/usage.md#schedule) · [Recover from outages](docs/usage.md#queue-protection)

## Update or remove

Finish pending jobs and back up your chats. **Manage extensions** updates only the browser extension.

1. Update the extension and refresh SillyTavern.
2. If the queue shows a version mismatch, select **View update instructions**. Update the server plugin and restart SillyTavern.
3. Check **Options → Diagnostics** for any remaining update warnings.

**Upgrading to 1.15.0** — With server plugin 1.14.1 through 1.14.3, update just the browser extension and refresh. You can leave the server running.

[Update by installation method](docs/install.md#update-or-remove) · [Uninstall or roll back](docs/install.md#uninstall-or-roll-back)

## Privacy

The queue temporarily stores prompts, chat context and unsaved replies in plain text in `data/_chat-queue/jobs.sqlite` on your server. The queue removes the job’s text after the final save or cancellation. Failed or interrupted jobs and replies awaiting review have a 24-hour recovery window by default.

**Clear history** removes completed and cancelled entries. Saved chats and pending jobs stay intact. Use **Options → Diagnostics** to [change retention or clear recovery data](docs/usage.md#storage-and-access).

## Troubleshooting

Choose **Options → Diagnostics → Run checks**. If setup fails, check [installation conflicts](docs/usage.md#installation-conflicts) and [diagnostic messages](docs/usage.md#queue-diagnostics). Review the diagnostics report before sharing it. Keep chat data, logs and database files private.

[Security](SECURITY.md) · [Contributing](CONTRIBUTING.md) · [Code of conduct](CODE_OF_CONDUCT.md) · [AGPL-3.0 license](LICENSE) · [Author @nguyenDalex](https://github.com/nguyenDalex)
