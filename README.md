# SillyTavern Chat Queue

Queue a message in one character chat, switch to another and queue the next. Once the server accepts a message, you can close every browser tab. The server runs one generation at a time and saves each message and reply together in its original chat. Keep SillyTavern, the model and the host computer running.

**SillyTavern Chat Queue has two components.** The browser extension builds the prompt and shows progress. The server plugin runs the queue and writes the replies. Installing a URL from SillyTavern’s Extensions menu alone will leave the server component missing.

## What you can do

- Press **Enter** or choose **Queue**. Each job remembers the selected model and local connection.
- Choose **1–10 replies** for a new message. Selecting **4 replies** saves the first answer and three native swipes in one assistant message. Queue a separate batch in each chat.
- Open the numbered circle to track progress, jump to a chat or see unread replies.
- Choose **Add swipes** to generate 1–10 alternatives for the latest saved reply. Use SillyTavern’s arrows to browse them.
- See [estimated time remaining](docs/usage.md#time-estimates) for each item and the whole queue.
- Pause, edit, cancel or reorder waiting messages with touch, a mouse or arrow buttons.
- Review an unsaved answer if the chat changes while a reply is running.

[Usage, mobile controls and recovery](docs/usage.md) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md) · [Changes](CHANGELOG.md)

## Requirements

| Component | Supported setup |
| --- | --- |
| SillyTavern | One server process on 1.19.x. Tested on 1.19.1 in Docker. |
| Node.js | Built-in SQLite. Use Node 22.13+ on the 22.x line, 24 or 26. No npm packages are required. |
| Model | A saved **Custom Chat Completion** connection to a local OpenAI-compatible HTTP server reachable from SillyTavern. |
| Chats | Saved one-to-one text chats. One pending request per chat, up to 20 active per account. |

The server adapter checks the SillyTavern version and wraps the native chat save handler in memory. Use the native Send button for groups, files, slash commands and tools. See [connection and generation limits](docs/usage.md#compatibility) before installing.

## Install with Docker Compose

1. Back up your chats and review the [server plugin](server/index.mjs). [SillyTavern server plugins](https://docs.sillytavern.app/for-contributors/server-plugins/) run with the server’s file access. Disable other background generation extensions.
2. Download and extract the repository or clone it outside the SillyTavern mounts. Run the commands below from the directory containing `install.mjs`.
3. Check the host directories in your Compose file. The installer expects the following layout under one directory. Preserve your existing mounts and data.

   ```yaml
   volumes:
     - ./config:/home/node/app/config
     - ./data:/home/node/app/data
     - ./extensions:/home/node/app/public/scripts/extensions/third-party
     - ./plugins:/home/node/app/plugins
   ```

4. In SillyTavern’s `config/config.yaml`, set `enableServerPlugins: true` and keep `backups.chat.checkIntegrity` enabled. Make sure both the host running the installer and the container have a compatible Node.js version.
5. With the queue idle, replace the example path with the directory containing your Compose file, `extensions/` and `plugins/`. If your service has a different name, replace `sillytavern` in the restart command.

   ```sh
   SITE="/path/to/sillytavern"
   npm test
   node install.mjs "$SITE" both
   (cd "$SITE" && docker compose restart sillytavern)
   ```

6. Refresh SillyTavern. Look for `[chat-queue] Ready` in the server log and a numbered circle in the top bar. Open a disposable saved chat, queue a short message and wait for **Queued** or **Generating** before closing the tab. Reopen the chat to verify the saved pair.

The installer writes to `extensions/ChatQueue` and `plugins/ChatQueue` and uses an installation marker to recognize existing copies. It leaves configuration and chat files alone. For a different mount layout, copy the contents of `client/` and `server/` to the corresponding ChatQueue directories manually. Maintain manual installations the same way.

## Update or remove

To update, wait for the queue to finish, back up the data volume, get the new source and repeat step 5. For a browser-only update, replace `both` with `client` and refresh the page.

To remove, finish or cancel pending work and save any review text. Disable the extension, move both ChatQueue directories outside the mounts and restart SillyTavern. Disabling just the browser extension leaves the server worker running. The queue database remains in `data/_chat-queue/` and can contain private prompts and replies. See [storage and access](docs/usage.md#storage-and-access).

## License

SillyTavern Chat Queue is an independent extension by [@nguyenDalex](https://github.com/nguyenDalex). It uses the [GNU Affero General Public License version 3](LICENSE), matching [SillyTavern](https://github.com/SillyTavern/SillyTavern/blob/release/LICENSE).
