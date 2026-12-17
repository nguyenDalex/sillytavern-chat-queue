# SillyTavern Chat Queue

Queue a message in one character chat, switch to another and queue the next. Once the server accepts a message, you can close every browser tab. The server runs one generation at a time and saves each message and reply together in its original chat. Keep SillyTavern, the model and the host computer running.

**SillyTavern Chat Queue has two components.** The browser extension builds the prompt and shows progress. The server plugin runs the queue and writes the replies. Installing a URL from SillyTavern’s Extensions menu alone will leave the server component missing.

![Queue three chats, close the browser and return to four native choices in the first chat](docs/demo.gif)

[Install](#install) · [Check your setup](docs/usage.md#queue-diagnostics) · [Desktop](docs/queue.png) · [Mobile](docs/mobile.png) · [Swipe picker](docs/extra.png)

## What you can do

- Press **Enter** or choose **Queue**. Each job remembers the selected model and local connection.
- Open the arrow beside **Queue** to select **0–9 extra swipes** for a new message. **Queue +3** saves the first response and three alternatives in one turn.
- Open the numbered circle to track progress, jump to a chat or see unread replies.
- Use the wand menu’s **Queue swipes for last reply** to generate 1–10 alternatives for the latest saved reply. Use SillyTavern’s arrows to browse them.
- See [estimated time remaining](docs/usage.md#time-estimates) for each item and the whole queue.
- Select **Pause** to queue messages across chats now and **Resume** to run them later. Edit, cancel or reorder waiting messages.
- Review an unsaved answer if the chat changes while a reply is running.

[Usage, mobile controls and recovery](docs/usage.md) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md) · [Changes](CHANGELOG.md)

## Requirements

| Component | Supported setup |
| --- | --- |
| SillyTavern | One server process on 1.19.x. Tested on 1.19.1 with native Node.js and Docker. |
| Node.js | Built-in SQLite. Use Node 22.13+ on the 22.x line, 24 or 26. No npm packages are required. |
| Model | A saved **Custom Chat Completion** connection to a local OpenAI-compatible HTTP server reachable from SillyTavern. |
| Chats | Saved one-to-one text chats. One pending request per chat, up to 20 active per account. |

The server adapter checks the SillyTavern version and wraps the native chat save handler in memory. Use the native Send button for groups, files, slash commands and tools. See [connection and generation limits](docs/usage.md#compatibility) before installing.

## Install

**Docker is optional.** For a standard SillyTavern install, use the folder containing `server.js`. Back up your chats, finish any queued work and disable other background generation extensions. Review the [plugin](server/index.mjs) before enabling [server plugins](https://docs.sillytavern.app/for-contributors/server-plugins/), which run with SillyTavern’s file access.

1. In SillyTavern’s `config.yaml`, set `enableServerPlugins: true` and keep `backups.chat.checkIntegrity` enabled.
2. Download and extract this repository outside SillyTavern. Open a terminal in the extracted folder and replace the example path with your SillyTavern folder.

   ```sh
   node install.mjs "/path/to/SillyTavern"
   ```

3. Restart SillyTavern as usual and refresh the page. Select your local **Custom Chat Completion** model. Click the numbered circle, then the **gear** to [check the installation](docs/usage.md#queue-diagnostics).

The installer copies both components into `public/scripts/extensions/third-party/ChatQueue` and `plugins/ChatQueue`. It leaves your configuration and chats alone. You can also copy the contents of `client/` and `server/` into those two directories manually. Maintain manual installations the same way.

<details>
<summary>Using Docker Compose?</summary>

Use `config/config.yaml` on the host for step 1. In step 2, pass the host directory containing the `extensions/` and `plugins/` mounts. The installer recognizes this layout when there is no `server.js` in that directory. Check your existing mounts before installing. A typical layout is

```yaml
volumes:
  - ./config:/home/node/app/config
  - ./data:/home/node/app/data
  - ./extensions:/home/node/app/public/scripts/extensions/third-party
  - ./plugins:/home/node/app/plugins
```

The installer uses Node.js on the host. The running container needs Node.js with built-in SQLite. Restart the service from the Compose directory with `docker compose restart sillytavern` (adjust the service name if necessary). Refresh and check the gear as in step 3. For other layouts, copy the components manually into the corresponding mounted folders.

</details>

**First run** — Open a disposable saved character chat, type a short message and press **Enter**. Wait for **Queued** or **Generating** before closing the tab. Reopen the chat to see your message and the saved response.

## Update or remove

To update, wait for the queue to finish, back up your data, get the new source and repeat steps 2 and 3. The installer recognizes its own previous installations by a marker file. For a browser-only update, append `client` to the install command and refresh the page.

To remove, finish or cancel pending work and save any review text. Disable the extension, move both ChatQueue directories outside the mounts and restart SillyTavern. Disabling just the browser extension leaves the server worker running. The queue database remains in `data/_chat-queue/` and can contain private prompts and replies. See [storage and access](docs/usage.md#storage-and-access).

## License

SillyTavern Chat Queue is an independent extension by [@nguyenDalex](https://github.com/nguyenDalex). It uses the [GNU Affero General Public License version 3](LICENSE), matching [SillyTavern](https://github.com/SillyTavern/SillyTavern/blob/release/LICENSE).
