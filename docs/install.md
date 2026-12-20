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

The command installs the plugin in `plugins/ChatQueue/`. If server plugins are disabled, the installer backs up `config.yaml` to `backups/config-before-chat-queue-*.yaml` before changing `enableServerPlugins`. If enabling plugins would activate other plugins, setup stops. Review them before enabling the setting manually and rerunning the command.

[View the Standard setup guide](setup.png) · [Verify the installation](#verify-the-installation)

## Docker Compose

The installer uses Node.js inside the container. You do not need Node.js on the host. If server plugins are disabled, it offers to back up the mounted `config.yaml` and set `enableServerPlugins: true`. It leaves an already enabled setting alone.

### 1. Check your Compose service

In the folder containing your Compose file (for example, `/silly`), run `docker compose ps --services`. If the running service has another name, replace `sillytavern` in both commands below.

Use the [standard SillyTavern image and mounts](https://github.com/SillyTavern/SillyTavern/blob/1.19.1/docker/docker-compose.yml) with writable, persistent directories for `/home/node/app/config` and `/home/node/app/plugins`. Review every server plugin before enabling them. [See the folder mappings](#docker-folders).

### 2. Install and confirm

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

### 3. Restart and verify

From the Compose folder, restart the service to load the saved configuration and plugin. Replace `sillytavern` with your service name if needed.

```sh
docker compose restart sillytavern
```

Leave the setup guide open for automatic verification, or refresh and open **Options → Diagnostics**. If the worker is still unreachable, confirm that the mounted `config.yaml` contains `enableServerPlugins: true` and that `plugins/ChatQueue/index.mjs` exists in your plugins mount.

**If the installer cannot be found**, check the installation scope and the volume destinations. The host folder can be named `./extension` or `./extensions` if it maps to `/home/node/app/public/scripts/extensions/third-party`. Keep the container path in the command. For a personal install, use your actual profile handle in place of `default-user`.

### If automatic setup stops

- **Other plugins present**. Review everything in `plugins/`. If you trust all of it, back up the active `./config/config.yaml`, change the existing `enableServerPlugins: false` line to `enableServerPlugins: true`, save and rerun the installer. Keep `backups.chat.checkIntegrity` enabled.
- **Custom paths, startup arguments, environment overrides or read-only mounts**. Use [Manual setup](#manual-setup) with your hosting panel or server owner. Make changes at the source of the active configuration. A read-only container mount may still be editable from the host.
- **Permission errors**. Run the installer as the account that owns the configuration. For a custom container user, use `docker compose exec --user UID:GID sillytavern node …` with the actual numeric IDs. Avoid broadening file permissions.
- **Already installed on 1.10.2 or earlier**. Update Chat Queue in Extension Manager before copying the new command. Rerunning it can enable the worker even if the plugin files are already current.

[View the Docker setup guide](docker-setup.png)

## Manual setup

Choose **Manual (no terminal)**. Use a file manager on the server or your hosting panel. You need access to the plugins folder, the active configuration file and a restart control. SillyTavern still uses its own Node.js runtime.

### 1. Locate the files

If you used Extension Manager, open the folder shown in the guide. You already have the matching server files.

| Installation scope | Folder containing the server files |
| --- | --- |
| Just for me | `data/<your-profile>/extensions/sillytavern-chat-queue/server/` |
| All users, standard | `public/scripts/extensions/third-party/sillytavern-chat-queue/server/` |
| All users, Docker host | `extensions/sillytavern-chat-queue/server/` in the default layout. Use your actual mount name. |

The default profile is `default-user`. On a shared server, the owner should use their own trusted checkout or the matching release archive.

**Using the ZIP instead?** Download **Source code (zip)** from the [matching release](https://github.com/nguyenDalex/sillytavern-chat-queue/releases) and extract it. Open the extracted `sillytavern-chat-queue-<version>/` folder. Use the same version for both components. GitHub includes both `client/` and `server/` in this archive.

### 2. Copy the files

Create `plugins/ChatQueue/` and copy the **contents** of `server/` into it. If Extension Manager already installed the browser extension, skip the client copy. For a standalone ZIP install, copy the **contents** of `client/` into `public/scripts/extensions/third-party/ChatQueue/` or your Docker host’s `extensions/ChatQueue/`.

Check the final paths. An extra `server/` or `client/` level prevents loading.

```text
plugins/ChatQueue/index.mjs
public/scripts/extensions/third-party/ChatQueue/manifest.json   (standalone client)
```

### 3. Enable and restart

Back up the active `config.yaml` (usually `config/config.yaml` on Docker). Review every plugin in `plugins/` first. Change the existing `enableServerPlugins: false` line to `enableServerPlugins: true` if needed, keep `backups.chat.checkIntegrity` enabled and save the file. Restart SillyTavern or the container from your control panel. Leave the guide open for verification or refresh and check **Options → Diagnostics**. Check that the extension and plugin versions match.

[View the manual setup guide](manual-setup.png)

### Docker folders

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

## Verify the installation

Open **Options → Diagnostics** and select **Run checks**. Confirm that both versions match and the worker is ready or paused. If the worker is unreachable, check the [diagnostic messages](usage.md#queue-diagnostics). Then [queue a test message](../README.md#try-it).

## Update or remove

**Before upgrading from a version older than 1.9.0**, copy any cancelled drafts you want to keep. The first startup removes old history previews and cancelled draft text for all accounts. Existing recovery items without a deadline get the default 24-hour window. Rolling back the plugin cannot restore removed text.

Finish pending jobs and back up your chats. Chat Queue [compares the installed versions](usage.md#updating-the-server-plugin) locally. It does not check GitHub for new releases.

1. In **Manage extensions**, update the browser extension and refresh SillyTavern. For a manual installation, use the matching source ZIP.
2. If the queue shows **Server plugin update required**, choose **View update instructions**. Follow the method you used to install the plugin.
3. Restart SillyTavern and [verify both versions](#verify-the-installation). If the browser extension is still older, refresh and check for a browser update.

### Update by installation method

- **Standard or Docker Compose**. Choose **Copy update command** and run it as the server owner in the [SillyTavern folder](#standard) or [Compose folder](#docker-compose). Review the preview and type `yes`.
- **Manual copies**. Stop SillyTavern. Move the old manually copied folders outside the plugin and extension directories. Repeat [Manual setup](#manual-setup). Keep the old copies for rollback.
- **ZIP installed by command**. Run the same installer command from the new release folder. Use the same method so the installer can recognize its folders and backups.
- **Switching from ZIP to Extension Manager**. Move the old browser folder `public/scripts/extensions/third-party/ChatQueue` (Compose host `extensions/ChatQueue`) outside the extensions directory. Refresh and [install the browser extension](#install-the-browser-extension). Keep the installed server folder and queue database. The server command updates the existing installer-managed plugin.

## Uninstall or roll back

Finish or cancel pending jobs and save any review text first. Use the **same installer path and component** you installed with. For **Standard and Docker Compose**, replace the final `--configure` with `--uninstall` or `--rollback`. Review the preview, type **yes** and restart. Use your original installation scope. The examples assume the default profile.

### Docker Compose commands

Run one command from your Compose folder. Replace `sillytavern` with your service name if needed.

```sh
docker compose exec sillytavern node ./data/default-user/extensions/sillytavern-chat-queue/install.mjs . server --uninstall
```

```sh
docker compose exec sillytavern node ./data/default-user/extensions/sillytavern-chat-queue/install.mjs . server --rollback
```

For guided installs from 1.10.3 onward, rollback reads `config/.chat-queue-backups/`. Before the first guided change, older in-container records remain under `/home/node/app/backups/chat-queue/` if that directory survived container replacement. For installs made with the old host command, run that original command on the host with the appropriate option.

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

For a ZIP installed by command, run `node install.mjs "/path/to/SillyTavern" both --uninstall` or use `--rollback` instead. Use `client` or `server` for a single-component operation. Add `--dry-run` to preview any command. Review the terminal prompt, type **yes** to apply, then restart SillyTavern for server changes.

### What changes

- **Uninstall** preserves chats, the queue database and the shared server plugin switch. For a manager installation, remove the browser extension separately in **Manage extensions**, after running the server command. Removing only the browser extension leaves the worker running.
- **Rollback** uses the newest available backup for the specified component from version 1.8.0 onward. Undoing a fresh installation removes the installed files. If setup changed the plugin switch, rollback restores that setting only when the configuration is unchanged and no other plugins would be affected. Later edits or an invalid backup stop the operation. The extension manager controls browser updates separately.
- **Manual copies** without an installer marker are left alone. To remove them, move the corresponding `ChatQueue` directories outside the extension and plugin folders and restart.
- Keep `backups/chat-queue/` and configuration backups private. Recovery restores program files and the setup change only. It leaves `data/_chat-queue/` intact, including any private prompts and replies. See [storage and access](usage.md#storage-and-access).
