# SillyTavern Chat Queue

Queue messages across character chats, close your browser and come back to saved replies. SillyTavern generates one response at a time and saves it in the original chat, including any extra swipes you requested.

**Keep SillyTavern, your local model server and the host computer running.** Once the queue accepts a message, you can close every browser tab.

[Install](#install) · [Requirements](#requirements) · [User guide](docs/usage.md) · [Troubleshooting](docs/usage.md#queue-diagnostics) · [Changelog](CHANGELOG.md)

![Choose three extra swipes, queue three chats, close the browser and return to four choices in the first chat](docs/demo.gif)

[Desktop queue](docs/queue.png) · [Mobile queue](docs/mobile.png) · [Paused queue](docs/paused.png) · [History](docs/history.png) · [Clear history tooltip](docs/mobile-info.png)

## Using the queue

| To do this | Use this control |
| --- | --- |
| Queue a new message | Press **Enter** or choose **Queue**. Each job remembers the selected model and saved connection. **Shift+Enter** adds a line. |
| Queue extra swipes | Open the [arrow beside Queue](docs/extra.png) and choose 0–9 extra swipes. **Queue +3** gives you the first response and three alternatives in one turn. |
| Add swipes to a saved reply | Open the **wand** beside the composer and select [Queue swipes for last reply](docs/last-reply.png). Choose 1–10 extra swipes. The current selection stays in place. |
| Check progress | Open the **numbered circle** to see pending jobs and [time estimates](docs/usage.md#time-estimates). Select a row to open its chat. |
| Start a batch later | Choose **Pause**, queue messages in different chats, then choose **Resume**. You can [edit or reorder](docs/usage.md#editing-and-reordering) waiting messages. |

**History** shows completed and cancelled entries. A blue dot marks an unread reply, already saved in its original chat. Open the chat to clear its dot, or choose **Mark all read** to clear every dot.

**Clear history** removes entries and cancelled drafts. It keeps your chats, saved messages and pending jobs. Hover over or tap **ⓘ** for a reminder.

If a chat changes during generation, check [Needs review](docs/usage.md#recovery) for an unsaved response.

## Requirements

| Component | Supported setup |
| --- | --- |
| SillyTavern | One server process on 1.19.x. Tested on 1.19.1 with native Node.js and Docker. |
| Node.js | Built-in SQLite. Use Node 22.13+ on the 22.x line, 24 or 26. The extension has no runtime npm dependencies. |
| Model | A saved **Custom Chat Completion** connection to a local OpenAI-compatible HTTP endpoint on `127.0.0.1`, `localhost` or `host.docker.internal`. |
| Chats | Saved one-to-one text chats. One pending request per chat, up to 20 active per account. |

SillyTavern must accept local HTTP requests on `127.0.0.1`. It checks the SillyTavern version and wraps the native chat save handler in memory. Use the native Send button for groups, files, slash commands and tools. See [connection and generation limits](docs/usage.md#compatibility) before installing.

## Install

**Docker is optional.** The installer sets up both the browser extension and the server plugin. SillyTavern’s Extensions menu alone cannot install the server plugin that processes the queue after you close the browser.

Finish any queued work, back up your chats and disable other background generation extensions. Review the [plugin](server/index.mjs) before enabling [server plugins](https://docs.sillytavern.app/for-contributors/server-plugins/), which run with SillyTavern’s file access.

1. In SillyTavern’s `config.yaml`, set `enableServerPlugins: true` and keep `backups.chat.checkIntegrity` enabled.
2. Extract the repository ZIP outside SillyTavern. Open a terminal in the folder containing `install.mjs`. Replace the example path with your SillyTavern folder, the one containing `server.js`.

   ```sh
   node install.mjs "/path/to/SillyTavern"
   ```

3. Restart SillyTavern as usual and refresh the page. Select your local **Custom Chat Completion** model. Click the numbered circle, then the **gear** to [check the installation](docs/usage.md#queue-diagnostics).

On a standard installation, the installer copies both components into `public/scripts/extensions/third-party/ChatQueue` and `plugins/ChatQueue`. It leaves your configuration and chats alone. You can also copy the contents of `client/` and `server/` into those two directories manually. Maintain manual installations the same way.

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

The installer uses Node.js on the host. The running container needs Node.js with built-in SQLite. Restart the service from the Compose directory with `docker compose restart sillytavern` (adjust the service name if necessary). Refresh and check the gear as in step 3. For other layouts, copy the components manually into the corresponding mounted folders.

</details>

### Try it

With the queue running, open a disposable saved character chat, type a short message and press **Enter**. Wait for **Queued** or **Generating** above the composer before closing the tab. Reopen the chat to see your message and the saved response together. For more controls, see the [mobile and keyboard guide](docs/usage.md#keyboard-and-mobile).

## Update or remove

To update, wait for the queue to finish, back up your data, get the new source and repeat steps 2 and 3. The installer recognizes its own previous installations by a marker file. For a browser-only update, append `client` to the install command and refresh the page.

To remove the extension, finish or cancel pending work and save any review text. Disable the extension, move both `ChatQueue` directories outside SillyTavern’s extension and plugin folders, then restart SillyTavern. Disabling just the browser extension leaves the server worker running. The queue database remains in `data/_chat-queue/` and can contain private prompts and replies. See [storage and access](docs/usage.md#storage-and-access).

## Support

If the queue is offline, open the **gear** and choose **Run checks**. Use **Copy diagnostics** to share versions and check results with a bug report. Keep private chat content, server logs and the queue database out of public issues.

[Security and private reporting](SECURITY.md) · [Contributing and testing](CONTRIBUTING.md)

## License

SillyTavern Chat Queue is an independent extension by [@nguyenDalex](https://github.com/nguyenDalex). It uses the [GNU Affero General Public License version 3](LICENSE), matching [SillyTavern](https://github.com/SillyTavern/SillyTavern/blob/release/LICENSE).
