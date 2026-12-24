# Install and maintain SillyTavern Chat Queue

[Requirements](../README.md#requirements) · [Standard](#standard) · [Docker Compose](#docker-compose) · [Manual setup](#manual-setup) · [Update](#update-or-remove) · [Uninstall or roll back](#uninstall-or-roll-back)

The browser extension adds the queue controls. The server plugin generates and saves replies after you close the browser. Install both components on the same SillyTavern server.

## Before you start

- Finish pending jobs and back up your chats. For an existing installation, follow [Update or remove](#update-or-remove).
- Releases are unsigned. Review the [server code](../server/), [installer](../install.mjs) and [configuration changes](../configure.mjs). Server plugins run with SillyTavern’s file permissions. Only run commands from a trusted copy you control.
- Review **every plugin** in `plugins/` before enabling `enableServerPlugins: true`. This setting enables them all. Keep `backups.chat.checkIntegrity` enabled.
- [Resolve conflicts with BackgroundGen or duplicate installations](usage.md#installation-conflicts).

## Install the browser extension

1. In SillyTavern, choose **Extensions → Install extension**. Paste the following URL and leave the branch field empty.

   ```text
   https://github.com/nguyenDalex/sillytavern-chat-queue
   ```

2. Choose **Install just for me** or **Install for all users**. The manager downloads both components. The server owner must install the plugin separately.
3. In **Set up Chat Queue**, select **Installation type** and follow the matching instructions below. Reopen the guide from the **!** circle or **Options → Diagnostics → Setup guide**.

If you cannot use Extension Manager, follow [Manual setup](#manual-setup) with the GitHub source ZIP.

## Standard

Use this method if you run SillyTavern directly with Node.js.

1. Choose **Standard → Copy command**. Open a terminal in the SillyTavern folder containing `server.js` and `config.yaml`.
2. Run the copied command as the account that runs SillyTavern. Use the command for your installation scope.

   **Install just for me** (default profile)

   ```sh
   node ./data/default-user/extensions/sillytavern-chat-queue/install.mjs . server --configure
   ```

   **Install for all users**

   ```sh
   node ./public/scripts/extensions/third-party/sillytavern-chat-queue/install.mjs . server --configure
   ```

3. Review the files and configuration change. Type `yes` to apply or press Enter to cancel. Add `--dry-run` to preview without a prompt.
4. Restart SillyTavern. Leave the guide open for automatic verification. If your session expired, refresh and sign back in.

If plugins are disabled, the installer backs up `config.yaml` to `backups/config-before-chat-queue-*.yaml` before enabling them. If other plugins would become active, review them first, enable the setting manually and rerun the command.

[View the Standard setup guide](setup.png) · [Verify the installation](#verify-the-installation)

## Docker Compose

The [standard Docker image](https://github.com/SillyTavern/SillyTavern/blob/1.19.1/docker/docker-compose.yml) supplies Node.js. Use writable, persistent [config and plugin mounts](#docker-folders).

### 1. Check your Compose service

Run `docker compose ps --services` in your Compose folder. Replace `sillytavern` below if your service name differs.

### 2. Install and confirm

Choose **Docker Compose → Copy command**. Run the command for your installation scope in the Compose folder. Replace `default-user` with your profile handle if needed.

**Install just for me** (default profile)

```sh
docker compose exec sillytavern node ./data/default-user/extensions/sillytavern-chat-queue/install.mjs . server --configure
```

**Install for all users**

```sh
docker compose exec sillytavern node ./public/scripts/extensions/third-party/sillytavern-chat-queue/install.mjs . server --configure
```

Review the files and proposed change to `enableServerPlugins`. Type `yes` to apply or press Enter to cancel. Add `--dry-run` for a preview.

Keep `./config/.chat-queue-backups/` private. It stores rollback records and the original YAML when the installer changes it. Keep the config and plugin mounts when replacing the container.

### 3. Restart and verify

Run this command in your Compose folder.

```sh
docker compose restart sillytavern
```

Leave the guide open for [verification](#verify-the-installation).

### If automatic setup stops

| Problem | Action |
| --- | --- |
| Worker unreachable | Check `enableServerPlugins: true` in the mounted configuration and confirm `plugins/ChatQueue/index.mjs` exists. Restart the service. |
| Installer missing | Match the installation scope and profile. Check [volume destinations](#docker-folders). Keep the container path even if the host folder is named `extension`. |
| Other plugins present | Review all plugins. If trusted, back up the active `./config/config.yaml`, set `enableServerPlugins: true` and rerun setup. |
| Custom paths, startup overrides or read-only mounts | Use [manual setup](#manual-setup) on the host. Edit the active configuration. |
| Permission denied | Run as the configuration owner. For a custom user, supply numeric IDs with `docker compose exec --user UID:GID sillytavern node …`. |
| Installer from 1.10.2 or earlier | Update the browser extension and copy the new command. |

[View the Docker setup guide](docker-setup.png)

## Manual setup

Use a server file manager or hosting panel with access to files, configuration and restart controls.

### 1. Locate the files

In **Manual (no terminal)**, open the folder shown for your installation.

| Installation scope | Folder containing the server files |
| --- | --- |
| Just for me | `data/<your-profile>/extensions/sillytavern-chat-queue/server/` |
| All users, standard | `public/scripts/extensions/third-party/sillytavern-chat-queue/server/` |
| All users, Docker host | `extensions/sillytavern-chat-queue/server/` in the default layout. Use your actual mount name. |

Replace `<your-profile>` with your handle (default `default-user`).

Without Extension Manager, extract **Source code (zip)** from the [matching release](https://github.com/nguyenDalex/sillytavern-chat-queue/releases). Use `client/` and `server/` from the same archive.

### 2. Copy the files

Copy the **contents** of `server/` into `plugins/ChatQueue/`. For a standalone ZIP only, copy the contents of `client/` into `public/scripts/extensions/third-party/ChatQueue/` (Docker host `extensions/ChatQueue/`).

Verify these paths before restarting.

```text
plugins/ChatQueue/index.mjs
public/scripts/extensions/third-party/ChatQueue/manifest.json   (standalone client)
```

### 3. Enable and restart

Back up the active `config.yaml` (usually `config/config.yaml` on Docker). After reviewing every plugin, set `enableServerPlugins: true` and keep `backups.chat.checkIntegrity` enabled. Save, restart SillyTavern and [verify both components](#verify-the-installation).

[View the manual setup guide](manual-setup.png)

### Docker folders

Check your Compose file. For example, in `/silly` these mappings place the plugin in `/silly/plugins/ChatQueue/`.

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

## Verify the installation

Open **Options → Diagnostics** and select **Run checks**. Confirm that the worker is ready or paused and there are no version warnings. If the worker is unreachable, check the [diagnostic messages](usage.md#queue-diagnostics). Then [queue a test message](../README.md#try-it).

## Update or remove

Finish pending jobs and back up your chats. **Upgrading from before 1.9.0?** Copy any cancelled drafts first. Startup removes cancelled text and old previews for all accounts. Recovery items without deadlines get 24 hours. Rollback cannot restore deleted text.

1. Update the browser extension in **Manage extensions** and refresh. For manual copies, download the matching source ZIP.
2. If the queue asks for a server update, select **View update instructions**. Use your original method below and restart SillyTavern after updating the plugin.
3. [Verify the installation](#verify-the-installation).

For the Moonlit Echoes fix, browser extension 1.14.2 works with server plugin 1.14.1. You can leave the plugin running and refresh the page after updating the extension.

### Update by installation method

- **Standard or Docker Compose**. Choose **Copy update command** and run it as the server owner in the [SillyTavern folder](#standard) or [Compose folder](#docker-compose). Review the preview and type `yes`.
- **Manual copies**. Stop SillyTavern. Move the old manually copied folders outside the plugin and extension directories. Repeat [Manual setup](#manual-setup). Keep the old copies for rollback.
- **ZIP installed by command**. Run the same installer command from the new release folder. Use the same method so the installer can recognize its folders and backups.
- **Switching from ZIP to Extension Manager**. Move the old browser folder `public/scripts/extensions/third-party/ChatQueue` (Compose host `extensions/ChatQueue`) outside the extensions directory. Refresh and [install the browser extension](#install-the-browser-extension). Keep the installed server folder and queue database. The server command updates the existing installer-managed plugin.

## Uninstall or roll back

Finish or cancel pending work and copy unsaved replies first. Use the original installer path, scope and component. Replace `--configure` with **one** option. Review the preview, type `yes` and restart. Examples use the default profile.

- `--uninstall` removes the installed component.
- `--rollback` restores the previous state. Rolling back a fresh install removes the component.

### Docker Compose commands

Run one command from your Compose folder. Replace `sillytavern` with your service name if needed.

```sh
docker compose exec sillytavern node ./data/default-user/extensions/sillytavern-chat-queue/install.mjs . server --uninstall
```

```sh
docker compose exec sillytavern node ./data/default-user/extensions/sillytavern-chat-queue/install.mjs . server --rollback
```

Since 1.10.3, guided installs use `config/.chat-queue-backups/`. Older records may remain in `/home/node/app/backups/chat-queue/` until container replacement. For host installs, use the original host command.

### Standard commands

Run one command from your SillyTavern folder.

**Remove the server plugin**

```sh
node ./data/default-user/extensions/sillytavern-chat-queue/install.mjs . server --uninstall
```

**Undo the last install, update or uninstall for that component**

```sh
node ./data/default-user/extensions/sillytavern-chat-queue/install.mjs . server --rollback
```

### ZIP and manual installations

For a command-line ZIP install, run `node install.mjs "/path/to/SillyTavern" both --uninstall` or substitute `--rollback`. Replace `both` with `client` or `server` for a single component.

For manual copies, move the relevant `ChatQueue` folders outside the extension and plugin directories. Restore previous copies if needed, then restart.

### What changes

- Uninstall preserves the current server plugin setting. Remove the browser extension in **Manage extensions** after removing the server plugin. Removing only the browser extension leaves the worker running.
- Rollback uses the latest matching installer backup. It restores the plugin setting only if setup changed it, the configuration remains unchanged and no other plugins would be affected. Unexpected changes or invalid backups stop rollback.
- Both operations preserve chats and `data/_chat-queue/`, including any unsaved text. Review [storage and access](usage.md#storage-and-access) before removing the plugin. Keep backups private.
