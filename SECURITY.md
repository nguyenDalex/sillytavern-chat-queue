# Security

## Reporting a concern

Use **Security → Report a vulnerability** on GitHub when available. Otherwise, open an issue asking [@nguyenDalex](https://github.com/nguyenDalex) for a private contact channel. Keep vulnerability details out of public issues.

Include affected versions, impact and steps using a disposable chat. Remove prompts, account names, credentials, network addresses and identifying screenshots. Never attach the queue database, full logs or SillyTavern configuration.

## Operational boundaries

- Run one SillyTavern process per data directory. Keep `backups.chat.checkIntegrity` enabled. The plugin checks chat revisions, coordinates native saves and verifies the written result. Forced overwrites and external writes can bypass these checks.
- Restrict access to SillyTavern, its API and the model. The worker keeps session headers in memory and calls SillyTavern over local HTTP.
- Protect the data volume and backups. The local SQLite file contains plaintext prompts and unsaved replies. [Retention and cleanup](docs/usage.md#storage-and-access) do not erase external copies or guarantee forensic erasure.
- Back up chats and test upgrades with disposable data. The plugin wraps the native character and group save handlers in memory. Check [compatibility](docs/usage.md#compatibility) before changing SillyTavern versions.

## Model network access

Use trusted models, DNS and networks. HTTP traffic includes prompts, replies and any model API key without encryption. A private IP can be reassigned. A service name can resolve through the system DNS search list. Neither identifies a specific container.

The plugin compares the submitted URL with the signed-in profile’s saved Custom URL before resolving a service name. Each job keeps its original connection.

| Connection | How requests reach the model |
| --- | --- |
| Loopback or `host.docker.internal` | SillyTavern uses its normal route. |
| Private IPv4 or Docker service name | Chat Queue checks all resolved addresses at submission and before each model request. Every result must be [private IPv4](https://www.rfc-editor.org/rfc/rfc1918). The plugin fixes the destination IP for each request and blocks redirects. An outgoing request proxy disables this route. |

For private IPv4 and Docker services, SillyTavern applies the model credential and sends the request to a temporary listener on `127.0.0.1`. The listener accepts one expected operation on a random path. It forwards the request through the server’s HTTP agent. Session cookies and CSRF headers stay on the server.

On shared servers, restrict outbound access with SillyTavern’s `privateAddressWhitelist` and host network controls. See [connection examples](docs/usage.md#model-connections).

[Outage checks](docs/usage.md#queue-protection) request the model list without sending chat prompts. Pausing suspends checks. Retries recheck the account, job state, chat revision and recovery eligibility. Diagnostic reports include counts by failure category.

## Setup and recovery

**Server plugins run with SillyTavern’s filesystem permissions.** Releases are unsigned. Review the [plugin](server/) and [installer](install.mjs) before running any command, including a dry run. Use a trusted checkout and a dedicated account with limited access.

1. The browser checks status. The server owner installs the plugin and restarts SillyTavern. Browser updates leave the server plugin unchanged.
2. The installer previews changes and repeats its checks after confirmation. `--configure` checks for other plugins before enabling the shared switch. Review every plugin first.
3. Docker Compose setup verifies the standard paths, startup layout and mounts before editing `/home/node/app/config/config.yaml`. Use [manual setup](docs/install.md#manual-setup) for custom layouts.
4. Protect `backups/` and Docker’s `config/.chat-queue-backups/`. Configuration backups can contain secrets. Restrict write access to the server owner.

[Rollback](docs/install.md#uninstall-or-roll-back) checks installed files and backup integrity before restoring program files or eligible configuration changes. Anyone who can replace a backup can also replace its checksum. Keep separate chat backups. Rollback cannot restore chat data or authenticate the publisher.
